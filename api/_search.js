// Server-side search over listings, with keyset pagination.
//
// This is the second of the two places allowed to use db.raw (the other is the atomic counter in api/_limit.js):
// a search needs row-value comparisons and a generated tsvector, which the PostgREST-style translator cannot
// express. Every value is a parameter. The only strings that reach the SQL text come from the SORTS table below,
// chosen by name, never from the request.
const db = require('./_db');
const { publicPointSql } = require('./_geo');
const { DEMO_UIDS } = require('./_own');

const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 20;
const TYPES = ['apt', 'villa', 'com', 'land'];

// name -> the order and the keyset comparison it implies. `dir` is baked in here, not read from the query.
const SORTS = {
  newest: { order: 'created_at desc, id desc', key: 'created_at', cmp: '<', cast: 'timestamptz' },
  price_asc: { order: 'price_pi asc, id asc', key: 'price_pi', cmp: '>', cast: 'numeric' },
  price_desc: { order: 'price_pi desc, id desc', key: 'price_pi', cmp: '<', cast: 'numeric' }
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const b64 = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
const unb64 = s => { try { return JSON.parse(Buffer.from(String(s), 'base64url').toString('utf8')); } catch (e) { return null; } };

// LIKE metacharacters are escaped so a query of "%" searches for a percent sign, not for everything.
const likePattern = q => '%' + String(q).replace(/[\\%_]/g, m => '\\' + m) + '%';

// west,south,east,north in degrees. Anything that is not exactly four numbers inside the world, with west before
// east and south before north, is not a box: it is dropped the same way an unreadable price is, never applied as
// a zero that would return nothing.
function parseBbox(v) {
  if (v == null || v === '') return null;
  const parts = String(v).split(',').map(x => Number(String(x).trim()));
  if (parts.length !== 4 || parts.some(x => !Number.isFinite(x))) return null;
  const [w, s, e, n] = parts;
  if (s < -90 || n > 90 || w < -180 || e > 180 || s >= n || w >= e) return null;
  return { w, s, e, n };
}

function parse(query) {
  const q = query || {};
  const str = (v, max) => { const s = String(v == null ? '' : v).trim(); return s ? s.slice(0, max) : null; };
  const num = (v, min, max) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : null; };
  const sort = SORTS[String(q.sort || 'newest')] ? String(q.sort || 'newest') : 'newest';
  const status = String(q.available || '') === '1' ? ['active'] : ['active', 'reserved'];
  const type = TYPES.includes(String(q.type || '')) ? String(q.type) : null;
  const limit = Math.min(Math.max(Number(q.limit) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const cursor = q.cursor ? unb64(q.cursor) : null;
  const bbox = parseBbox(q.bbox);
  const validCursor = cursor && SORTS[cursor.s] && cursor.s === sort && cursor.i && UUID.test(String(cursor.i))
    && (sort === 'newest' ? !Number.isNaN(Date.parse(String(cursor.k))) : Number.isFinite(Number(cursor.k)));
  return {
    q: str(q.q, 120), city: str(q.city, 80), type,
    min: num(q.min_price, 0, 1e9), max: num(q.max_price, 0, 1e9),
    beds: num(q.beds, 0, 50), sort, status, limit, bbox,
    cursor: validCursor ? { k: cursor.k, i: String(cursor.i) } : null
  };
}

// The predicates a filter set means, built once and used by both the search page and a saved search's count. If
// these two ever disagree, a saved search would count something other than what it opens.
// A suspended account's listings are not offered, whatever their status says. This is the second line of defense:
// the suspension itself hides them, and this keeps one that was re-activated by hand from reappearing.
const SUSPENDED_CLAUSE = 'not exists (select 1 from profiles sp where sp.pi_uid = listings.owner_uid and sp.suspended_at is not null)';
// The column arrives with a migration. On a database without it the clause is dropped once and remembered, so a
// search still answers instead of failing on a column that is not there yet.
let suspensionKnown = true;

function filterWhere(p, withSuspension = suspensionKnown) {
  const values = [p.status, DEMO_UIDS, p.city ? likePattern(p.city) : null, p.type, p.min, p.max, p.beds, p.q ? p.q : null];
  const where = [
    'status = any($1::text[])',
    'owner_uid <> all($2::text[])',
    '($3::text is null or city ilike $3 escape \'\\\')',
    '($4::text is null or type = $4)',
    '($5::numeric is null or price_pi >= $5)',
    '($6::numeric is null or price_pi <= $6)',
    '($7::int is null or beds >= $7)',
    "($8::text is null or search_tsv @@ plainto_tsquery('simple', $8))"
  ];
  if (withSuspension) where.push(SUSPENDED_CLAUSE);
  if (p.bbox) {
    // a listing with no point is not in any box: it is left out rather than shown at 0,0 in the Gulf of Guinea
    values.push(p.bbox.s, p.bbox.n, p.bbox.w, p.bbox.e);
    where.push(`(lat is not null and ${publicPointSql('lat')} between $${values.length - 3}::numeric and $${values.length - 2}::numeric`
      + ` and ${publicPointSql('lng')} between $${values.length - 1}::numeric and $${values.length}::numeric)`);
  }
  return { values, where };
}

// How many live listings match a saved filter set and appeared after the person last looked. Capped at 99: the page
// shows a number, and a count above 99 tells nobody anything that 99 does not.
async function countSince(filters, sinceIso) {
  const p = parse({ ...(filters || {}), status: undefined });
  p.status = ['active'];   // an alert is about a home that can be taken now, not one already reserved
  const build = withSuspension => {
    const { values, where } = filterWhere(p, withSuspension);
    values.push(sinceIso || new Date(0).toISOString());
    where.push(`created_at > $${values.length}::timestamptz`);
    return { values, sql: `select least(count(*), 99)::int as n from listings where ${where.join(' and ')}` };
  };
  let rows;
  try { const q = build(suspensionKnown); rows = await db.raw(q.sql, q.values); }
  catch (e) {
    if (e.code !== '42703' || !suspensionKnown) throw e;
    suspensionKnown = false;
    const q = build(false); rows = await db.raw(q.sql, q.values);
  }
  return rows && rows[0] ? Number(rows[0].n) || 0 : 0;
}

async function search(rawQuery) {
  const p = parse(rawQuery);
  const s = SORTS[p.sort];
  const build = withSuspension => {
    const { values, where } = filterWhere(p, withSuspension);
    if (p.cursor) {
      values.push(p.cursor.k, p.cursor.i);
      where.push(`(${s.key}, id) ${s.cmp} ($${values.length - 1}::${s.cast}, $${values.length}::uuid)`);
    }
    values.push(p.limit + 1);   // one extra row tells us whether there is a next page, without a count
    return {
      values,
      sql: `select id, owner_uid, posted_by, company_uid, title, city, type, price_pi, beds, baths, area,
                   description, amenities, photos, status, created_at, lat, lng,
                   -- the cursor at full precision: node-postgres hands created_at back as a Date, which stops at
                   -- milliseconds, so a cursor built from it is earlier than the row it names and every row sharing
                   -- that microsecond - any multi-row insert, since now() is the transaction time - was skipped
                   to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_cursor
              from listings
             where ${where.join(' and ')}
             order by ${s.order}
             limit $${values.length}`
    };
  };
  let rows;
  try { const q = build(suspensionKnown); rows = await db.raw(q.sql, q.values); }
  catch (e) {
    if (e.code !== '42703' || !suspensionKnown) throw e;
    suspensionKnown = false;
    const q = build(false); rows = await db.raw(q.sql, q.values);
  }
  const hasMore = rows.length > p.limit;
  const page = hasMore ? rows.slice(0, p.limit) : rows;
  const last = page[page.length - 1];
  // the cursor is read from created_cursor, then the helper column leaves the rows: it is ours, not the visitor's
  const cursor = last && s.key === 'created_at' ? (last.created_cursor || last.created_at) : null;
  for (const r of page) delete r.created_cursor;
  return {
    listings: page,
    // no total: a count over the whole table is the query that makes a search page slow exactly when it is busy
    next: hasMore && last ? b64({ s: p.sort, k: s.key === 'created_at' ? cursor : Number(last.price_pi), i: last.id }) : null
  };
}

module.exports = { search, countSince, parse, parseBbox, filterWhere, SORTS, MAX_LIMIT, DEFAULT_LIMIT };
