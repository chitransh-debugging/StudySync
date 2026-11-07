require('dotenv').config();
const express = require('express');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
app.use(cors({ origin: 'http://localhost:5173' }));
app.use(express.json());

app.get('/api/health', (req, res) => {
  res.json({ status: 'Server is running' });
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: 'http://localhost:5173', methods: ['GET', 'POST'] },
});

// ---------- Phase 0 temporary state ----------
const ROOM = 'demo-room';
const rooms = { [ROOM]: { members: {} } };
const socketToMember = new Map();
const memberSockets = new Map();

function broadcastRoom() {
  io.to(ROOM).emit('room_state', {
    roomId: ROOM,
    serverNow: Date.now(),
    members: Object.values(rooms[ROOM].members),
  });
}

io.on('connection', (socket) => {
  console.log('Socket connected:', socket.id);

  socket.on('join_demo_room', ({ memberId, name }) => {
    socket.join(ROOM);
    socketToMember.set(socket.id, memberId);
    memberSockets.set(memberId, socket.id);

    const room = rooms[ROOM];
    if (!room.members[memberId]) {
      room.members[memberId] = {
        id: memberId,
        name,
        status: 'IDLE',
        studyStartedAt: null, // open segment start (null = no open segment)
        breakEndsAt: null,
        accumulatedMs: 0,     // ← NEW: banked time from closed segments
        connected: true,
      };
    } else {
      room.members[memberId].name = name;
      room.members[memberId].connected = true;
    }
    broadcastRoom();
  });

  socket.on('start_study', ({ memberId }) => {
    const m = rooms[ROOM].members[memberId];
    if (!m || m.status === 'STUDYING') return;

    // Fresh session resets the bank. Resume (from ON_BREAK) keeps it.
    if (m.status !== 'ON_BREAK') {
      m.accumulatedMs = 0;
    }
    m.status = 'STUDYING';
    m.studyStartedAt = Date.now(); // open a new segment
    m.breakEndsAt = null;
    broadcastRoom();
  });

  socket.on('take_break', ({ memberId }) => {
    const m = rooms[ROOM].members[memberId];
    if (!m || m.status !== 'STUDYING') return;

    // ← NEW: close the open segment and bank it
    m.accumulatedMs += Date.now() - m.studyStartedAt;
    m.studyStartedAt = null;

    m.status = 'ON_BREAK';
    m.breakEndsAt = Date.now() + 10 * 60 * 1000; // change to 10*1000 to test fast
    broadcastRoom();
  });

  socket.on('set_idle', ({ memberId }) => {
    const m = rooms[ROOM].members[memberId];
    if (!m) return;

    // ← NEW: "Set Idle" acts as End Session — bank the final segment
    if (m.status === 'STUDYING') {
      m.accumulatedMs += Date.now() - m.studyStartedAt;
    }
    m.status = 'IDLE';
    m.studyStartedAt = null;
    m.breakEndsAt = null;
    // accumulatedMs is kept on purpose → UI can show "last session total"
    broadcastRoom();
  });

  socket.on('disconnect', () => {
    console.log('Socket disconnected:', socket.id);
    const memberId = socketToMember.get(socket.id);
    socketToMember.delete(socket.id);
    if (!memberId) return;
    if (memberSockets.get(memberId) !== socket.id) return;
    memberSockets.delete(memberId);
    const m = rooms[ROOM].members[memberId];
    if (m) {
      m.connected = false;
      broadcastRoom();
    }
  });
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});