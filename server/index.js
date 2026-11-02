require('dotenv').config();
const express = require('express');
const cors = require('cors');

const app = express();

// Allow only our React app to call this server
app.use(cors({ origin: 'http://localhost:5173' }));

// Let the server understand JSON request bodies (needed later)
app.use(express.json());

// Health check — proves the server is alive
app.get('/api/health', (req, res) => {
  res.json({ status: 'Server is running' });
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});