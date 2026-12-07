require('dotenv').config();
const http = require('http');
const express = require('express');
const cors = require('cors');
const { Server } = require('socket.io');
const { Pool } = require('pg');

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: ['http://localhost:5173', 'http://127.0.0.1:5173'],
    methods: ['GET', 'POST'],
  },
});

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

app.use(cors());
app.use(express.json());

// Track connected clients per roomId: Map<number, Map<socketId, senderName>>
const roomUsers = new Map();

function getRoomCounts() {
  const counts = {};
  for (const [roomId, usersMap] of roomUsers.entries()) {
    counts[roomId] = usersMap.size;
  }
  return counts;
}

function emitRoomCounts() {
  io.emit('roomCounts', getRoomCounts());
}

function removeSocketFromAllRooms(socket) {
  const previousRoomId = socket.data.roomId;
  if (previousRoomId) {
    const usersMap = roomUsers.get(previousRoomId);
    if (usersMap) {
      usersMap.delete(socket.id);
      if (usersMap.size === 0) {
        roomUsers.delete(previousRoomId);
      }
    }
    socket.leave(`room:${previousRoomId}`);
    socket.to(`room:${previousRoomId}`).emit('userTyping', {
      roomId: previousRoomId,
      senderName: socket.data.senderName || 'Someone',
      isTyping: false,
    });
    socket.data.roomId = null;
  }
}

app.get('/api/rooms', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, name, created_at FROM rooms ORDER BY id ASC'
    );
    res.json({
      rooms: result.rows,
      counts: getRoomCounts(),
    });
  } catch (err) {
    console.error('Error fetching rooms:', err);
    res.status(500).json({ error: 'Failed to load rooms' });
  }
});

app.post('/api/rooms', async (req, res) => {
  const rawName = typeof req.body.name === 'string' ? req.body.name.trim().toLowerCase() : '';
  const cleanName = rawName.replace(/\s+/g, '-');
  if (!cleanName) {
    return res.status(400).json({ error: 'Room name is required' });
  }

  try {
    const insertRes = await pool.query(
      `INSERT INTO rooms (name)
       VALUES ($1)
       ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
       RETURNING id, name, created_at`,
      [cleanName]
    );
    const room = insertRes.rows[0];
    io.emit('roomCreated', room);
    res.status(201).json(room);
  } catch (err) {
    console.error('Error creating room:', err);
    res.status(500).json({ error: 'Failed to create room' });
  }
});

app.get('/api/rooms/:id/messages', async (req, res) => {
  const roomId = Number(req.params.id);
  if (!Number.isInteger(roomId) || roomId <= 0) {
    return res.status(400).json({ error: 'Invalid room ID' });
  }

  try {
    const roomCheck = await pool.query('SELECT id FROM rooms WHERE id = $1', [roomId]);
    if (roomCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Room not found' });
    }

    const msgRes = await pool.query(
      `SELECT id, room_id, sender_name, body, created_at
       FROM messages
       WHERE room_id = $1
       ORDER BY created_at ASC, id ASC
       LIMIT 200`,
      [roomId]
    );
    res.json(msgRes.rows);
  } catch (err) {
    console.error('Error fetching message history:', err);
    res.status(500).json({ error: 'Failed to load messages' });
  }
});

io.on('connection', (socket) => {
  socket.emit('roomCounts', getRoomCounts());

  socket.on('joinRoom', async ({ roomId, senderName }) => {
    const id = Number(roomId);
    if (!Number.isInteger(id) || id <= 0) return;

    const cleanSender =
      typeof senderName === 'string' && senderName.trim()
        ? senderName.trim().slice(0, 40)
        : 'Anonymous';

    removeSocketFromAllRooms(socket);

    socket.data.roomId = id;
    socket.data.senderName = cleanSender;
    socket.join(`room:${id}`);

    if (!roomUsers.has(id)) {
      roomUsers.set(id, new Map());
    }
    roomUsers.get(id).set(socket.id, cleanSender);
    emitRoomCounts();
  });

  socket.on('typing', ({ roomId, senderName, isTyping }) => {
    const id = Number(roomId);
    if (!Number.isInteger(id) || id <= 0) return;
    const cleanSender =
      typeof senderName === 'string' && senderName.trim()
        ? senderName.trim().slice(0, 40)
        : socket.data.senderName || 'Anonymous';

    socket.to(`room:${id}`).emit('userTyping', {
      roomId: id,
      senderName: cleanSender,
      isTyping: Boolean(isTyping),
    });
  });

  socket.on('sendMessage', async ({ roomId, senderName, body }, ack) => {
    const id = Number(roomId);
    const cleanSender =
      typeof senderName === 'string' && senderName.trim()
        ? senderName.trim().slice(0, 40)
        : socket.data.senderName || 'Anonymous';
    const cleanBody = typeof body === 'string' ? body.trim() : '';

    if (!Number.isInteger(id) || id <= 0 || !cleanBody) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Invalid message payload' });
      return;
    }

    try {
      const insertRes = await pool.query(
        `INSERT INTO messages (room_id, sender_name, body)
         VALUES ($1, $2, $3)
         RETURNING id, room_id, sender_name, body, created_at`,
        [id, cleanSender, cleanBody]
      );

      const savedMessage = insertRes.rows[0];
      socket.to(`room:${id}`).emit('userTyping', {
        roomId: id,
        senderName: cleanSender,
        isTyping: false,
      });
      io.to(`room:${id}`).emit('newMessage', savedMessage);

      if (typeof ack === 'function') ack({ ok: true, message: savedMessage });
    } catch (err) {
      console.error('Error saving message:', err);
      if (typeof ack === 'function') ack({ ok: false, error: 'Database write failed' });
    }
  });

  socket.on('disconnect', () => {
    removeSocketFromAllRooms(socket);
    emitRoomCounts();
  });
});

const PORT = process.env.PORT || 5003;
server.listen(PORT, () => {
  console.log(`Chat server running on http://localhost:${PORT}`);
});
