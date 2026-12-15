// Saved searches and in-app alerts (SPEC B T11).
//
// A saved search is a T5 filter set, and it is validated by the same whitelist the search itself uses: a saved
// search can only ever ask for what the search page can ask for. Two rules are stricter here than in a search.
// A filter the search would silently drop is refused instead, because a saved search that quietly is not the one
// the person saved is worse than an error. And the same filters saved twice are one saved search, not two.
//
// There is no push channel in Pi Browser, so an alert is a number the page reads when it opens: how many live
// listings match, that were created since the person last looked at that search. Capped at 99.
const { httpErr, enc, UUID } = require('./_util');
const log = require('./_log');
// Required where it is used, not at the top: _search.js captures the database module when it loads, and a saved
// search must count against the same connection the rest of the request used.
const search = () => require('./_search');

const MAX = 10;
const KEYS = ['q', 'city', 'type', 'min_price', 'max_price', 'beds', 'sort', 'bbox'];

// The filters as they are stored: canonical keys, only the ones actually set. Anything the whitelist does not know,
// and anything it cannot read, is a refusal.
function cleanFilters(raw) {
  if (raw == null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw httpErr(400, 'filters must be an object');
  for (const k of Object.keys(raw)) if (!KEYS.includes(k)) throw httpErr(400, `unknown filter: ${k}`);
  const set = k => raw[k] !== undefined && raw[k] !== null && String(raw[k]).trim() !== '';
  const p = search().parse(raw);
  const bad = [];
  if (set('q') && !p.q) bad.push('q');
  if (set('city') && !p.city) bad.push('city');
  if (set('type') && !p.type) bad.push('type');
  if (set('min_price') && p.min == null) bad.push('min_price');
  if (set('max_price') && p.max == null) bad.push('max_price');
  if (set('beds') && p.beds == null) bad.push('beds');
  if (set('sort') && !search().SORTS[String(raw.sort)]) bad.push('sort');
  if (set('bbox') && !p.bbox) bad.push('bbox');
  if (bad.length) throw httpErr(400, `cannot save: ${bad.join(', ')}`);
  if (p.min != null && p.max != null && p.min > p.max) throw httpErr(400, 'min_price is above max_price');
  const f = {};
  if (p.q) f.q = p.q;
  if (p.city) f.city = p.city;
  if (p.type) f.type = p.type;
  if (p.min != null) f.min_price = p.min;
  if (p.max != null) f.max_price = p.max;
  if (p.beds != null) f.beds = p.beds;
  if (p.sort && p.sort !== 'newest') f.sort = p.sort;
  if (p.bbox) f.bbox = [p.bbox.w, p.bbox.s, p.bbox.e, p.bbox.n].join(',');
  return f;
}

async function saveSearch(db, user, body) {
  const filters = cleanFilters((body || {}).filters);
  if (!Object.keys(filters).length) throw httpErr(400, 'a saved search needs at least one filter');
  const label = (body && body.label != null) ? String(body.label).replace(/\s+/g, ' ').trim() : null;
  if (label && label.length > 60) throw httpErr(400, 'label is too long');

  const mine = await db.rest('GET', 'saved_searches', { query: `uid=eq.${enc(user.uid)}&select=id&limit=${MAX + 1}` });
  // saving the same search twice is one saved search: the person pressed the button again, they did not ask for two
  const same = await db.rest('GET', 'saved_searches', {
    query: `uid=eq.${enc(user.uid)}&filters=eq.${enc(JSON.stringify(filters))}&select=id,label,last_seen_at,created_at&limit=1`
  });
  if (same.length) return { ok: true, saved: false, id: same[0].id, label: same[0].label, filters, last_seen_at: same[0].last_seen_at };
  if (mine.length >= MAX) throw httpErr(409, `you can keep up to ${MAX} saved searches`);

  const row = (await db.rest('POST', 'saved_searches', {
    body: { uid: String(user.uid), filters, label }, prefer: 'return=representation'
  }))[0];
  return { ok: true, saved: true, id: row.id, label: row.label, filters, last_seen_at: row.last_seen_at, created_at: row.created_at };
}

// Deletion is scoped to the caller in the query itself, so another person's id matches nothing and reads as 404.
// There is no admin path here and nothing in the body that names an account.
async function deleteSearch(db, user, body) {
  const id = String((body || {}).id || '');
  if (!UUID.test(id)) throw httpErr(400, 'invalid id');
  const rows = await db.rest('DELETE', 'saved_searches', {
    query: `id=eq.${id}&uid=eq.${enc(user.uid)}`, prefer: 'return=representation'
  }).catch(e => {
    // A write that failed is not a row that is gone: 404 would tell the person their search does not exist.
    log.error('write_failed', { where: '_my_alerts', error: String((e && e.message) || e).slice(0, 120) });
    throw httpErr(503, 'could not delete that search just now: try again');
  });
  if (!rows || !rows.length) throw httpErr(404, 'not found');
  return { ok: true, id };
}

async function alerts(db, user) {
  const rows = await db.rest('GET', 'saved_searches', {
    query: `uid=eq.${enc(user.uid)}&select=id,filters,label,last_seen_at,created_at&order=created_at.desc&limit=${MAX}`
  }).catch(e => { log.warn('read_failed', { where: '_my_alerts', error: String((e && e.message) || e).slice(0, 120) }); return []; });
  const out = [];
  for (const r of rows) {
    // a count that fails is a zero for that row, never a failed panel: the rest of the alerts still answer
    const count = await search().countSince(r.filters || {}, r.last_seen_at).catch(() => 0);
    out.push({ id: r.id, label: r.label, filters: r.filters, last_seen_at: r.last_seen_at, created_at: r.created_at, count });
  }
  return { alerts: out, total: Math.min(99, out.reduce((a, b) => a + b.count, 0)), max: MAX };
}

// Marking seen is how a count goes back to zero: it moves the moment the person last looked, never the listings.
async function seen(db, user, body) {
  const now = new Date().toISOString();
  const id = (body || {}).id ? String(body.id) : '';
  if (id) {
    if (!UUID.test(id)) throw httpErr(400, 'invalid id');
    const rows = await db.rest('PATCH', 'saved_searches', {
      query: `id=eq.${id}&uid=eq.${enc(user.uid)}`, body: { last_seen_at: now }, prefer: 'return=representation'
    }).catch(e => {
      log.error('write_failed', { where: '_my_alerts', error: String((e && e.message) || e).slice(0, 120) });
      throw httpErr(503, 'could not mark that search as seen just now: try again');
    });
    if (!rows || !rows.length) throw httpErr(404, 'not found');
    return { ok: true, id, last_seen_at: now };
  }
  await db.rest('PATCH', 'saved_searches', { query: `uid=eq.${enc(user.uid)}`, body: { last_seen_at: now } });
  return { ok: true, last_seen_at: now };
}

module.exports = { saveSearch, deleteSearch, alerts, seen, cleanFilters, MAX };
