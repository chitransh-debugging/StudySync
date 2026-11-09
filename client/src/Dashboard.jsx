import { useState, useEffect, useRef, useCallback } from 'react';

const BASE = 'http://localhost:5000';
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

const panel = { border: '1px solid #ddd', borderRadius: 12, padding: 20, marginBottom: 24, textAlign: 'center' };
const clock = { fontSize: 48, fontVariantNumeric: 'tabular-nums', margin: '12px 0', fontWeight: 600 };
const endBtn = { padding: '8px 18px', background: '#dc2626', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' };
const goBtn = { fontSize: 17, padding: '11px 26px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' };

export default function Dashboard({ user, onLogout }) {
  const [tasks, setTasks] = useState([]);
  const [newTask, setNewTask] = useState('');
  const [error, setError] = useState('');
  const [summary, setSummary] = useState('');

  const [session, setSession] = useState(null); // last snapshot from the server
  const [snapAt, setSnapAt] = useState(0);      // client Date.now() when it arrived
  const [now, setNow] = useState(Date.now());   // ticking display clock
  const offsetRef = useRef(0);                  // server clock − client clock (ms)
const prevSessionRef = useRef(null); // last snapshot the poll saw

  const loadTasks = useCallback(async () => {
    try {
      const data = await apiCall('/api/tasks');
      setTasks(data.tasks);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  // Store a new server snapshot + the clock offset it implies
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
        // midpoint of the round trip ≈ when the server read its clock
        offsetRef.current = Date.parse(data.session.server_now) - (t0 + t1) / 2;
      }
      // If the session we were just watching vanished, the sweeper saved it.
      const prev = prevSessionRef.current;
      if (prev && !data.session) {
        try {
          const s = await apiCall('/api/stats/sessions?limit=1');
          const last = s.sessions[0];
          if (last && last.id === prev.id && last.status === 'ENDED') {
            setSummary(`💾 Auto-saved while you were away — ${fmt(last.seconds)} recorded.`);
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
  }, []);

  useEffect(() => {
    loadTasks();
    fetchTimer();
  }, [loadTasks, fetchTimer]);

  // display clock — 4 ticks per second, just re-rendering, never counting
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  // safety-net sync with the server every 30s
  useEffect(() => {
    const id = setInterval(fetchTimer, 30000);
    return () => clearInterval(id);
  }, [fetchTimer]);

  // ---------- derive everything we display from the snapshot ----------
  const serverNow = now + offsetRef.current; // "what time does the server think it is?"
  let view = 'OFFLINE';
  let elapsed = 0;
  let breakLeft = 0;

  if (session) {
    elapsed = session.elapsed_seconds;
    view = session.state;
    if (session.break_ends_at) {
      breakLeft = (Date.parse(session.break_ends_at) - serverNow) / 1000;
      if (view === 'ON_BREAK' && breakLeft <= 0) view = 'BREAK_OVER'; // ⚪ flips locally
    }
    if (view === 'STUDYING') {
      // delta between two client-clock readings — offset cancels out,
      // so this is exact even if the two clocks disagree
      elapsed += Math.max(0, (now - snapAt) / 1000);
    }
  }

  // ---------- actions ----------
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
      setSession(null);
      setSummary(`✅ Session saved — ${fmt(data.total_seconds)} of study recorded (breaks not counted).`);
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

      <section>
        <h2>✅ Tasks</h2>
        <form onSubmit={addTask} style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <input
            value={newTask}
            onChange={(e) => setNewTask(e.target.value)}
            placeholder="Add a task…"
            style={{ flex: 1, padding: 10, borderRadius: 8, border: '1px solid #ccc' }}
          />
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