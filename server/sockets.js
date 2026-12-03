// Room presence: sockets are the MEGAPHONE, not the brain.
// REST stays the only writer of timer state (one validation path, zero
// duplicated SQL). Sockets shout fresh room_state to everyone watching.
const jwt = require('jsonwebtoken');
const pool = require('./db/pool');
const { buildState } = require('./routes/timer');

const REBROADCAST_MS = 30000; // safety net: sweeps & drift become visible here too

async function roomState(roomId) {
  const room = await pool.query('SELECT id, name, code FROM rooms WHERE id = $1', [roomId]);
  if (room.rowCount === 0) return null;

  const tasks = await pool.query(
    'SELECT id, title, status FROM tasks WHERE room_id = $1 ORDER BY created_at',
    [roomId]
  );

  const members = await pool.query(
    `SELECT u.id, u.name
       FROM room_members m
       JOIN users u ON u.id = m.user_id
      WHERE m.room_id = $1
      ORDER BY u.name`,
    [roomId]
  );

  // today's seconds per member — same rule as /api/stats/daily: a session belongs
  // to the local day it STARTED in; the open segment counts "so far"
  const ids = members.rows.map((m) => m.id);
  const todayMap = {};
  if (ids.length > 0) {
    const today = await pool.query(
      `SELECT s.user_id,
              COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(g.ended_at, now()) - g.started_at))), 0) AS secs
         FROM study_sessions s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN study_segments g ON g.session_id = s.id
        WHERE s.user_id = ANY($1::int[])
          AND (s.started_at AT TIME ZONE u.timezone)::date
            = (now()      AT TIME ZONE u.timezone)::date
        GROUP BY s.user_id`,
      [ids]
    );
    for (const row of today.rows) {
      todayMap[row.user_id] = Number(row.secs);
    }
  }

  const memberStates = [];
  for (const m of members.rows) {
    const st = await buildState(m.id);
    memberStates.push({
      user_id: m.id,
      name: m.name,
      state: st ? st.state : 'OFFLINE',
      elapsed_seconds: st ? st.elapsed_seconds : 0,
      segment_count: st ? st.segment_count : 0,
      break_ends_at: st ? st.break_ends_at : null,
      today_seconds: todayMap[m.id] || 0,
    });
  }

  return {
    room: room.rows[0],
    tasks: tasks.rows,
    members: memberStates,
    server_now: new Date().toISOString(),
  };
}

async function broadcastRoom(io, roomId) {
  const state = await roomState(roomId);
  if (state) io.to(`room:${roomId}`).emit('room_state', state);
}

module.exports = function sockets(io) {
  // JWT handshake — the socket twin of requireAuth.
  io.use((socket, next) => {
    try {
      const payload = jwt.verify(socket.handshake.auth?.token || '', process.env.JWT_SECRET);
     socket.userId = payload.userId; // same claim the auth middleware reads // same claim the auth middleware reads
      next();
    } catch {
      next(new Error('Not logged in'));
    }
  });

  io.on('connection', (socket) => {
const guard = (fn) => async (payload) => {
  try {
    await fn(payload);
  } catch (err) {
    console.error('[socket]', err);
    socket.emit('room_error', { error: 'Something went wrong' });
  }
};

    socket.on('join_room', guard(async ({ roomId } = {}) => {
      const id = Number(roomId);
      const ok = await pool.query(
        `SELECT 1 FROM room_members WHERE room_id = $1 AND user_id = $2`,
        [id, socket.userId]
      );
      if (ok.rowCount === 0) {
        socket.emit('room_error', { error: 'You are not a member of this room' });
        return;
      }
      socket.join(`room:${id}`);
      socket.data.roomId = id;
      await broadcastRoom(io, id);
    }));

    socket.on('leave_room', guard(async () => {
      const id = socket.data.roomId;
      if (!id) return;
      socket.leave(`room:${id}`);
      socket.data.roomId = null;
      await broadcastRoom(io, id);
    }));

    // After any successful REST timer action, the acting client pings this.
    socket.on('room_sync', guard(async () => {
      if (socket.data.roomId) await broadcastRoom(io, socket.data.roomId);
    }));

    socket.on('disconnect', () => {
      const id = socket.data.roomId;
      if (id) broadcastRoom(io, id).catch(() => {});
    });
  });

  // Every 30s: refresh every occupied room, so sweeper auto-saves and any
  // drift become visible without anyone pinging.
  setInterval(() => {
    for (const key of io.sockets.adapter.rooms.keys()) {
      if (key.startsWith('room:')) broadcastRoom(io, Number(key.slice(5))).catch(() => {});
    }
  }, REBROADCAST_MS);
};