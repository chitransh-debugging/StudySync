const BASE = import.meta.env.DEV ? 'http://localhost:5000' : '';

export function getToken() {
  return localStorage.getItem('studysync_token');
}

export function setToken(token) {
  if (token) localStorage.setItem('studysync_token', token);
  else localStorage.removeItem('studysync_token');
}

export async function api(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}