const express = require('express');
const pool = require('../db/pool');
const requireAuth = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

// Shared fragment: study seconds of one session row, joined to its segments.
// Closed segments count their length; the ONE open segment counts "so far";
// breaks are gaps between segments, so they appear in no sum — by construction.
const SECONDS_SUM = `
  COALESCE(SUM(
    CASE
      WHEN g.ended_at IS NOT NULL
        THEN EXTRACT(EPOCH FROM (g.ended_at - g.started_at))
      WHEN g.id IS NOT NULL
        THEN EXTRACT(EPOCH FROM (now() - g.started_at))
      ELSE 0
    END
  ), 0)::int`;

// GET /api/stats/daily?days=7 — study seconds grouped by the USER'S local day
router.get('/daily', async (req, res) => {
  try {
    let days = Number(req.query.days) || 7;
    if (days < 1) days = 1;
    if (days > 366) days = 366;

    const result = await pool.query(
      `SELECT to_char((s.started_at AT TIME ZONE u.timezone)::date, 'YYYY-MM-DD') AS day,
              ${SECONDS_SUM} AS seconds,
              COUNT(DISTINCT s.id)::int AS session_count
       FROM users u
       JOIN study_sessions s ON s.user_id = u.id
       LEFT JOIN study_segments g ON g.session_id = s.id
       WHERE u.id = $1
         AND (s.started_at AT TIME ZONE u.timezone)::date
             >= (now() AT TIME ZONE u.timezone)::date - ($2::int - 1)
       GROUP BY (s.started_at AT TIME ZONE u.timezone)::date
       ORDER BY day DESC`,
      [req.userId, days]
    );
    res.json({ days: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// GET /api/stats/sessions?limit=20 — recent sessions, newest first
router.get('/sessions', async (req, res) => {
  try {
    let limit = Number(req.query.limit) || 20;
    if (limit < 1) limit = 1;
    if (limit > 100) limit = 100;

    const result = await pool.query(
      `SELECT s.id, s.status, s.started_at, s.ended_at,
              to_char((s.started_at AT TIME ZONE u.timezone)::date, 'YYYY-MM-DD') AS day,
              ${SECONDS_SUM} AS seconds,
              COUNT(g.id)::int AS segment_count
       FROM users u
       JOIN study_sessions s ON s.user_id = u.id
       LEFT JOIN study_segments g ON g.session_id = s.id
       WHERE u.id = $1
       GROUP BY s.id, s.status, s.started_at, s.ended_at, u.timezone
       ORDER BY s.started_at DESC
       LIMIT $2`,
      [req.userId, limit]
    );
    res.json({ sessions: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

module.exports = router;