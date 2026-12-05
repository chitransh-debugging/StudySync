require('dotenv').config();

// Fail fast if .env is missing pieces
['DATABASE_URL', 'JWT_SECRET'].forEach((key) => {
  if (!process.env[key]) {
    console.error(`Missing required env var: ${key} — add it to server/.env, then restart.`);
    process.exit(1);
  }
});
const path = require('path');

const express = require('express');
const cors = require('cors');
const app = express();

app.use(cors({ origin: 'http://localhost:5173' }));
app.use(express.json());

app.get('/api/health', (req, res) => {
  res.json({ status: 'Server is running' });
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api/tasks', require('./routes/tasks'));
app.use('/api/timer', require('./routes/timer'));
app.use('/api/stats', require('./routes/stats'));
app.use('/api/rooms', require('./routes/rooms'));
// Production: serve the built React app from this same origin
app.use(express.static(path.join(__dirname, '..', 'client', 'dist')));

require('./sweeper').start(); // background janitor: auto-saves abandoned sessions

// --- Phase 2: sockets -------------------------------------------------------
const http = require('http');
const { Server } = require('socket.io');

const server = http.createServer(app); // sockets piggyback on the raw HTTP server
const io = new Server(server, {
   cors: {
    origin: process.env.CORS_ORIGIN
      ? process.env.CORS_ORIGIN.split(',')
      : ['http://localhost:5173'],
    methods: ['GET', 'POST'],
  },
});

require('./sockets')(io); // room presence lives here

const PORT = process.env.PORT || 5000;
// ⚠️ server.listen — if this ever says app.listen, sockets silently never connect
server.listen(PORT, () => console.log(`API + sockets on http://localhost:${PORT}`));