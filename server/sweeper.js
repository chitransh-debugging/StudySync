// The sweeper: a background janitor that lives inside the server.
//
// The browser heartbeats every ~30s (its /current poll stamps last_seen_at).
// When heartbeats stop, this decides the user left, waits out the grace
// from the locked spec, and saves what was witnessed -- so no session can
// silently run for 19 hours again.
//
// Phase 2 note: sockets will make the pulse instant (a real disconnect
// event instead of a missed poll). The sweep and its rules stay exactly
// this. We are building the Phase 2 brain today.

const pool = require('./db/pool');

const STUDY_GRACE = '2 minutes';      // spec: disconnect -> 2 min -> auto-save
const BREAK_OVER_IDLE = '30 minutes'; // spec: Break-Over idle -> auto-save

async function sweepOnce() {
    // Rule 0 -- consistency guard: an ENDED session must never keep an open
  // segment. Raw-SQL tests or future bugs can create orphans; the janitor
  // closes them at the session's end, counting zero. Only witnessed time
  // is ever kept.
  const orphans = await pool.query(
    `UPDATE study_segments g
        SET ended_at = GREATEST(s.ended_at, g.started_at)
       FROM study_sessions s
      WHERE s.id = g.session_id
        AND g.ended_at IS NULL
        AND s.status = 'ENDED'
      RETURNING g.id`
  );
  if (orphans.rowCount > 0) {
    console.log(`[sweep] closed ${orphans.rowCount} orphaned segment(s) on ENDED sessions`);
  }
  // Rule 1 -- abandoned mid-study: close the open segment at the LAST
  // heartbeat (only witnessed time counts), then end the session.
  const opened = await pool.query(
    `UPDATE study_segments g
        SET ended_at = (SELECT s.last_seen_at FROM study_sessions s
                         WHERE s.id = g.session_id)
      WHERE g.ended_at IS NULL
        AND EXISTS (SELECT 1 FROM study_sessions s
                     WHERE s.id = g.session_id
                       AND s.status = 'ACTIVE'
                       AND s.break_ends_at IS NULL
                       AND s.last_seen_at < now() - ($1::interval))
      RETURNING g.session_id`,
    [STUDY_GRACE]
  );
  if (opened.rowCount > 0) {
    const done = await pool.query(
      `UPDATE study_sessions s
          SET status = 'ENDED', ended_at = s.last_seen_at
        WHERE s.status = 'ACTIVE'
          AND s.break_ends_at IS NULL
          AND s.last_seen_at < now() - ($1::interval)
          AND NOT EXISTS (SELECT 1 FROM study_segments g
                           WHERE g.session_id = s.id AND g.ended_at IS NULL)
        RETURNING s.id`,
      [STUDY_GRACE]
    );
    console.log(`[sweep] auto-saved ${done.rowCount} session(s) abandoned mid-study (ids: ${done.rows.map(r => r.id).join(', ')})`);
  }

  // Rule 2 -- never came back from the break: the break window closed and
  // 30 minutes passed with no Resume. Tab open or not, spec says save it.
  const brk = await pool.query(
    `UPDATE study_sessions s
        SET status = 'ENDED', ended_at = s.break_ends_at
      WHERE s.status = 'ACTIVE'
        AND s.break_ends_at IS NOT NULL
        AND s.break_ends_at < now() - ($1::interval)
      RETURNING s.id`,
    [BREAK_OVER_IDLE]
  );
  if (brk.rowCount > 0) {
    console.log(`[sweep] auto-saved ${brk.rowCount} session(s) left in Break-Over (ids: ${brk.rows.map(r => r.id).join(', ')})`);
  }
}

function start() {
  sweepOnce().catch((e) => console.error('[sweep] error', e.message)); // also cleans zombies from before this deploy
  setInterval(() => sweepOnce().catch((e) => console.error('[sweep] error', e.message)), 60 * 1000);
  console.log('[sweep] running every 60s (study grace: 2 min, break-over idle: 30 min)');
}

module.exports = { start };