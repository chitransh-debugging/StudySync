require('dotenv').config();
const express = require('express');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
app.use(cors({ origin: 'http://localhost:5173' }));
app.use(express.json());

// Health check (kept from Step 3)
app.get('/api/health', (req, res) => {
  res.json({ status: 'Server is running' });
});

// Socket.IO needs the raw http server
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: 'http://localhost:5173', methods: ['GET', 'POST'] },
});

// ---------- Phase 0 temporary state (in memory — gone on restart) ----------
const ROOM = 'demo-room';
const rooms = {
  [ROOM]: { members: {} }, // memberId -> member object
};

const socketToMember = new Map(); // socket.id -> memberId
const memberSockets = new Map();  // memberId -> latest socket.id

function broadcastRoom() {
  io.to(ROOM).emit('room_state', {
    roomId: ROOM,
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
      // brand new member
      room.members[memberId] = {
        id: memberId,
        name,
        status: 'IDLE',        // IDLE | STUDYING | ON_BREAK
        studyStartedAt: null,  // server timestamp (used in next message)
        breakEndsAt: null,
        connected: true,
      };
    } else {
      // returning member (page refresh) — keep status and timestamps
      room.members[memberId].name = name;
      room.members[memberId].connected = true;
    }
    broadcastRoom();
  });

  socket.on('start_study', ({ memberId }) => {
    const m = rooms[ROOM].members[memberId];
    if (!m) return;
    m.status = 'STUDYING';
    m.studyStartedAt = Date.now(); // SERVER records the time, not the browser
    m.breakEndsAt = null;
    broadcastRoom();
  });

  socket.on('take_break', ({ memberId }) => {
    const m = rooms[ROOM].members[memberId];
    if (!m || m.status !== 'STUDYING') return; // rule: break only while studying
    m.status = 'ON_BREAK';
    m.breakEndsAt = Date.now() + 10 * 60 * 1000; // fixed 10-min break for the spike
    broadcastRoom();
  });

  socket.on('set_idle', ({ memberId }) => {
    const m = rooms[ROOM].members[memberId];
    if (!m) return;
    m.status = 'IDLE';
    m.studyStartedAt = null;
    m.breakEndsAt = null;
    broadcastRoom();
  });

  socket.on('disconnect', () => {
    console.log('Socket disconnected:', socket.id);
    const memberId = socketToMember.get(socket.id);
    socketToMember.delete(socket.id);
    if (!memberId) return;

    // If this member already reconnected with a new socket (page refresh),
    // this disconnect is stale — ignore it.
    if (memberSockets.get(memberId) !== socket.id) return;

    memberSockets.delete(memberId);
    const m = rooms[ROOM].members[memberId];
    if (m) {
      m.connected = false; // status is kept underneath, like ⚫ Rohan in the spec
      broadcastRoom();
    }
  });
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});