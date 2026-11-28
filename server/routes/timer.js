const express = require('express');
const pool = require('../db/pool');
const requireAuth = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

// The only break lengths the client may ask for (minutes) — locked spec.
const BREAK_OPTIONS = [5, 10, 15, 30];

// --- helpers -----------------------------------------------------------

async function getActiveSession(userId) {
  const result = await pool.query(
    `SELECT id,room_id, started_at, break_ends_at
       FROM study_sessions
      WHERE user_id = $1 AND status = 'ACTIVE'`,
    [userId]
  );
  return result.rows[0] || null;
}
// Heartbeat: any authenticated timer call proves "someone is at this page."
async function touch(sessionId) {
  await pool.query(
    `UPDATE study_sessions SET last_seen_at = now() WHERE id = $1`,
    [sessionId]
  );
}

// Derive the live state from the rows. There is no "state" column —
// STUDYING / ON_BREAK / BREAK_OVER / OFFLINE are conclusions, not storage.
async function buildState(userId) {
  const session = await getActiveSession(userId);
  if (!session) return null; // OFFLINE

  const segments = await pool.query(
    `SELECT started_at, ended_at
       FROM study_segments
      WHERE session_id = $1
      ORDER BY started_at`,
    [session.id]
  );

  let closedMs = 0;
  let openSegment = null;
  for (const seg of segments.rows) {
    if (seg.ended_at) {
      closedMs += new Date(seg.ended_at).getTime() - new Date(seg.started_at).getTime();
    } else {
      openSegment = seg; // the segment currently running
    }
  }

  const now = Date.now();
  const breakEnds = session.break_ends_at ? new Date(session.break_ends_at).getTime() : null;

  let state;
  if (openSegment) {
    state = 'STUDYING';                       // 🟢
  } else if (breakEnds && breakEnds > now) {
    state = 'ON_BREAK';                       // 🟡
  } else {
    state = 'BREAK_OVER';                     // ⚪ waiting for Resume
  }

  // Banked time + (if studying right now) the running segment so far
  const elapsedMs = closedMs + (openSegment ? now - new Date(openSegment.started_at).getTime() : 0);

return {
    id: session.id,
    room_id: session.room_id || null,
    state,
    elapsed_seconds: Math.floor(elapsedMs / 1000),
    started_at: session.started_at,
    break_ends_at: session.break_ends_at,
    segment_count: segments.rows.length,
    server_now: new Date().toISOString(),
  };
}

// --- routes ------------------------------------------------------------

// GET /api/timer/current — what the client calls on page load / refresh
router.get('/current', async (req, res) => {
  try {
    const existing = await getActiveSession(req.userId);
    if (existing) await touch(existing.id);
    res.json({ session: await buildState(req.userId) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// POST /api/timer/start
router.post('/start', async (req, res) => {
  try {
    const existing = await getActiveSession(req.userId);
    if (existing) {
      // Double-start is a bug we want to SEE, not hide. We still hand back
      // the current state so a confused client can recover.
      return res.status(409).json({ error: 'You already have an active session', session: await buildState(req.userId) });
    }
    const session = await pool.query(
      `INSERT INTO study_sessions (user_id) VALUES ($1) RETURNING id, started_at`,
      [req.userId]
    );
    await pool.query(
      `INSERT INTO study_segments (session_id, started_at) VALUES ($1, now())`,
      [session.rows[0].id]
    );
    res.status(201).json({ session: await buildState(req.userId) });
  } catch (err) {
    if (err.code === '23505') {
      // The one-active-session unique index caught a race our check missed
      return res.status(409).json({ error: 'You already have an active session' });
    }
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// POST /api/timer/break   body: { duration: 5 | 10 | 15 | 30 }
router.post('/break', async (req, res) => {
  try {
    const duration = Number((req.body || {}).duration);
    if (!BREAK_OPTIONS.includes(duration)) {
      return res.status(400).json({ error: 'Break must be 5, 10, 15 or 30 minutes' });
    }
    const session = await getActiveSession(req.userId);
    if (!session) {
      return res.status(400).json({ error: 'No active session' });
    }
    if (session.break_ends_at) {
      return res.status(400).json({ error: 'You are already on a break' });
    }
    await touch(session.id);
    // Close the open segment — study time stops HERE. The break becomes a gap.
    await pool.query(
      `UPDATE study_segments SET ended_at = now() WHERE session_id = $1 AND ended_at IS NULL`,
      [session.id]
    );
    // Computed by PostgreSQL's clock, never by the client
    await pool.query(
      `UPDATE study_sessions SET break_ends_at = now() + make_interval(mins => $1::int) WHERE id = $2`,
      [duration, session.id]
    );
    res.json({ session: await buildState(req.userId) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// POST /api/timer/resume — skips the rest of a break, or ends Break-Over.
// (Auto-resume at break end stays forbidden — a human must click.)
router.post('/resume', async (req, res) => {
  try {
    const session = await getActiveSession(req.userId);
    if (!session) {
      return res.status(400).json({ error: 'No active session' });
    }
    if (!session.break_ends_at) {
      return res.status(400).json({ error: 'You are not on a break' });
    }
    await touch(session.id);
    await pool.query(`UPDATE study_sessions SET break_ends_at = NULL WHERE id = $1`, [session.id]);
    await pool.query(
      `INSERT INTO study_segments (session_id, started_at) VALUES ($1, now())`,
      [session.id]
    );
    res.json({ session: await buildState(req.userId) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});
// POST /api/timer/end
router.post('/end', async (req, res) => {
  try {
    const session = await getActiveSession(req.userId);
    if (!session) {
      return res.status(400).json({ error: 'No active session' });
    }
    // If studying, bank the running segment (no-op if we're on a break)
    await pool.query(
      `UPDATE study_segments SET ended_at = now() WHERE session_id = $1 AND ended_at IS NULL`,
      [session.id]
    );
    const done = await pool.query(
      `UPDATE study_sessions
          SET status = 'ENDED', ended_at = now(), break_ends_at = NULL
        WHERE id = $1
        RETURNING id, started_at, ended_at`,
      [session.id]
    );
    const total = await pool.query(
      `SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (ended_at - started_at))), 0) AS total_seconds
         FROM study_segments
        WHERE session_id = $1 AND ended_at IS NOT NULL`,
      [session.id]
    );
    res.json({
      ended: true,
      session: done.rows[0],
      total_seconds: Math.round(Number(total.rows[0].total_seconds)),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

module.exports = router;
module.exports.buildState = buildState; // sockets reuse the state machine — no duplicated SQL