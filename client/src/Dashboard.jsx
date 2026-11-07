import { useEffect, useState } from 'react';
import { api } from './api';

const page = { padding: 40, fontFamily: 'sans-serif', maxWidth: 520 };

function TaskList({ tasks, onToggle, onDelete }) {
  if (tasks.length === 0) {
    return <p style={{ color: '#888' }}>Nothing here.</p>;
  }

  return (
    <ul style={{ paddingLeft: 0, listStyle: 'none' }}>
      {tasks.map((t) => (
        <li key={t.id} style={{ marginBottom: 8 }}>
          <input
            type="checkbox"
            checked={t.status === 'DONE'}
            onChange={() => onToggle(t)}
          />{' '}
          <span style={{ textDecoration: t.status === 'DONE' ? 'line-through' : 'none' }}>
            {t.title}
          </span>{' '}
          <button onClick={() => onDelete(t)}>✕</button>
        </li>
      ))}
    </ul>
  );
}

export default function Dashboard({ user, onLogout }) {
  const [tasks, setTasks] = useState([]);
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');

  // Always re-read from the server after a change (server = source of truth)
  async function loadTasks() {
    try {
      const data = await api('/api/tasks');
      setTasks(data.tasks);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    loadTasks();
  }, []);

  async function addTask(e) {
    e.preventDefault();
    if (!title.trim()) return;
    try {
      await api('/api/tasks', { method: 'POST', body: { title } });
      setTitle('');
      await loadTasks();
    } catch (err) {
      setError(err.message);
    }
  }

  async function toggleTask(task) {
    try {
      await api(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: { status: task.status === 'DONE' ? 'PENDING' : 'DONE' },
      });
      await loadTasks();
    } catch (err) {
      setError(err.message);
    }
  }

  async function deleteTask(task) {
    try {
      await api(`/api/tasks/${task.id}`, { method: 'DELETE' });
      await loadTasks();
    } catch (err) {
      setError(err.message);
    }
  }

  const pending = tasks.filter((t) => t.status === 'PENDING');
  const done = tasks.filter((t) => t.status === 'DONE');

  return (
    <div style={page}>
      <h1>StudySync</h1>
      <p>
        Logged in as <b>{user.name}</b> ·{' '}
        <button onClick={onLogout}>Log out</button>
      </p>

      <h2>My Tasks</h2>
      <form onSubmit={addTask}>
        <input
          placeholder="New task…"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          style={{ padding: 8, width: 300 }}
        />{' '}
        <button type="submit">Add</button>
      </form>

      {error && <p style={{ color: 'crimson' }}>{error}</p>}

      <h3>To do ({pending.length})</h3>
      <TaskList tasks={pending} onToggle={toggleTask} onDelete={deleteTask} />

      <h3>Done ({done.length})</h3>
      <TaskList tasks={done} onToggle={toggleTask} onDelete={deleteTask} />
    </div>
  );
}