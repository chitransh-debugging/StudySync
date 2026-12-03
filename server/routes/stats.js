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

// GET /api/stats/streaks — consecutive local days with >= 1500 s (25 min).
// Same local-day rule as /daily. An unfinished today never breaks the chain.
const STREAK_MIN = 1500;

router.get('/streaks', async (req, res) => {
  try {
    const rows = await pool.query(
      `WITH per_day AS (
         SELECT to_char((s.started_at AT TIME ZONE u.timezone)::date, 'YYYY-MM-DD') AS day,
                SUM(CASE
                      WHEN g.ended_at IS NOT NULL
                      THEN EXTRACT(EPOCH FROM (g.ended_at - g.started_at))
                      WHEN g.id IS NOT NULL
                      THEN EXTRACT(EPOCH FROM (now() - g.started_at))
                      ELSE 0
                    END)::int AS secs
           FROM users u
           JOIN study_sessions s ON s.user_id = u.id
           LEFT JOIN study_segments g ON g.session_id = s.id
          WHERE u.id = $1
          GROUP BY 1
       )
       SELECT day, secs FROM per_day ORDER BY day DESC LIMIT 730`,
      [req.userId]
    );

    const uq = await pool.query(
      `SELECT to_char((now() AT TIME ZONE u.timezone)::date, 'YYYY-MM-DD') AS today
         FROM users u WHERE u.id = $1`,
      [req.userId]
    );
    const today = uq.rows[0].today;

    const secsByDay = {};
    for (const row of rows.rows) secsByDay[row.day] = row.secs;
    const todaySecs = secsByDay[today] || 0;

    const qual = new Set(
      rows.rows.filter((r) => r.secs >= STREAK_MIN).map((r) => r.day)
    );

    const DAY_MS = 86400000;
    const dstr = (ms) => new Date(ms).toISOString().slice(0, 10);

    // current streak, UTC-safe day arithmetic anchored at the USER's today
    let ms = Date.parse(today + 'T00:00:00Z');
    if (!qual.has(dstr(ms))) ms -= DAY_MS; // grace: today isn't finished
    let current = 0;
    while (qual.has(dstr(ms))) { current += 1; ms -= DAY_MS; }

    // longest run across all qualifying days
    const sorted = [...qual].sort();
    let longest = 0, run = 0, prev = null;
    for (const d of sorted) {
      const gap = Date.parse(d + 'T00:00:00Z') - Date.parse(prev + 'T00:00:00Z');
      run = prev && gap === DAY_MS ? run + 1 : 1;
      if (run > longest) longest = run;
      prev = d;
    }

    res.json({
      current_streak: current,
      longest_streak: longest,
      today_seconds: todaySecs,
      needed_seconds: Math.max(0, STREAK_MIN - todaySecs),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

module.exports = router;