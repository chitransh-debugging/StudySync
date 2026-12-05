import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

const BASE = import.meta.env.DEV ? 'http://localhost:5000' : '';
const BREAK_OPTIONS = [5, 10, 15, 30];
const DOT_CLASS = { STUDYING: 'd-green', ON_BREAK: 'd-amber', BREAK_OVER: 'd-white', OFFLINE: 'd-grey' };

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
    const s = io(BASE || undefined, { auth: { token: localStorage.getItem('studysync_token') } });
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

  // timer actions: REST first, then broadcast; room-started sessions auto-attach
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
    <div className="wrap" style={{ maxWidth: 860 }}>
      <header className="topbar">
        <button className="btn" onClick={onBack}>← Dashboard</button>
        <div>
          <span className="user-line">{user && user.name}</span>
          <button className="btn" onClick={onLogout}>Log out</button>
        </div>
      </header>

      {error && <p className="error">{error}</p>}

      {room && (
        <section className="glass">
          <h2 style={{ marginTop: 0 }}>{room.name}</h2>
          <p style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span className="tiny">Room code</span>
            <span className="code-pill">{room.code}</span>
            <button className="btn" onClick={copyCode}>{copied ? 'Copied!' : 'Copy'}</button>
            <button className="btn btn-danger" onClick={leaveRoom}>Leave room</button>
          </p>
          <p className="tiny">Share this code — friends join it from their Dashboard.</p>
        </section>
      )}

      <section className="glass">
        <h3 className="sec-title">Members — live</h3>
        {members.length === 0 && <p className="tiny">Waiting for the first update…</p>}
        <ul className="list">
          {members.map((m) => (
            <li key={m.user_id} className="row">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                <span className={'dot ' + (DOT_CLASS[m.state] || 'd-grey')} />
                <strong>{m.name}</strong>
                <span className="muted">this session: {fmtShort(m.elapsed_seconds)}</span>
              </span>
              {m.state === 'ON_BREAK' && m.break_ends_at && (
                <span className="tiny">break till {localTime(m.break_ends_at)}</span>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="glass">
        <h3 className="sec-title">Today in this room</h3>
        <p className="sub" style={{ margin: 0 }}>
          {members.length === 0
            ? '—'
            : members.map((m) => `${m.name}: ${fmtShort(m.today_seconds)}`).join(' · ')}
        </p>
      </section>

      <section className="glass center">
        <h3 className="sec-title">My timer</h3>

        {mine && String(mine.room_id || '') !== String(roomId) && (
          <p className="hint">
            Your running session started outside this room.{' '}
            <button className="btn" onClick={moveSessionHere}>Move it here</button>
          </p>
        )}

        {st === 'OFFLINE' && (
          <>
            <span className="chip chip-off"><span className="dot d-grey" /> Offline</span>
            <p className="sub">Not studying — start when ready. Your time counts the same everywhere.</p>
            <button className="btn btn-primary" onClick={startStudy}>Start studying</button>
          </>
        )}

        {st === 'STUDYING' && (
          <>
            <span className="chip chip-study"><span className="dot d-green" /> Studying</span>
            <div className="clock">{fmt(elapsed)}</div>
            <div className="btn-row">
              {BREAK_OPTIONS.map((b) => (
                <button key={b} className="btn" onClick={() => takeBreak(b)}>Break {b}m</button>
              ))}
            </div>
            <div className="btn-row">
              <button className="btn btn-danger" onClick={endSession}>End session</button>
            </div>
          </>
        )}

        {st === 'ON_BREAK' && (
          <>
            <span className="chip chip-break"><span className="dot d-amber" /> On break</span>
            <p className="sub">Break till {localTime(mine && mine.break_ends_at)} — break time never counts.</p>
            <div className="btn-row">
              <button className="btn btn-primary" onClick={resumeStudy}>Skip break — resume now</button>
              <button className="btn btn-danger" onClick={endSession}>End session</button>
            </div>
          </>
        )}

        {st === 'BREAK_OVER' && (
          <>
            <span className="chip chip-over"><span className="dot d-white" /> Break over</span>
            <p className="sub">Nothing counts until you resume.</p>
            <div className="btn-row">
              <button className="btn btn-primary" onClick={resumeStudy}>Resume studying</button>
              <button className="btn btn-danger" onClick={endSession}>End session</button>
            </div>
          </>
        )}
      </section>

      <section className="glass">
        <h3 className="sec-title">Room tasks — shared</h3>
        <form onSubmit={addTask} style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <input value={newTask} onChange={(e) => setNewTask(e.target.value)}
            placeholder="Add a room task…" maxLength={120} style={{ flex: 1 }} />
          <button className="btn" type="submit">Add</button>
        </form>
        <ul className="list">
          {tasks.map((t) => (
            <li key={t.id} className="row">
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, cursor: 'pointer' }}>
                <input type="checkbox" checked={t.status === 'DONE'} onChange={() => toggleTask(t.id)} />
                <span style={{
                  textDecoration: t.status === 'DONE' ? 'line-through' : 'none',
                  color: t.status === 'DONE' ? 'var(--muted-2)' : 'var(--text)',
                }}>
                  {t.title}
                </span>
              </label>
              <button className="icon-btn" onClick={() => removeTask(t.id)} title="Remove task">✕</button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}