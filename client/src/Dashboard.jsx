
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

const panel = { border: '1px solid #ddd', borderRadius: 12, padding: 20, marginBottom: 24, textAlign: 'center' };
const clock = { fontSize: 48, fontVariantNumeric: 'tabular-nums', margin: '12px 0', fontWeight: 600 };
const endBtn = { padding: '8px 18px', background: '#dc2626', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' };
const goBtn = { fontSize: 17, padding: '11px 26px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' };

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
            setSummary(`💾 Auto-saved while you were away — ${fmt(last.seconds)} recorded.`);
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
      setSummary(`✅ Session saved — ${fmt(data.total_seconds)} of study recorded (breaks not counted).`);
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
    <div style={{ maxWidth: 680, margin: '0 auto', padding: 24, fontFamily: 'system-ui, sans-serif' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 style={{ margin: 0 }}>📚 StudySync</h1>
        <div>
          <span style={{ marginRight: 12, color: '#555' }}>{user.name}</span>
          <button onClick={onLogout}>Log out</button>
        </div>
      </header>

      <section style={{ ...panel, marginTop: 24 }}>
        {view === 'OFFLINE' && (
          <>
            <h2 style={{ marginTop: 0 }}>⚫ Ready to focus?</h2>
            <button onClick={startStudy} style={goBtn}>▶ Start studying</button>
          </>
        )}
        {view === 'STUDYING' && (
          <>
            <h2 style={{ margin: 0 }}>🟢 Studying</h2>
            <div style={clock}>{fmt(elapsed)}</div>
            <p style={{ margin: '4px 0 12px', color: '#666' }}>
              session #{session.id} · {session.segment_count} segment{session.segment_count === 1 ? '' : 's'} · breaks don't count
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
              <span style={{ alignSelf: 'center', color: '#555' }}>Take a break:</span>
              {BREAK_OPTIONS.map((m) => (
                <button key={m} onClick={() => takeBreak(m)}
                  style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid #ccc', cursor: 'pointer' }}>
                  {m} min
                </button>
              ))}
            </div>
            <button onClick={endStudy} style={endBtn}>■ End session</button>
          </>
        )}
        {view === 'ON_BREAK' && (
          <>
            <h2 style={{ margin: 0 }}>🟡 On break</h2>
            <div style={{ ...clock, color: '#b45309' }}>{fmt(breakLeft)}</div>
            <p style={{ color: '#666', margin: '4px 0' }}>
              Studied so far: <b>{fmt(elapsed)}</b> — paused while you rest.
            </p>
            <p style={{ color: '#888', margin: '4px 0 12px', fontSize: 14 }}>
              Break time is never counted. Skip back in early, or wait out the clock.
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
              <button onClick={resumeStudy} style={goBtn}>▶ Skip break</button>
              <button onClick={endStudy} style={endBtn}>■ End session</button>
            </div>
          </>
        )}
        {view === 'BREAK_OVER' && (
          <>
            <h2 style={{ margin: 0 }}>⚪ Break over</h2>
            <div style={{ ...clock, color: '#888' }}>{fmt(elapsed)}</div>
            <p style={{ color: '#666', margin: '4px 0 12px' }}>
              Back at your desk? Resume picks up exactly where you left off.
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
              <button onClick={resumeStudy} style={goBtn}>▶ Resume studying</button>
              <button onClick={endStudy} style={endBtn}>■ End session</button>
            </div>
          </>
        )}
      </section>

      {error && <p style={{ color: 'red' }}>⚠ {error}</p>}
      {summary && <p style={{ color: '#15803d', fontWeight: 600 }}>{summary}</p>}

      <section style={{ marginBottom: 24 }}>
        <h2>📈 This week</h2>
                {streak && streak.current_streak > 0 && (
          <p style={{ margin: '4px 0', fontWeight: 600, color: '#b45309' }}>
            🔥 {streak.current_streak}-day streak · best {streak.longest_streak}
            {streak.needed_seconds > 0
              ? ` — ${fmtShort(streak.needed_seconds)} today keeps it alive`
              : ' — today counted ✓'}
          </p>
        )}
        {streak && streak.current_streak === 0 && (
          <p style={{ margin: '4px 0', color: '#666' }}>
            No streak yet — {fmtShort(streak.needed_seconds)} of study today starts one 🔥
          </p>
        )}
        <WeekStrip daily={daily} />
        <h2 style={{ marginTop: 24 }}>🕘 Recent sessions</h2>
        {recent.length === 0 && <p style={{ color: '#888' }}>No sessions yet.</p>}
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {recent.map((s) => (
            <li key={s.id} style={{ padding: '6px 0', borderBottom: '1px solid #eee', color: '#333' }}>
              {s.day} · <b>{fmtShort(s.seconds)}</b> · {s.segment_count} segment{s.segment_count === 1 ? '' : 's'}
              {s.status === 'ACTIVE' && <span style={{ color: '#16a34a' }}> · 🟢 running now</span>}
            </li>
          ))}
        </ul>
      </section>

      <section style={{ marginBottom: 24 }}>
  <h2>🏠 Study rooms</h2>

  {rooms.length === 0 && (
    <p style={{ color: '#888' }}>
      No rooms yet — create one or join with a code.
    </p>
  )}

  <ul style={{ listStyle: 'none', padding: 0 }}>
    {rooms.map((r) => (
      <li key={r.id} style={{ marginBottom: 6 }}>
        <strong>{r.name}</strong> · code {r.code} · {r.member_count} member{r.member_count === 1 ? '' : 's'}{' '}
        <button onClick={() => onOpenRoom(r.id)}>Open →</button>
      </li>
    ))}
  </ul>

  <form onSubmit={createRoom} style={{ marginTop: 8 }}>
    <input
      value={newRoom}
      onChange={(e) => setNewRoom(e.target.value)}
      placeholder="New room name"
      maxLength={60}
    />{' '}
    <button type="submit">Create room</button>
  </form>

  <form onSubmit={joinRoom} style={{ marginTop: 8 }}>
    <input
      value={joinCode}
      onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
      placeholder="Join code e.g. 4HBAGV"
      maxLength={6}
    />{' '}
    <button type="submit">Join</button>
  </form>
</section>

      <section>
        <h2>✅ Tasks</h2>
        <form onSubmit={addTask} style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <input value={newTask} onChange={(e) => setNewTask(e.target.value)} placeholder="Add a task…"
            style={{ flex: 1, padding: 10, borderRadius: 8, border: '1px solid #ccc' }} />
          <button type="submit" style={{ padding: '10px 18px', borderRadius: 8, border: '1px solid #ccc', cursor: 'pointer' }}>Add</button>
        </form>
        {tasks.length === 0 && <p style={{ color: '#888' }}>Nothing here yet — add your first task.</p>}
        {pending.length > 0 && <h3 style={{ color: '#555' }}>To do</h3>}
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {pending.map((t) => <TaskRow key={t.id} t={t} onToggle={toggleTask} onDelete={deleteTask} />)}
        </ul>
        {done.length > 0 && <h3 style={{ color: '#555' }}>Done</h3>}
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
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
      <p style={{ margin: '4px 0 10px', color: '#333' }}>
        Today: <b>{fmtShort(todaySecs)}</b>{todaySecs >= 1500 ? ' — streak day 🔥' : ''}
      </p>
      <div style={{ display: 'flex', gap: 8 }}>
        {cols.map((c) => (
          <div key={c.key} style={{ flex: 1, textAlign: 'center' }}>
            <div style={{ fontSize: 11, color: '#666', height: 16 }}>{c.secs > 0 ? fmtShort(c.secs) : ''}</div>
            <div style={{ height: 96, display: 'flex', alignItems: 'flex-end' }}>
              <div style={{
                width: '100%',
                height: c.secs > 0 ? `${Math.max(4, Math.round((c.secs / max) * 100))}%` : 2,
                background: c.today ? '#16a34a' : '#86efac',
                borderRadius: 4,
              }} />
            </div>
            <div style={{ fontSize: 12, color: c.today ? '#16a34a' : '#999', fontWeight: c.today ? 700 : 400 }}>
              {c.today ? 'Today' : c.label}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function TaskRow({ t, onToggle, onDelete }) {
  return (
    <li style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderBottom: '1px solid #eee' }}>
      <input type="checkbox" checked={t.status === 'DONE'} onChange={() => onToggle(t)} />
      <span style={{ flex: 1, textDecoration: t.status === 'DONE' ? 'line-through' : 'none', color: t.status === 'DONE' ? '#999' : '#111' }}>
        {t.title}
      </span>
      <button onClick={() => onDelete(t.id)} title="Delete task"
        style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#999' }}>✕</button>
    </li>
  );
}