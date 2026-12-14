// Server-side search over listings, with keyset pagination.
//
// This is the second of the two places allowed to use db.raw (the other is the atomic counter in api/_limit.js):
// a search needs row-value comparisons and a generated tsvector, which the PostgREST-style translator cannot
// express. Every value is a parameter. The only strings that reach the SQL text come from the SORTS table below,
// chosen by name, never from the request.
const db = require('./_db');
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

function parse(query) {
  const q = query || {};
  const str = (v, max) => { const s = String(v == null ? '' : v).trim(); return s ? s.slice(0, max) : null; };
  const num = (v, min, max) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : null; };
  const sort = SORTS[String(q.sort || 'newest')] ? String(q.sort || 'newest') : 'newest';
  const status = String(q.available || '') === '1' ? ['active'] : ['active', 'reserved'];
  const type = TYPES.includes(String(q.type || '')) ? String(q.type) : null;
  const limit = Math.min(Math.max(Number(q.limit) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const cursor = q.cursor ? unb64(q.cursor) : null;
  const validCursor = cursor && SORTS[cursor.s] && cursor.s === sort && cursor.i && UUID.test(String(cursor.i))
    && (sort === 'newest' ? !Number.isNaN(Date.parse(String(cursor.k))) : Number.isFinite(Number(cursor.k)));
  return {
    q: str(q.q, 120), city: str(q.city, 80), type,
    min: num(q.min_price, 0, 1e9), max: num(q.max_price, 0, 1e9),
    beds: num(q.beds, 0, 50), sort, status, limit,
    cursor: validCursor ? { k: cursor.k, i: String(cursor.i) } : null
  };
}

async function search(rawQuery) {
  const p = parse(rawQuery);
  const s = SORTS[p.sort];
  const values = [p.status, DEMO_UIDS, p.city, p.type, p.min, p.max, p.beds, p.q ? p.q : null];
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
  if (p.city) values[2] = likePattern(p.city);
  if (p.cursor) {
    values.push(p.cursor.k, p.cursor.i);
    where.push(`(${s.key}, id) ${s.cmp} ($${values.length - 1}::${s.cast}, $${values.length}::uuid)`);
  }
  values.push(p.limit + 1);   // one extra row tells us whether there is a next page, without a count
  const sql = `select id, owner_uid, posted_by, company_uid, title, city, type, price_pi, beds, baths, area,
                      description, amenities, photos, status, created_at
                 from listings
                where ${where.join(' and ')}
                order by ${s.order}
                limit $${values.length}`;
  const rows = await db.raw(sql, values);
  const hasMore = rows.length > p.limit;
  const page = hasMore ? rows.slice(0, p.limit) : rows;
  const last = page[page.length - 1];
  return {
    listings: page,
    // no total: a count over the whole table is the query that makes a search page slow exactly when it is busy
    next: hasMore && last ? b64({ s: p.sort, k: s.key === 'created_at' ? last.created_at : Number(last.price_pi), i: last.id }) : null
  };
}

module.exports = { search, parse, SORTS, MAX_LIMIT, DEFAULT_LIMIT };
