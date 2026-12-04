// Minimal Supabase client (REST only, no SDK). Uses the SERVICE key, which must only ever live on the server.
const BUCKET = 'listing-photos';
const base = () => (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const key = () => process.env.SUPABASE_SERVICE_KEY || '';
const configured = () => Boolean(base() && key());
const auth = () => ({ apikey: key(), Authorization: `Bearer ${key()}` });

async function rest(method, table, { query = '', body, prefer } = {}) {
  const r = await fetch(`${base()}/rest/v1/${table}${query ? '?' + query : ''}`, {
    method, headers: { ...auth(), 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000)
  });
  const text = await r.text(); let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
  if (!r.ok) throw Object.assign(new Error((data && data.message) || `db ${r.status}`), { status: r.status >= 500 ? 502 : 400, detail: data });
  return data;
}
const publicUrl = p => `${base()}/storage/v1/object/public/${BUCKET}/${p}`;
async function upload(path, buf, type) {
  const r = await fetch(`${base()}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST', headers: { ...auth(), 'Content-Type': type, 'x-upsert': 'false' }, body: buf, signal: AbortSignal.timeout(20000)
  });
  if (!r.ok) throw Object.assign(new Error('upload failed'), { status: 502 });
  return publicUrl(path);
}
// Used by /api/health?test=1 to confirm the tables and the photo bucket exist.
async function ping() { await rest('GET', 'listings', { query: 'select=id&limit=1' }); return true; }
async function bucketExists() {
  const r = await fetch(`${base()}/storage/v1/bucket/${BUCKET}`, { headers: auth(), signal: AbortSignal.timeout(8000) });
  return r.ok;
}
module.exports = { configured, rest, upload, publicUrl, BUCKET, ping, bucketExists };
