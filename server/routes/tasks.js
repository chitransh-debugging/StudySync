const express = require('express');
const pool = require('../db/pool');
const requireAuth = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

// GET /api/tasks — my personal tasks (newest first)
router.get('/', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, title, description, status, due_date, created_at, completed_at
       FROM tasks
       WHERE user_id = $1 AND room_id IS NULL
       ORDER BY created_at DESC`,
      [req.userId]
    );
    res.json({ tasks: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// POST /api/tasks — create a personal task
router.post('/', async (req, res) => {
  try {
    const title = (req.body.title || '').trim();
    if (!title || title.length > 200) {
      return res.status(400).json({ error: 'Title is required (max 200 characters)' });
    }
    const description = (req.body.description || '').trim() || null;
    const result = await pool.query(
      `INSERT INTO tasks (user_id, title, description)
       VALUES ($1, $2, $3)
       RETURNING id, title, description, status, due_date, created_at, completed_at`,
      [req.userId, title, description]
    );
    res.status(201).json({ task: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// PATCH /api/tasks/:id — mark DONE or back to PENDING
router.patch('/:id', async (req, res) => {
  try {
    const status = req.body.status;
    if (status !== 'DONE' && status !== 'PENDING') {
      return res.status(400).json({ error: 'Status must be DONE or PENDING' });
    }
    const result = await pool.query(
      `UPDATE tasks
       SET status = $1,
           completed_at = CASE WHEN $1 = 'DONE' THEN now() ELSE NULL END
       WHERE id = $2 AND user_id = $3 AND room_id IS NULL
       RETURNING id, title, status, completed_at`,
      [status, req.params.id, req.userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Task not found' });
    }
    res.json({ task: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// DELETE /api/tasks/:id
router.delete('/:id', async (req, res) => {
  try {
    const result = await pool.query(
      `DELETE FROM tasks
       WHERE id = $1 AND user_id = $2 AND room_id IS NULL`,
      [req.params.id, req.userId]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Task not found' });
    }
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

module.exports = router;