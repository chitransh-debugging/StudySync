import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

const SOCKET_URL = 'http://localhost:5000';
const MEMBER_ID_KEY = 'studysync_member_id';

function getMemberId() {
  let id = localStorage.getItem(MEMBER_ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(MEMBER_ID_KEY, id);
  }
  return id;
}

const STATUS_LABEL = { STUDYING: 'Studying', ON_BREAK: 'On Break', IDLE: 'Idle' };
const STATUS_DOT = { STUDYING: '🟢', ON_BREAK: '🟡', IDLE: '⚪' };

function App() {
  const socketRef = useRef(null);
  const [joined, setJoined] = useState(false);
  const [name, setName] = useState('');
  const [members, setMembers] = useState([]);
  const [me, setMe] = useState(null);

  useEffect(() => {
    const s = io(SOCKET_URL);
    socketRef.current = s;

    s.on('room_state', (state) => {
      setMembers(state.members);
      const myId = getMemberId();
      setMe(state.members.find((m) => m.id === myId) || null);
    });

    return () => s.disconnect();
  }, []);

  const joinRoom = () => {
    if (!name.trim()) return;
    socketRef.current.emit('join_demo_room', {
      memberId: getMemberId(),
      name: name.trim(),
    });
    setJoined(true);
  };

  const send = (event) => {
    socketRef.current.emit(event, { memberId: getMemberId() });
  };

  if (!joined) {
    return (
      <div style={{ padding: 40, fontFamily: 'sans-serif', maxWidth: 420 }}>
        <h1>StudySync</h1>
        <p>Realtime test — hardcoded room: demo-room</p>
        <input
          placeholder="Your name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          style={{ padding: 8, marginRight: 8 }}
        />
        <button onClick={joinRoom} style={{ padding: 8 }}>
          Join Demo Room
        </button>
      </div>
    );
  }

  return (
    <div style={{ padding: 40, fontFamily: 'sans-serif' }}>
      <h1>Room: demo-room</h1>

      <h2>Members</h2>
      <ul>
        {members.map((m) => (
          <li key={m.id}>
            {m.connected ? STATUS_DOT[m.status] : '⚫'} <b>{m.name}</b> —{' '}
            {m.connected ? STATUS_LABEL[m.status] : 'Offline'}
            {m.id === getMemberId() ? ' (you)' : ''}
          </li>
        ))}
      </ul>

      {me && (
        <>
          <h2>Your controls</h2>
          <button onClick={() => send('start_study')} disabled={me.status === 'STUDYING'}>
            Start Studying
          </button>{' '}
          <button onClick={() => send('take_break')} disabled={me.status !== 'STUDYING'}>
            Take Break (10 min)
          </button>{' '}
          <button onClick={() => send('set_idle')}>
            Set Idle
          </button>
        </>
      )}
    </div>
  );
}

export default App;