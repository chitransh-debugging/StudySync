const express = require('express');
const pool = require('../db/pool');
const requireAuth = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

// Spec: codes humans can read aloud. No O/0/I/1 (or L). 32 chars ^ 6 ≈ 1.07B codes.
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;

function generateCode() {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return code;
}

// Collision check, with the UNIQUE constraint on rooms.code as backstop.
async function freshCode() {
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = generateCode();
    const exists = await pool.query('SELECT 1 FROM rooms WHERE code = $1', [code]);
    if (exists.rowCount === 0) return code;
  }
  throw new Error('Could not generate a unique room code');
}

// POST /api/rooms — create a room; creator joins automatically
router.post('/', async (req, res) => {
  try {
    const name = ((req.body || {}).name || '').trim();
    if (!name || name.length > 60) {
      return res.status(400).json({ error: 'Room name is required (max 60 characters)' });
    }
    const code = await freshCode();
    const room = await pool.query(
      `INSERT INTO rooms (name, code, created_by) VALUES ($1, $2, $3)
       RETURNING id, name, code, created_at`,
      [name, code, req.userId]
    );
    await pool.query(
      `INSERT INTO room_members (room_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [room.rows[0].id, req.userId]
    );
    res.status(201).json({ room: room.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// POST /api/rooms/join — join by code (case-insensitive, spaces forgiven)
router.post('/join', async (req, res) => {
  try {
    const code = ((req.body || {}).code || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!code) return res.status(400).json({ error: 'Room code is required' });
    const found = await pool.query(`SELECT id, name, code FROM rooms WHERE code = $1`, [code]);
    if (found.rowCount === 0) return res.status(404).json({ error: 'No room with that code' });
    // Joining twice is a no-op, not an error — idempotent on purpose.
    await pool.query(
      `INSERT INTO room_members (room_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [found.rows[0].id, req.userId]
    );
    res.json({ room: found.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// GET /api/rooms — my rooms, newest first, with member counts
router.get('/', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT r.id, r.name, r.code, r.created_at,
              (SELECT count(*)::int FROM room_members m WHERE m.room_id = r.id) AS member_count
       FROM rooms r
       JOIN room_members m ON m.room_id = r.id AND m.user_id = $1
       ORDER BY r.created_at DESC`,
      [req.userId]
    );
    res.json({ rooms: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// DELETE /api/rooms/:id/members — leave this room
router.delete('/:id/members', async (req, res) => {
  try {
    const id = await assertMember(req, res, req.params.id);
    if (!id) return;
    const gone = await pool.query(
      'DELETE FROM room_members WHERE room_id = $1 AND user_id = $2',
      [id, req.userId]
    );
    if (gone.rowCount === 0) {
      return res.status(404).json({ error: 'You are not a member of this room' });
    }
    const left = await pool.query(
      'SELECT COUNT(*)::int AS n FROM room_members WHERE room_id = $1',
      [id]
    );
    const isEmpty = left.rows[0].n === 0;
    if (isEmpty) {
      // last one out: purge the empty shell, keep every user's history
      await pool.query('UPDATE study_sessions SET room_id = NULL WHERE room_id = $1', [id]);
      await pool.query('DELETE FROM tasks WHERE room_id = $1', [id]);
      await pool.query('DELETE FROM rooms WHERE id = $1', [id]);
    }
    res.json({ left: true, room_deleted: isEmpty });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// POST /api/rooms/:id/attach — move my ACTIVE solo session into this room (one UPDATE)
router.post('/:id/attach', async (req, res) => {
  try {
    const id = await assertMember(req, res, req.params.id);
    if (!id) return;
    const moved = await pool.query(
      `UPDATE study_sessions SET room_id = $1
       WHERE user_id = $2 AND status = 'ACTIVE'
       RETURNING id, room_id`,
      [id, req.userId]
    );
    if (moved.rowCount === 0) {
      return res.status(404).json({ error: 'No active session to move' });
    }
    res.json({ session: moved.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// DELETE /api/rooms/:id/tasks/:taskId — any member can remove a shared task
router.delete('/:id/tasks/:taskId', async (req, res) => {
  try {
    const id = await assertMember(req, res, req.params.id);
    if (!id) return;
    const taskId = Number(req.params.taskId);
    if (!Number.isInteger(taskId) || taskId <= 0) {
      return res.status(400).json({ error: 'Invalid task id' });
    }
    const gone = await pool.query(
      'DELETE FROM tasks WHERE id = $1 AND room_id = $2',
      [taskId, id]
    );
    if (gone.rowCount === 0) {
      return res.status(404).json({ error: 'Task not found' });
    }
    res.json({ deleted: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});
module.exports = router;
// ---------- shared room tasks (Part 3) ----------

// 403 unless the logged-in user is a member of room :id. Returns the numeric id, or null after sending the error.
async function assertMember(req, res, roomId) {
  const id = Number(roomId);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid room id' });
    return null;
  }
  const member = await pool.query(
    'SELECT 1 FROM room_members WHERE room_id = $1 AND user_id = $2',
    [id, req.userId]
  );
  if (member.rowCount === 0) {
    res.status(403).json({ error: 'You are not a member of this room' });
    return null;
  }
  return id;
}

// GET /api/rooms/:id/tasks
router.get('/:id/tasks', async (req, res) => {
  try {
    const id = await assertMember(req, res, req.params.id);
    if (!id) return;
    const tasks = await pool.query(
      'SELECT id, title, status, created_at FROM tasks WHERE room_id = $1 ORDER BY created_at',
      [id]
    );
    res.json({ tasks: tasks.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// POST /api/rooms/:id/tasks — any member can add
router.post('/:id/tasks', async (req, res) => {
  try {
    const id = await assertMember(req, res, req.params.id);
    if (!id) return;
    const title = (req.body && req.body.title ? String(req.body.title) : '').trim();
    if (!title || title.length > 120) {
      return res.status(400).json({ error: 'Title is required (max 120 characters)' });
    }
    const created = await pool.query(
      `INSERT INTO tasks (user_id, room_id, title, status)
       VALUES ($1, $2, $3, 'PENDING')
       RETURNING id, title, status, created_at`,
      [req.userId, id, title]
    );
    res.status(201).json({ task: created.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// PATCH /api/rooms/:id/tasks/:taskId — any member can toggle PENDING <-> DONE
router.patch('/:id/tasks/:taskId', async (req, res) => {
  try {
    const id = await assertMember(req, res, req.params.id);
    if (!id) return;
    const taskId = Number(req.params.taskId);
    if (!Number.isInteger(taskId) || taskId <= 0) {
      return res.status(400).json({ error: 'Invalid task id' });
    }
    const current = await pool.query(
      'SELECT status FROM tasks WHERE id = $1 AND room_id = $2',
      [taskId, id]
    );
    if (current.rowCount === 0) {
      return res.status(404).json({ error: 'Task not found' });
    }
    const next = current.rows[0].status === 'DONE' ? 'PENDING' : 'DONE';
    const updated = await pool.query(
      'UPDATE tasks SET status = $1 WHERE id = $2 RETURNING id, title, status',
      [next, taskId]
    );
    res.json({ task: updated.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});