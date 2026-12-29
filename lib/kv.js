function getUrl()   { return process.env.KV_REST_API_URL  || process.env.REDIS_URL || ''; }
function getReadToken() {
  return process.env.KV_REST_API_TOKEN || process.env.KV_REST_API_READ_ONLY_TOKEN || '';
}
function getWriteToken() {
  return process.env.KV_REST_API_TOKEN || '';
}

async function upstashRequest(command, { write = false } = {}) {
  const url   = getUrl();
  const token = write ? getWriteToken() : getReadToken();
  if (!url || !token) { if (write) throw new Error('KV write token not configured'); return null; }
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  if (!res.ok) throw new Error(`Upstash error: ${res.status}`);
  const json = await res.json();
  return json.result;
}

async function kvGet(key) {
  try { return await upstashRequest(['GET', key]); }
  catch (e) { console.error('[kv] GET error:', e.message); return null; }
}

async function kvSet(key, value) {
  const payload = typeof value === 'string' ? value : JSON.stringify(value);
  if (!getUrl() || !getWriteToken()) throw new Error('KV write token not configured');
  try { await upstashRequest(['SET', key, payload], { write: true }); return true; }
  catch (e) { console.error('[kv] SET error:', key, e.message); throw e; }
}

module.exports = { kvGet, kvSet };