import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import './App.css';

const API_BASE = 'http://localhost:5003';

export default function App() {
  const [senderName, setSenderName] = useState('Chidex');
  const [rooms, setRooms] = useState([]);
  const [roomCounts, setRoomCounts] = useState({});
  const [activeRoomId, setActiveRoomId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [newRoomName, setNewRoomName] = useState('');
  const [typingUsers, setTypingUsers] = useState([]);
  const [errorMsg, setErrorMsg] = useState('');

  const socketRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    const socket = io(API_BASE, { transports: ['websocket', 'polling'] });
    socketRef.current = socket;

    socket.on('roomCounts', (counts) => {
      setRoomCounts(counts || {});
    });

    socket.on('roomCreated', (room) => {
      setRooms((prev) =>
        prev.some((r) => Number(r.id) === Number(room.id)) ? prev : [...prev, room]
      );
    });

    socket.on('newMessage', (msg) => {
      setMessages((prev) => {
        if (Number(msg.room_id) !== Number(activeRoomId)) return prev;
        if (prev.some((m) => Number(m.id) === Number(msg.id))) return prev;
        return [...prev, msg];
      });
    });

    socket.on('userTyping', ({ roomId, senderName: typingSender, isTyping }) => {
      if (Number(roomId) !== Number(activeRoomId)) return;
      setTypingUsers((prev) => {
        const filtered = prev.filter((name) => name !== typingSender);
        return isTyping ? [...filtered, typingSender] : filtered;
      });
    });

    return () => {
      socket.disconnect();
    };
  }, [activeRoomId]);

  useEffect(() => {
    async function loadRooms() {
      try {
        const res = await fetch(`${API_BASE}/api/rooms`);
        if (!res.ok) throw new Error('Failed to load rooms');
        const data = await res.json();
        const list = data.rooms || [];
        setRooms(list);
        if (data.counts) setRoomCounts(data.counts);
        if (list.length > 0 && activeRoomId === null) {
          setActiveRoomId(list[0].id);
        }
      } catch (err) {
        setErrorMsg(err.message);
      }
    }
    loadRooms();
  }, [activeRoomId]);

  useEffect(() => {
    if (activeRoomId === null) return;
    setTypingUsers([]);

    async function loadHistory() {
      try {
        const res = await fetch(`${API_BASE}/api/rooms/${activeRoomId}/messages`);
        if (!res.ok) throw new Error('Failed to load chat history');
        const history = await res.json();
        setMessages(history);
      } catch (err) {
        setErrorMsg(err.message);
      }
    }
    loadHistory();

    if (socketRef.current) {
      socketRef.current.emit('joinRoom', {
        roomId: activeRoomId,
        senderName,
      });
    }
  }, [activeRoomId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, typingUsers]);

  function handleDraftChange(e) {
    const value = e.target.value;
    setDraft(value);

    if (!socketRef.current || !activeRoomId) return;
    socketRef.current.emit('typing', {
      roomId: activeRoomId,
      senderName,
      isTyping: value.trim().length > 0,
    });

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }
    typingTimeoutRef.current = setTimeout(() => {
      socketRef.current?.emit('typing', {
        roomId: activeRoomId,
        senderName,
        isTyping: false,
      });
    }, 1500);
  }

  function handleSendMessage(e) {
    e.preventDefault();
    setErrorMsg('');
    const cleanBody = draft.trim();
    if (!cleanBody || !activeRoomId || !socketRef.current) return;

    socketRef.current.emit(
      'sendMessage',
      {
        roomId: activeRoomId,
        senderName,
        body: cleanBody,
      },
      (response) => {
        if (response && !response.ok) {
          setErrorMsg(response.error || 'Could not send message');
        }
      }
    );

    setDraft('');
    socketRef.current.emit('typing', {
      roomId: activeRoomId,
      senderName,
      isTyping: false,
    });
  }

  async function handleCreateRoom(e) {
    e.preventDefault();
    setErrorMsg('');
    if (!newRoomName.trim()) return;

    try {
      const res = await fetch(`${API_BASE}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newRoomName.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create room');
      setNewRoomName('');
      setActiveRoomId(data.id);
    } catch (err) {
      setErrorMsg(err.message);
    }
  }

  const activeRoom = rooms.find((r) => Number(r.id) === Number(activeRoomId));
  const activeCount = roomCounts[activeRoomId] ?? 0;

  return (
    <div className="chat-shell">
      <aside className="chat-sidebar">
        <div className="chat-brand">
          <h1>RoomPulse</h1>
          <p>Postgres history + Socket.io rooms</p>
        </div>

        <label className="chat-field">
          <span>Your Display Name</span>
          <input
            type="text"
            value={senderName}
            onChange={(e) => setSenderName(e.target.value)}
            onBlur={() => {
              if (socketRef.current && activeRoomId) {
                socketRef.current.emit('joinRoom', {
                  roomId: activeRoomId,
                  senderName,
                });
              }
            }}
          />
        </label>

        <div className="chat-rooms-section">
          <h2>Rooms</h2>
          <ul className="chat-room-list">
            {rooms.map((room) => {
              const isSelected = Number(room.id) === Number(activeRoomId);
              const count = roomCounts[room.id] ?? 0;
              return (
                <li key={room.id}>
                  <button
                    type="button"
                    className={`chat-room-btn ${isSelected ? 'active' : ''}`}
                    onClick={() => setActiveRoomId(room.id)}
                  >
                    <span>#{room.name}</span>
                    <span className="chat-badge">{count}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <form className="chat-new-room" onSubmit={handleCreateRoom}>
          <input
            type="text"
            placeholder="New room name..."
            value={newRoomName}
            onChange={(e) => setNewRoomName(e.target.value)}
          />
          <button type="submit">Create</button>
        </form>
      </aside>

      <main className="chat-main">
        <header className="chat-header">
          <div>
            <h2>{activeRoom ? `#${activeRoom.name}` : 'Select a Room'}</h2>
            <span className="chat-sub">
              {activeCount} active {activeCount === 1 ? 'user' : 'users'}
            </span>
          </div>
          {activeRoomId && (
            <span className="chat-room-pill">room:{activeRoomId}</span>
          )}
        </header>

        {errorMsg && <div className="chat-error">{errorMsg}</div>}

        <div className="chat-messages">
          {messages.length === 0 ? (
            <p className="chat-empty">No messages yet. Start the conversation.</p>
          ) : (
            messages.map((m) => (
              <div key={m.id} className="chat-msg">
                <div className="chat-msg-meta">
                  <strong>{m.sender_name}</strong>
                  <time>{new Date(m.created_at).toLocaleTimeString()}</time>
                </div>
                <p>{m.body}</p>
              </div>
            ))
          )}
          <div ref={messagesEndRef} />
        </div>

        <div className="chat-typing">
          {typingUsers.length > 0 && (
            <span>
              {typingUsers.join(', ')}{' '}
              {typingUsers.length === 1 ? 'is' : 'are'} typing...
            </span>
          )}
        </div>

        <form className="chat-composer" onSubmit={handleSendMessage}>
          <input
            type="text"
            placeholder={
              activeRoom ? `Message #${activeRoom.name}...` : 'Join a room first'
            }
            value={draft}
            onChange={handleDraftChange}
            disabled={!activeRoomId}
          />
          <button type="submit" disabled={!activeRoomId || !draft.trim()}>
            Send
          </button>
        </form>
      </main>
    </div>
  );
}