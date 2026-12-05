// Minimal Supabase client (REST only, no SDK). Uses the SERVICE key, which must only ever live on the server.
const BUCKET = 'listing-photos';
const base = () => (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const key = () => (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY || '').trim();
const configured = () => Boolean(base() && key());

// Supabase has two kinds of server keys. The legacy service_role key is a JWT (works as apikey AND Bearer token).
// The newer sb_secret_... keys are not JWTs and must be sent in the apikey header ONLY. We pick the right style from
// the key itself and, if Supabase answers 401, try the other style once and remember what worked.
let mode = null; // 'both' | 'apikey'
const hdr = m => (m === 'apikey' ? { apikey: key() } : { apikey: key(), Authorization: `Bearer ${key()}` });
const orderFor = () => (mode ? [mode] : key().startsWith('sb_') ? ['apikey', 'both'] : ['both', 'apikey']);
async function authed(send) {
  let r;
  for (const m of orderFor()) {
    r = await send(hdr(m));
    if (r.status !== 401) { mode = m; return r; }
  }
  return r;
}

async function rest(method, table, { query = '', body, prefer } = {}) {
  const r = await authed(h => fetch(`${base()}/rest/v1/${table}${query ? '?' + query : ''}`, {
    method, headers: { ...h, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000)
  }));
  const text = await r.text(); let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
  if (!r.ok) throw Object.assign(new Error((data && data.message) || `db ${r.status}`), { status: r.status >= 500 ? 502 : 400, detail: data });
  return data;
}
const publicUrl = p => `${base()}/storage/v1/object/public/${BUCKET}/${p}`;
async function upload(path, buf, type) {
  const r = await authed(h => fetch(`${base()}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST', headers: { ...h, 'Content-Type': type, 'x-upsert': 'false' }, body: buf, signal: AbortSignal.timeout(20000)
  }));
  if (!r.ok) throw Object.assign(new Error('upload failed'), { status: 502 });
  return publicUrl(path);
}
// Used by /api/health?test=1 to confirm the tables and the photo bucket exist.
async function ping() { await rest('GET', 'listings', { query: 'select=id&limit=1' }); return true; }
async function bucketExists() {
  const r = await authed(h => fetch(`${base()}/storage/v1/bucket/${BUCKET}`, { headers: h, signal: AbortSignal.timeout(8000) }));
  return r.ok;
}
module.exports = { configured, rest, upload, publicUrl, BUCKET, ping, bucketExists };
