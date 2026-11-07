import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

const SOCKET_URL = 'http://localhost:5000';
const MEMBER_ID_KEY = 'studysync_member_id';
const NAME_KEY = 'studysync_demo_name';

function getMemberId() {
  let id = localStorage.getItem(MEMBER_ID_KEY);
  if (!id) {
    id = 'm_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem(MEMBER_ID_KEY, id);
  }
  return id;
}

const STATUS_DOT = { STUDYING: '🟢', ON_BREAK: '🟡', IDLE: '⚪' };

function useNow(offsetRef, intervalMs = 250) {
  const [now, setNow] = useState(() => Date.now() + offsetRef.current);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + offsetRef.current), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs, offsetRef]);
  return now;
}

function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

// ← NEW: total = banked closed segments + current open segment
function totalStudied(m, now) {
  const openSegment = m.studyStartedAt ? now - m.studyStartedAt : 0;
  return (m.accumulatedMs || 0) + openSegment;
}

function App() {
  const socketRef = useRef(null);
  const offsetRef = useRef(0);
  const myId = getMemberId();

  const [joined, setJoined] = useState(() => Boolean(localStorage.getItem(NAME_KEY)));
  const [nameInput, setNameInput] = useState('');
  const [members, setMembers] = useState([]);

  const me = members.find((m) => m.id === myId) || null;
  const now = useNow(offsetRef);

  useEffect(() => {
    const s = io(SOCKET_URL);
    socketRef.current = s;

    s.on('room_state', (state) => {
      offsetRef.current = state.serverNow - Date.now();
      setMembers(state.members);
    });

    s.on('connect', () => {
      const savedName = localStorage.getItem(NAME_KEY);
      if (savedName) {
        s.emit('join_demo_room', { memberId: myId, name: savedName });
      }
    });

    return () => s.disconnect();
  }, []);

  const joinRoom = () => {
    const name = nameInput.trim();
    if (!name) return;
    localStorage.setItem(NAME_KEY, name);
    socketRef.current.emit('join_demo_room', { memberId: myId, name });
    setJoined(true);
  };

  const send = (event) => {
    socketRef.current?.emit(event, { memberId: myId });
  };

  const leaveRoom = () => {
    localStorage.removeItem(NAME_KEY);
    send('set_idle');
    setJoined(false);
    setNameInput('');
  };

  if (!joined) {
    return (
      <div style={{ padding: 40, fontFamily: 'sans-serif', maxWidth: 420 }}>
        <h1>StudySync</h1>
        <p>Realtime test — hardcoded room: demo-room</p>
        <input
          placeholder="Your name"
          value={nameInput}
          onChange={(e) => setNameInput(e.target.value)}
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

      {members.length === 0 && <p>Connecting…</p>}

      <ul>
        {members.map((m) => (
          <li key={m.id}>
            {m.connected ? STATUS_DOT[m.status] : '⚫'} <b>{m.name}</b> —{' '}
            {m.connected && m.status === 'IDLE' &&
              (m.accumulatedMs > 0
                ? <>Idle · last session {formatDuration(m.accumulatedMs)}</>
                : 'Idle')}
            {m.connected && m.status === 'STUDYING' && (
              <>Studying · {formatDuration(totalStudied(m, now))}</>
            )}
            {m.connected && m.status === 'ON_BREAK' &&
              (m.breakEndsAt - now > 0 ? (
                <>On Break · studied {formatDuration(m.accumulatedMs)} · back in {formatDuration(m.breakEndsAt - now)}</>
              ) : (
                <>Break Over · studied {formatDuration(m.accumulatedMs)}</>
              ))}
            {m.id === myId ? ' (you)' : ''}
          </li>
        ))}
      </ul>

      {me && (
        <>
          <h2>Your controls</h2>
          <button onClick={() => send('start_study')} disabled={me.status === 'STUDYING'}>
            {me.status === 'ON_BREAK' ? 'Resume Studying' : 'Start Studying'}
          </button>{' '}
          <button onClick={() => send('take_break')} disabled={me.status !== 'STUDYING'}>
            Take Break
          </button>{' '}
          <button onClick={() => send('set_idle')}>Set Idle</button>{' '}
          <button onClick={leaveRoom}>Leave</button>
        </>
      )}
    </div>
  );
}

export default App;