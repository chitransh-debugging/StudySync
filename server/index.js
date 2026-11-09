require('dotenv').config();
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

const PORT = process.env.PORT || 5000;
require('./sweeper').start(); // background janitor: auto-saves abandoned sessions
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});