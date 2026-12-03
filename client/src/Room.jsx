import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';


const BASE = import.meta.env.DEV ? 'http://localhost:5000' : '';
const DOT = { STUDYING: '🟢', ON_BREAK: '🟡', BREAK_OVER: '⚪', OFFLINE: '⚫' };
const BREAK_OPTIONS = [5, 10, 15, 30];

function fmt(total) {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}h ${m}m ${s}s` : `${m}m ${s}s`;
}

function fmtShort(total) {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export default function Room({ user, roomId, onBack, onLogout }) {
  const [room, setRoom] = useState(null);
  const [members, setMembers] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [mine, setMine] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [newTask, setNewTask] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const offsetRef = useRef(0); // server clock minus browser clock (ms)
  const snapRef = useRef({ elapsed: 0, atServerMs: 0, studying: false });
  const socketRef = useRef(null);

  const apiCall = useCallback(async (path, { method = 'GET', body } = {}) => {
    const sentAt = Date.now();
    const res = await fetch(BASE + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + localStorage.getItem('studysync_token'),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Request failed');
    if (data.server_now) {
      const recvAt = Date.now();
      offsetRef.current = new Date(data.server_now).getTime() - (sentAt + recvAt) / 2;
    }
    return data;
  }, []);

  const refreshMine = useCallback(async () => {
    try {
      const t0 = Date.now();
      const data = await apiCall('/api/timer/current');
      const t1 = Date.now();
      const sess = data.session || null; // /current wraps the state: { session: {...} }
      if (sess && sess.server_now) {
        offsetRef.current = Date.parse(sess.server_now) - (t0 + t1) / 2;
      }
      setMine(sess);
      snapRef.current = {
        elapsed: (sess && sess.elapsed_seconds) || 0,
        atServerMs: sess && sess.server_now ? Date.parse(sess.server_now) : Date.now() + offsetRef.current,
        studying: !!(sess && sess.state === 'STUDYING'),
      };
    } catch (err) {
      setError(err.message);
    }
  }, [apiCall]);

  const sync = useCallback(() => {
    if (socketRef.current) socketRef.current.emit('room_sync');
  }, []);

  // socket: connect once, join the room, live-update on every broadcast
  useEffect(() => {
    const s = io(BASE, { auth: { token: localStorage.getItem('studysync_token') } });
    socketRef.current = s;

    s.on('connect', () => {
      s.emit('join_room', { roomId });
    });

    s.on('room_state', (state) => {
      setRoom(state.room);
      setMembers(state.members || []); // || [] : a missing field can never crash the render
      setTasks(state.tasks || []);
      const serverMs = state.server_now
        ? Date.parse(state.server_now)
        : Date.now() + offsetRef.current;
      if (state.server_now) {
        offsetRef.current = serverMs - Date.now();
      }
      const me = (state.members || []).find((m) => m.user_id === (user && user.id));
      if (me) {
        snapRef.current = {
          elapsed: me.elapsed_seconds || 0,
          atServerMs: serverMs,
          studying: me.state === 'STUDYING',
        };
      }
    });

    s.on('room_error', (e) => setError((e && e.error) || 'Room error'));

    return () => {
      s.close();
      socketRef.current = null;
    };
  }, [roomId, user]);

  // my own timer via REST: once now + every 30 s (also keeps the heartbeat alive)
  useEffect(() => {
    refreshMine();
    const poll = setInterval(refreshMine, 30000);
    return () => clearInterval(poll);
  }, [refreshMine]);

  // display tick — interpolates from the last server snapshot, never counts time itself
  useEffect(() => {
    const tick = setInterval(() => {
      const snap = snapRef.current;
      if (!snap.studying) {
        setElapsed(snap.elapsed);
        return;
      }
      const serverNow = Date.now() + offsetRef.current;
      setElapsed(snap.elapsed + Math.max(0, Math.floor((serverNow - snap.atServerMs) / 1000)));
    }, 250);
    return () => clearInterval(tick);
  }, []);

  // timer actions: REST first, then broadcast to the room
  const runTimerAction = async (path, body) => {
    try {
      await apiCall(path, { method: 'POST', body });
      setError('');
    } catch (err) {
      setError(err.message);
      return;
    }
    if (path === '/api/timer/start' || path === '/api/timer/resume') {
      try { await apiCall(`/api/rooms/${roomId}/attach`, { method: 'POST' }); } catch { /* attribution only */ }
    }
    await refreshMine();
    sync();
  };

  const startStudy = () => runTimerAction('/api/timer/start');
  const takeBreak = (mins) => runTimerAction('/api/timer/break', { duration: mins });
  const resumeStudy = () => runTimerAction('/api/timer/resume');
  const endSession = () => runTimerAction('/api/timer/end');

  const addTask = async (e) => {
    e.preventDefault();
    const title = newTask.trim();
    if (!title) return;
    try {
      await apiCall(`/api/rooms/${roomId}/tasks`, { method: 'POST', body: { title } });
      setNewTask('');
      setError('');
      sync();
    } catch (err) {
      setError(err.message);
    }
  };

  const toggleTask = async (taskId) => {
    try {
      await apiCall(`/api/rooms/${roomId}/tasks/${taskId}`, { method: 'PATCH' });
      setError('');
      sync();
    } catch (err) {
      setError(err.message);
    }
  };
    const removeTask = async (taskId) => {
    try {
      await apiCall(`/api/rooms/${roomId}/tasks/${taskId}`, { method: 'DELETE' });
      setError('');
      sync();
    } catch (err) {
      setError(err.message);
    }
  };

  const leaveRoom = async () => {
    try {
      await apiCall(`/api/rooms/${roomId}/members`, { method: 'DELETE' });
      onBack(); // dashboard remounts with a fresh list
    } catch (err) {
      setError(err.message);
    }
  };

  const moveSessionHere = async () => {
    try {
      await apiCall(`/api/rooms/${roomId}/attach`, { method: 'POST' });
      setError('');
      await refreshMine();
      sync();
    } catch (err) {
      setError(err.message);
    }
  };

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError('Could not copy — select the code and copy it manually');
    }
  };

  const localTime = (iso) => {
    if (!iso) return '';
    return new Date(new Date(iso).getTime() + offsetRef.current)
      .toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const st = mine ? mine.state : 'OFFLINE';

  return (
    <div style={{ maxWidth: 760, margin: '0 auto', padding: 16 }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <button onClick={onBack}>← Dashboard</button>
        <div>
          {user && user.name ? <span style={{ marginRight: 8 }}>{user.name}</span> : null}
          <button onClick={onLogout}>Log out</button>
        </div>
      </header>

      {error && <p style={{ color: 'red' }}>{error}</p>}

      {room && (
        <section style={{ marginTop: 16 }}>
          <h2>{room.name}</h2>
          <p>
            Room code: <strong style={{ fontSize: 20 }}>{room.code}</strong>{' '}
            <button onClick={copyCode}>{copied ? 'Copied!' : 'Copy code'}</button>
           <button onClick={leaveRoom}>Leave room</button>
          </p>
          <p style={{ color: '#666' }}>Share this code — friends join it from their Dashboard.</p>
        </section>
      )}

      <section style={{ marginTop: 16 }}>
        <h3>Members (live)</h3>
        {members.length === 0 && <p>Waiting for the first update…</p>}
        <ul style={{ listStyle: 'none', padding: 0 }}>
          {members.map((m) => (
            <li key={m.user_id} style={{ marginBottom: 4 }}>
              {DOT[m.state] || '⚫'} <strong>{m.name}</strong>
              {' '}· this session: {fmtShort(m.elapsed_seconds)}
              {m.state === 'ON_BREAK' && m.break_ends_at
                ? ` · break till ${localTime(m.break_ends_at)}`
                : ''}
            </li>
          ))}
        </ul>
      </section>

      <section style={{ marginTop: 16 }}>
        <h3>Today in this room</h3>
        <p>
          {members.length === 0
            ? '—'
            : members.map((m) => `${m.name}: ${fmtShort(m.today_seconds)}`).join(' · ')}
        </p>
      </section>

      <section style={{ marginTop: 16 }}>
        <h3>My timer</h3>
                {mine && String(mine.room_id || '') !== String(roomId) && (
          <p style={{ color: '#b45309' }}>
            Your running session started outside this room.{' '}
            <button onClick={moveSessionHere}>Move it here</button>
          </p>
        )}
        {st === 'OFFLINE' && (
          <div>
            <p>⚫ Not studying — start when ready. Your time counts the same everywhere.</p>
            <button onClick={startStudy}>Start studying</button>
          </div>
        )}

        {st === 'STUDYING' && (
          <div>
            <p style={{ fontSize: 32 }}>🟢 {fmt(elapsed)}</p>
            {BREAK_OPTIONS.map((b) => (
              <button key={b} onClick={() => takeBreak(b)} style={{ marginRight: 8 }}>
                Break {b}m
              </button>
            ))}
            <button onClick={endSession}>End session</button>
          </div>
        )}

        {st === 'ON_BREAK' && (
          <div>
            <p style={{ fontSize: 28 }}>
              🟡 On break till {localTime(mine && mine.break_ends_at)} — break time never counts
            </p>
            <button onClick={resumeStudy}>Skip break — resume now</button>{' '}
            <button onClick={endSession}>End session</button>
          </div>
        )}

        {st === 'BREAK_OVER' && (
          <div>
            <p>⚪ Break over — nothing counts until you resume</p>
            <button onClick={resumeStudy}>Resume studying</button>{' '}
            <button onClick={endSession}>End session</button>
          </div>
        )}
      </section>

      <section style={{ marginTop: 16 }}>
        <h3>Room tasks (shared)</h3>
        <form onSubmit={addTask}>
          <input
            value={newTask}
            onChange={(e) => setNewTask(e.target.value)}
            placeholder="Add a room task…"
            maxLength={120}
          />{' '}
          <button type="submit">Add</button>
        </form>
        <ul style={{ listStyle: 'none', padding: 0 }}>
          {tasks.map((t) => (
            <li key={t.id}>
              <label
                style={{
                  cursor: 'pointer',
                  textDecoration: t.status === 'DONE' ? 'line-through' : 'none',
                }}
              >
                <input
                  type="checkbox"
                  checked={t.status === 'DONE'}
                  onChange={() => toggleTask(t.id)}
                />{' '}
                {t.title}
              </label>
                            <button onClick={() => removeTask(t.id)} title="Remove task"
                style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#999' }}>✕</button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}