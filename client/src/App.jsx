
import { useEffect, useState } from 'react';
import { api, getToken, setToken } from './api';
import Dashboard from './Dashboard';
import Room from './Room';

const page = { padding: 40, fontFamily: 'sans-serif', maxWidth: 420 };

function userTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

function App() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Tracks which room the user has opened
  const [roomId, setRoomId] = useState(null);

  useEffect(() => {
    if (!getToken()) {
      setChecking(false);
      return;
    }

    api('/api/auth/me')
      .then((data) => setUser(data.user))
      .catch(() => setToken(null))
      .finally(() => setChecking(false));
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);

    try {
      const body =
        mode === 'register'
          ? { name, email, password, timezone: userTimezone() }
          : { email, password };

      const data = await api(`/api/auth/${mode}`, {
        method: 'POST',
        body
      });

      setToken(data.token);
      setUser(data.user);
      setName('');
      setEmail('');
      setPassword('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const logout = () => {
    setToken(null);
    setUser(null);
    setRoomId(null);
  };

  if (checking) return <p style={page}>Loading…</p>;

  if (!user) {
    return (
      <div style={page}>
        <h1>StudySync</h1>
        <p>
          <button onClick={() => setMode('login')} disabled={mode === 'login'}>Log in</button>{' '}
          <button onClick={() => setMode('register')} disabled={mode === 'register'}>Create account</button>
        </p>

        <form onSubmit={submit}>
          {mode === 'register' && (
            <>
              <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required /><br />
            </>
          )}

          <input placeholder="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /><br />

          <input
            placeholder={mode === 'register' ? 'Password (min 8 characters)' : 'Password'}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={mode === 'register' ? 8 : undefined}
            required
          /><br />

          <button type="submit" disabled={busy}>
            {busy ? 'Please wait…' : mode === 'register' ? 'Create account' : 'Log in'}
          </button>
        </form>

        {error && <p style={{ color: 'crimson' }}>{error}</p>}
      </div>
    );
  }

  // If a room is selected, show Room instead of Dashboard
  if (roomId) {
    return (
      <Room
        user={user}
        roomId={roomId}
        onBack={() => setRoomId(null)}
        onLogout={logout}
      />
    );
  }

  // Otherwise, show Dashboard
  return (
    <Dashboard
      user={user}
      onOpenRoom={setRoomId}
      onLogout={logout}
    />
  );
}

export default App;
