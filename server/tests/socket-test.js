// Phase 2 Part 2 contract test. Server must be running. Run from repo root:
//   node .\server\tests\socket-test.js
const { io } = require('socket.io-client');

const BASE = 'http://localhost:5000';
const results = [];
function check(name, ok, detail = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

async function api(path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${JSON.stringify(data)}`);
  return data;
}

function connect(token) {
  return new Promise((resolve, reject) => {
    const s = io(BASE, { auth: { token } });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
    setTimeout(() => reject(new Error('connect timeout')), 5000);
  });
}

function waitRoomState(s, predicate, label, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error(`timed out: ${label}`)); }, timeoutMs);
    function onErr(e) { cleanup(); reject(new Error(`room_error during "${label}": ${e.error}`)); }
    function on(st) { if (predicate(st)) { cleanup(); resolve(st); } }
    function cleanup() { clearTimeout(timer); s.off('room_state', on); s.off('room_error', onErr); }
    s.on('room_state', on);
    s.on('room_error', onErr);
  });
}


(async () => {
  try {
    const a = await api('/api/auth/login', { method: 'POST', body: { email: 'chitransh@test.com', password: 'password123' } });
    const b = await api('/api/auth/login', { method: 'POST', body: { email: 'rahul@test.com', password: 'password123' } });
    for (const t of [a.token, b.token]) { try { await api('/api/timer/end', { method: 'POST', token: t }); } catch {} }

    const made = await api('/api/rooms', { method: 'POST', token: a.token, body: { name: 'Socket Test' } });
    const roomId = made.room.id;

    const sa = await connect(a.token);
    const sb = await connect(b.token);
    check('both sockets connected (JWT handshake)', sa.connected && sb.connected);

    sa.emit('join_room', { roomId });
    const st1 = await waitRoomState(sa, (st) => st.room && st.room.id === roomId, 'first broadcast');
    check('A joins fresh room -> exactly 1 member', st1.members.length === 1);
    check('that member is OFFLINE before any studying', st1.members[0].state === 'OFFLINE');

    const err = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('no room_error arrived')), 5000);
      sb.once('room_error', (e) => { clearTimeout(t); resolve(e); });
      sb.emit('join_room', { roomId });
    });
    check('non-member B rejected with room_error', /not a member/i.test(err.error || ''), err.error);

    await api('/api/rooms/join', { method: 'POST', token: b.token, body: { code: made.room.code } });
    sb.emit('join_room', { roomId });
    const st2 = await waitRoomState(sa, (st) => st.members.length === 2, 'second member appears');
    check('after REST join + socket join -> 2 members', st2.members.length === 2);

    await api('/api/timer/start', { method: 'POST', token: a.token });
    sa.emit('room_sync');
    await waitRoomState(sb, (st) => st.members.find((m) => m.user_id === a.user.id)?.state === 'STUDYING', 'A studying');
    check('REST start + sync -> B sees A STUDYING', true);

    await api('/api/timer/break', { method: 'POST', token: a.token, body: { duration: 5 } });
    sa.emit('room_sync');
    await waitRoomState(sb, (st) => st.members.find((m) => m.user_id === a.user.id)?.state === 'ON_BREAK', 'A on break');
    check('REST break + sync -> B sees A ON_BREAK', true);

    await api('/api/timer/end', { method: 'POST', token: a.token });
    sa.emit('room_sync');
    await waitRoomState(sb, (st) => st.members.find((m) => m.user_id === a.user.id)?.state === 'OFFLINE', 'A offline');
    check('REST end + sync -> B sees A OFFLINE', true);

    const bad = io(BASE, { auth: { token: 'garbage' } });
    const rejected = await new Promise((resolve) => {
      bad.on('connect', () => resolve(false));
      bad.on('connect_error', () => resolve(true));
      setTimeout(() => resolve('timeout'), 4000);
    });
    check('garbage token rejected at handshake', rejected === true);
    bad.close();

    sa.close(); sb.close();
    await new Promise((r) => setTimeout(r, 300));
    const pass = results.filter(Boolean).length;
    console.log(`\n${pass}/${results.length} checks passed`);
    process.exit(pass === results.length ? 0 : 1);
  } catch (e) {
    console.error('ABORT:', e.message);
    process.exit(1);
  }
})();