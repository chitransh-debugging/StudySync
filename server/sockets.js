// Room presence: sockets are the MEGAPHONE, not the brain.
// REST stays the only writer of timer state (one validation path, zero
// duplicated SQL). Sockets shout fresh room_state to everyone watching.
const jwt = require('jsonwebtoken');
const pool = require('./db/pool');
const { buildState } = require('./routes/timer');

const REBROADCAST_MS = 30000; // safety net: sweeps & drift become visible here too

async function roomState(roomId) {
  const room = await pool.query(`SELECT id, name, code FROM rooms WHERE id = $1`, [roomId]);
  if (room.rowCount === 0) return null;
  const members = await pool.query(
    `SELECT u.id, u.name
       FROM room_members m JOIN users u ON u.id = m.user_id
      WHERE m.room_id = $1
      ORDER BY u.name`,
    [roomId]
  );
  const list = [];
  for (const m of members.rows) {
    const s = await buildState(m.id); // null → no ACTIVE session → OFFLINE
    list.push({
      user_id: m.id,
      name: m.name,
      state: s ? s.state : 'OFFLINE',
      elapsed_seconds: s ? s.elapsed_seconds : 0,
      segment_count: s ? s.segment_count : 0,
    });
  }
  return { room: room.rows[0], members: list };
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
      try { await fn(payload); }
      catch (e) { console.error('[room]', e.message); socket.emit('room_error', { error: 'Something went wrong' }); }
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