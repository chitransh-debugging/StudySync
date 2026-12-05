import { useState, useEffect, useRef, useCallback } from 'react';

const BASE = import.meta.env.DEV ? 'http://localhost:5000' : '';
const BREAK_OPTIONS = [5, 10, 15, 30];

async function apiCall(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = localStorage.getItem('studysync_token');
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

function fmt(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const mm = String(m).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

function fmtShort(totalSeconds) {
  const m = Math.round(Math.max(0, totalSeconds) / 60);
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h${String(m % 60).padStart(2, '0')}` : `${m}m`;
}

export default function Dashboard({ user, onLogout, onOpenRoom }) {
  const [tasks, setTasks] = useState([]);
  const [newTask, setNewTask] = useState('');
  const [error, setError] = useState('');
  const [summary, setSummary] = useState('');
  const [daily, setDaily] = useState([]);
  const [recent, setRecent] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [newRoom, setNewRoom] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [streak, setStreak] = useState(null);
  const [session, setSession] = useState(null);
  const [snapAt, setSnapAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const offsetRef = useRef(0);
  const prevSessionRef = useRef(null);

  const loadTasks = useCallback(async () => {
    try {
      const data = await apiCall('/api/tasks');
      setTasks(data.tasks);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  const loadStats = useCallback(async () => {
    try {
      const [d, s, k] = await Promise.all([
        apiCall('/api/stats/daily?days=7'),
        apiCall('/api/stats/sessions?limit=7'),
        apiCall('/api/stats/streaks'),
      ]);
      setDaily(d.days);
      setRecent(s.sessions);
      setStreak(k);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  const loadRooms = useCallback(async () => {
    try {
      const data = await apiCall('/api/rooms');
      setRooms(data.rooms);
    } catch { /* background list — ignore */ }
  }, []);

  function accept(snap) {
    if (snap && snap.server_now) {
      offsetRef.current = Date.parse(snap.server_now) - Date.now();
    }
    setSession(snap);
    setSnapAt(Date.now());
  }

  const fetchTimer = useCallback(async () => {
    try {
      const t0 = Date.now();
      const data = await apiCall('/api/timer/current');
      const t1 = Date.now();
      if (data.session && data.session.server_now) {
        offsetRef.current = Date.parse(data.session.server_now) - (t0 + t1) / 2;
      }
      const prev = prevSessionRef.current;
      if (prev && !data.session) {
        try {
          const s = await apiCall('/api/stats/sessions?limit=1');
          const last = s.sessions[0];
          if (last && last.id === prev.id && last.status === 'ENDED') {
            setSummary(`Auto-saved while you were away — ${fmt(last.seconds)} recorded.`);
            loadStats();
          }
        } catch { /* never let a nicety break the poll */ }
      }
      prevSessionRef.current = data.session;
      setSession(data.session);
      setSnapAt(t1);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, [loadStats]);

  useEffect(() => {
    loadTasks();
    fetchTimer();
    loadStats();
    loadRooms();
  }, [loadTasks, fetchTimer, loadStats, loadRooms]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const id = setInterval(fetchTimer, 30000);
    return () => clearInterval(id);
  }, [fetchTimer]);

  const serverNow = now + offsetRef.current;
  let view = 'OFFLINE';
  let elapsed = 0;
  let breakLeft = 0;

  if (session) {
    elapsed = session.elapsed_seconds;
    view = session.state;
    if (session.break_ends_at) {
      breakLeft = (Date.parse(session.break_ends_at) - serverNow) / 1000;
      if (view === 'ON_BREAK' && breakLeft <= 0) view = 'BREAK_OVER';
    }
    if (view === 'STUDYING') {
      elapsed += Math.max(0, (now - snapAt) / 1000);
    }
  }

  async function startStudy() {
    try {
      setError(''); setSummary('');
      accept((await apiCall('/api/timer/start', { method: 'POST' })).session);
    } catch (err) { setError(err.message); fetchTimer(); }
  }

  async function takeBreak(minutes) {
    try {
      setError('');
      accept((await apiCall('/api/timer/break', { method: 'POST', body: { duration: minutes } })).session);
    } catch (err) { setError(err.message); fetchTimer(); }
  }

  async function resumeStudy() {
    try {
      setError('');
      accept((await apiCall('/api/timer/resume', { method: 'POST' })).session);
    } catch (err) { setError(err.message); fetchTimer(); }
  }

  async function endStudy() {
    try {
      setError('');
      const data = await apiCall('/api/timer/end', { method: 'POST' });
      prevSessionRef.current = null;
      setSession(null);
      setSummary(`Session saved — ${fmt(data.total_seconds)} of study recorded (breaks not counted).`);
      loadStats();
    } catch (err) { setError(err.message); fetchTimer(); }
  }

  async function addTask(e) {
    e.preventDefault();
    const title = newTask.trim();
    if (!title) return;
    try {
      setError('');
      await apiCall('/api/tasks', { method: 'POST', body: { title } });
      setNewTask('');
      loadTasks();
    } catch (err) { setError(err.message); }
  }

  async function toggleTask(t) {
    try {
      setError('');
      await apiCall(`/api/tasks/${t.id}`, {
        method: 'PATCH',
        body: { status: t.status === 'DONE' ? 'PENDING' : 'DONE' },
      });
      loadTasks();
    } catch (err) { setError(err.message); }
  }

  async function deleteTask(id) {
    try {
      setError('');
      await apiCall(`/api/tasks/${id}`, { method: 'DELETE' });
      loadTasks();
    } catch (err) { setError(err.message); }
  }

  const createRoom = async (e) => {
    e.preventDefault();
    if (!newRoom.trim()) return;
    try {
      await apiCall('/api/rooms', { method: 'POST', body: { name: newRoom.trim() } });
      setNewRoom('');
      await loadRooms();
    } catch (err) { alert(err.message); }
  };

  const joinRoom = async (e) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    try {
      await apiCall('/api/rooms/join', { method: 'POST', body: { code: joinCode.trim().toUpperCase() } });
      setJoinCode('');
      await loadRooms();
    } catch (err) { alert(err.message); }
  };

  const pending = tasks.filter((t) => t.status === 'PENDING');
  const done = tasks.filter((t) => t.status === 'DONE');

  return (
    <div className="wrap">
      <header className="topbar">
        <span className="logo">StudySync</span>
        <div>
          <span className="user-line">{user.name}</span>
          <button className="btn" onClick={onLogout}>Log out</button>
        </div>
      </header>

      <section className="glass center">
        {view === 'OFFLINE' && (
          <>
            <span className="chip chip-off"><span className="dot d-grey" /> Offline</span>
            <h2 style={{ margin: '14px 0 10px' }}>Ready to focus?</h2>
            <button className="btn btn-primary" onClick={startStudy}>Start studying</button>
          </>
        )}
        {view === 'STUDYING' && (
          <>
            <span className="chip chip-study"><span className="dot d-green" /> Studying</span>
            <div className="clock">{fmt(elapsed)}</div>
            <p className="sub">
              session #{session.id} · {session.segment_count} segment{session.segment_count === 1 ? '' : 's'} · breaks don't count
            </p>
            <div className="btn-row">
              <span className="tiny" style={{ alignSelf: 'center' }}>Take a break:</span>
              {BREAK_OPTIONS.map((m) => (
                <button key={m} className="btn" onClick={() => takeBreak(m)}>{m} min</button>
              ))}
            </div>
            <div className="btn-row">
              <button className="btn btn-danger" onClick={endStudy}>End session</button>
            </div>
          </>
        )}
        {view === 'ON_BREAK' && (
          <>
            <span className="chip chip-break"><span className="dot d-amber" /> On break</span>
            <div className="clock" style={{ color: '#fcd34d' }}>{fmt(breakLeft)}</div>
            <p className="sub">Studied so far: <b>{fmt(elapsed)}</b> — paused while you rest.</p>
            <p className="tiny">Break time is never counted. Skip back in early, or wait out the clock.</p>
            <div className="btn-row">
              <button className="btn btn-primary" onClick={resumeStudy}>Skip break</button>
              <button className="btn btn-danger" onClick={endStudy}>End session</button>
            </div>
          </>
        )}
        {view === 'BREAK_OVER' && (
          <>
            <span className="chip chip-over"><span className="dot d-white" /> Break over</span>
            <div className="clock" style={{ color: 'var(--muted)' }}>{fmt(elapsed)}</div>
            <p className="sub">Back at your desk? Resume picks up exactly where you left off.</p>
            <div className="btn-row">
              <button className="btn btn-primary" onClick={resumeStudy}>Resume studying</button>
              <button className="btn btn-danger" onClick={endStudy}>End session</button>
            </div>
          </>
        )}
      </section>

      {error && <p className="error">{error}</p>}
      {summary && <p className="success">{summary}</p>}

      <section className="glass">
        <h3 className="sec-title">This week</h3>
        {streak && streak.current_streak > 0 && (
          <p className="chip chip-streak" style={{ marginBottom: 8 }}>
            {streak.current_streak}-day streak · best {streak.longest_streak}
            {streak.needed_seconds > 0
              ? ` — ${fmtShort(streak.needed_seconds)} today keeps it alive`
              : ' — today counted'}
          </p>
        )}
        {streak && streak.current_streak === 0 && (
          <p className="sub">No streak yet — {fmtShort(streak.needed_seconds)} of study today starts one.</p>
        )}
        <WeekStrip daily={daily} />
      </section>

      <section className="glass">
        <h3 className="sec-title">Recent sessions</h3>
        {recent.length === 0 && <p className="tiny">No sessions yet.</p>}
        <ul className="list">
          {recent.map((s) => (
            <li key={s.id} className="row">
              <span>
                {s.day} · <b>{fmtShort(s.seconds)}</b> · {s.segment_count} segment{s.segment_count === 1 ? '' : 's'}
              </span>
              {s.status === 'ACTIVE' && (
                <span className="live"><span className="dot d-green" /> running now</span>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="glass">
        <h3 className="sec-title">Study rooms</h3>
        {rooms.length === 0 && <p className="tiny">No rooms yet — create one or join with a code.</p>}
        <ul className="list">
          {rooms.map((r) => (
            <li key={r.id} className="row">
              <span>
                <strong>{r.name}</strong> · <span className="code-pill">{r.code}</span> ·{' '}
                <span className="muted">{r.member_count} member{r.member_count === 1 ? '' : 's'}</span>
              </span>
              <button className="btn" onClick={() => onOpenRoom(r.id)}>Open →</button>
            </li>
          ))}
        </ul>
        <form onSubmit={createRoom} style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <input value={newRoom} onChange={(e) => setNewRoom(e.target.value)}
            placeholder="New room name" maxLength={60} style={{ flex: 1 }} />
          <button className="btn" type="submit">Create room</button>
        </form>
        <form onSubmit={joinRoom} style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <input value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
            placeholder="Join code e.g. 4HBAGV" maxLength={6} style={{ flex: 1 }} />
          <button className="btn" type="submit">Join</button>
        </form>
      </section>

      <section className="glass">
        <h3 className="sec-title">Tasks</h3>
        <form onSubmit={addTask} style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
          <input value={newTask} onChange={(e) => setNewTask(e.target.value)}
            placeholder="Add a task…" style={{ flex: 1 }} />
          <button className="btn" type="submit">Add</button>
        </form>
        {tasks.length === 0 && <p className="tiny">Nothing here yet — add your first task.</p>}
        {pending.length > 0 && <p className="tiny" style={{ margin: '10px 0 4px' }}>To do</p>}
        <ul className="list">
          {pending.map((t) => <TaskRow key={t.id} t={t} onToggle={toggleTask} onDelete={deleteTask} />)}
        </ul>
        {done.length > 0 && <p className="tiny" style={{ margin: '10px 0 4px' }}>Done</p>}
        <ul className="list">
          {done.map((t) => <TaskRow key={t.id} t={t} onToggle={toggleTask} onDelete={deleteTask} />)}
        </ul>
      </section>
    </div>
  );
}

function WeekStrip({ daily }) {
  const map = {};
  for (const d of daily) map[d.day] = Number(d.seconds);
  const t = new Date();
  const cols = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(t.getFullYear(), t.getMonth(), t.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    cols.push({
      key,
      secs: map[key] || 0,
      label: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()],
      today: i === 0,
    });
  }
  const max = Math.max(1500, ...cols.map((c) => c.secs)); // 25-min floor: a streak day is never a sliver
  const todaySecs = cols[6].secs;
  return (
    <div>
      <p className="sub" style={{ margin: '2px 0 8px' }}>
        Today: <b>{fmtShort(todaySecs)}</b>
        {todaySecs >= 1500 ? <span className="streak-day"> · streak day</span> : ''}
      </p>
      <div className="week">
        {cols.map((c) => (
          <div key={c.key} className="col">
            <div className="amt">{c.secs > 0 ? fmtShort(c.secs) : ''}</div>
            <div className="barbox">
              <div className="bar" style={{
                height: c.secs > 0 ? `${Math.max(4, Math.round((c.secs / max) * 100))}%` : 2,
                background: c.today
                  ? 'linear-gradient(180deg, #a78bfa, #7c5cf6)'
                  : 'rgba(139, 92, 246, 0.35)',
              }} />
            </div>
            <div className={'lbl' + (c.today ? ' today' : '')}>{c.today ? 'Today' : c.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function TaskRow({ t, onToggle, onDelete }) {
  return (
    <li className="row">
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, cursor: 'pointer' }}>
        <input type="checkbox" checked={t.status === 'DONE'} onChange={() => onToggle(t)} />
        <span style={{
          textDecoration: t.status === 'DONE' ? 'line-through' : 'none',
          color: t.status === 'DONE' ? 'var(--muted-2)' : 'var(--text)',
        }}>
          {t.title}
        </span>
      </label>
      <button className="icon-btn" onClick={() => onDelete(t.id)} title="Delete task">✕</button>
    </li>
  );
}