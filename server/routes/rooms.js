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

module.exports = router;