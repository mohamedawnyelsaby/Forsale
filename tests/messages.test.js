// One thread per reservation: who may read and write it, how much, and what an XSS payload does.
const test = require('node:test');
const assert = require('node:assert');

process.env.SESSION_SECRET = 'test-secret-for-messages';
const { issue } = require('../api/_session');

const L = '11111111-1111-4111-8111-111111111111';
const R = '22222222-2222-4222-8222-222222222222';
const SELLER = 'u-seller', BUYER = 'u-buyer', STRANGER = 'u-stranger', CO = 'u-co', MEMBER = 'u-member';

function fake(seed = {}) {
  const tables = {
    profiles: [{ pi_uid: SELLER }, { pi_uid: BUYER }, { pi_uid: STRANGER }, { pi_uid: CO, account_role: 'company' }, { pi_uid: MEMBER }],
    listings: [{ id: L, owner_uid: SELLER, company_uid: null, status: 'reserved', title: 'Flat', city: 'Cairo' }],
    reservations: [{ id: R, listing_id: L, buyer_uid: BUYER, payment_id: 'p1', status: 'paid', created_at: new Date().toISOString(), resolved_at: null }],
    payments: [{ pi_payment_id: 'p1', status: 'completed' }],
    company_members: [], messages: [], reservation_reads: [], rate_hits: [],
    ...seed
  };
  const calls = [];
  const match = (row, filters) => filters.every(([c, op, v]) => {
    const x = row[c];
    if (op === 'eq') return String(x) === String(v);
    if (op === 'in') return v.includes(String(x));
    if (op === 'neq') return String(x) !== String(v);
    return true;
  });
  const rest = async (method, table, { query = '', body, prefer } = {}) => {
    calls.push({ method, table, query, body });
    const rows = tables[table] || (tables[table] = []);
    const qs = new URLSearchParams(query || '');
    const filters = [];
    for (const [k, v] of qs) {
      if (['select', 'order', 'limit', 'on_conflict'].includes(k)) continue;
      const i = v.indexOf('.');
      const op = v.slice(0, i), val = v.slice(i + 1);
      if (op === 'in') { const m = /^\((.*)\)$/.exec(val); filters.push([k, 'in', m[1] ? m[1].split(',') : []]); }
      else filters.push([k, op, val]);
    }
    const rep = String(prefer || '').includes('return=representation');
    if (method === 'GET') {
      const out = rows.filter(r => match(r, filters));
      if (qs.get('order') === 'created_at.asc') out.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
      const lim = qs.get('limit'); return lim ? out.slice(0, Number(lim)) : out;
    }
    if (method === 'POST') {
      if (String(prefer || '').includes('merge-duplicates')) {
        const key = table === 'reservation_reads' ? 'reservation_id' : 'id';
        const ex = rows.find(r => String(r[key]) === String(body[key]));
        if (ex) { Object.assign(ex, body); return [ex]; }
      }
      const row = { id: 'm-' + (rows.length + 1), created_at: new Date().toISOString(), ...body };
      rows.push(row);
      return rep ? [row] : undefined;
    }
    if (method === 'PATCH') { const out = rows.filter(r => match(r, filters)); out.forEach(r => Object.assign(r, body)); return rep ? out : undefined; }
    return undefined;
  };
  // Issue 8: the message rate limit is the shared atomic counter, and it fails closed. This fake counts, so a test
  // that sends a handful of messages stays under its hourly cap.
  const counts = new Map();
  const raw = async (text, values = []) => {
    if (/^delete from rate_hits/i.test(String(text))) return [];
    const k = String(values[0]) + '|' + String(values[1]);
    const n = (counts.get(k) || 0) + 1;
    counts.set(k, n);
    return [{ n }];
  };
  return { configured: () => true, rest, raw, calls, tables };
}

function routes(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  for (const m of ['../api/my.js', '../api/_my_messages.js', '../api/_limit.js']) delete require.cache[require.resolve(m)];
  return require('../api/my.js');
}

const res = () => ({ c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} });
const call = async (handler, { method = 'GET', uid, query = {}, body } = {}) => {
  const r = res();
  await handler({ method, url: '/api/my', query, body, headers: uid ? { authorization: 'Bearer ' + issue({ uid, username: uid }) } : {} }, r);
  return r;
};

test('the buyer and the seller can each write, and each sees the other', async () => {
  const db = fake(); const api = routes(db);
  assert.equal((await call(api, { method: 'POST', uid: BUYER, body: { action: 'message-send', reservation_id: R, body: 'Is the flat still available?' } })).c, 200);
  assert.equal((await call(api, { method: 'POST', uid: SELLER, body: { action: 'message-send', reservation_id: R, body: 'Yes, come and see it.' } })).c, 200);
  const buyerThread = await call(api, { uid: BUYER, query: { what: 'messages', reservation_id: R } });
  assert.equal(buyerThread.c, 200);
  assert.equal(buyerThread.body.messages.length, 2);
  assert.deepEqual(buyerThread.body.messages.map(m => m.mine), [true, false]);
});

test('a stranger, and a member of another company, cannot read or write the thread', async () => {
  const db = fake(); const api = routes(db);
  for (const uid of [STRANGER, CO, MEMBER]) {
    assert.equal((await call(api, { uid, query: { what: 'messages', reservation_id: R } })).c, 403, uid + ' read');
    assert.equal((await call(api, { method: 'POST', uid, body: { action: 'message-send', reservation_id: R, body: 'hello' } })).c, 403, uid + ' wrote');
  }
});

test('the company team can answer, and an ex-member cannot', async () => {
  const db = fake();
  db.tables.listings[0].company_uid = CO;
  db.tables.company_members = [{ company_uid: CO, member_uid: MEMBER }];
  const api = routes(db);
  assert.equal((await call(api, { method: 'POST', uid: MEMBER, body: { action: 'message-send', reservation_id: R, body: 'We can show it on Friday.' } })).c, 200);
  db.tables.company_members = [];
  const api2 = routes(db);
  assert.equal((await call(api2, { method: 'POST', uid: MEMBER, body: { action: 'message-send', reservation_id: R, body: 'still here?' } })).c, 403);
});

test('a message has to be between 1 and 1000 characters', async () => {
  const db = fake(); const api = routes(db);
  assert.equal((await call(api, { method: 'POST', uid: BUYER, body: { action: 'message-send', reservation_id: R, body: '   ' } })).c, 400);
  assert.equal((await call(api, { method: 'POST', uid: BUYER, body: { action: 'message-send', reservation_id: R, body: 'x'.repeat(1001) } })).c, 400);
  assert.equal(db.tables.messages.length, 0);
});

test('an XSS payload is stored as text and comes back as text', async () => {
  const db = fake(); const api = routes(db);
  const payload = '<img src=x onerror="alert(1)">';
  assert.equal((await call(api, { method: 'POST', uid: BUYER, body: { action: 'message-send', reservation_id: R, body: payload } })).c, 200);
  const t = await call(api, { uid: SELLER, query: { what: 'messages', reservation_id: R } });
  assert.equal(t.body.messages[0].body, payload, 'nothing was interpreted on the way through');
});

test('sending is rate limited per user', async () => {
  const db = fake(); const api = routes(db);
  // the limiter counts through the data layer; 61 sends in an hour must be refused
  let last = null;
  for (let i = 0; i < 61; i++) last = await call(api, { method: 'POST', uid: BUYER, body: { action: 'message-send', reservation_id: R, body: 'msg ' + i } });
  assert.equal(last.c, 429);
});

test('unread counts come from one pass, and a read mark clears them', async () => {
  const db = fake(); const api = routes(db);
  await call(api, { method: 'POST', uid: SELLER, body: { action: 'message-send', reservation_id: R, body: 'one' } });
  await call(api, { method: 'POST', uid: SELLER, body: { action: 'message-send', reservation_id: R, body: 'two' } });
  const before = await call(api, { uid: BUYER, query: { what: 'threads' } });
  assert.equal(before.c, 200);
  assert.equal(before.body.threads[0].unread, 2);
  assert.equal(before.body.threads[0].role, 'buyer');
  const messageQueries = db.calls.filter(c => c.table === 'messages' && c.method === 'GET' && /reservation_id=in\./.test(c.query));
  assert.equal(messageQueries.length, 1, 'one query for every thread, not one per thread');
  await call(api, { method: 'POST', uid: BUYER, body: { action: 'messages-seen', reservation_id: R } });
  const after = await call(api, { uid: BUYER, query: { what: 'threads' } });
  assert.equal(after.body.threads[0].unread, 0);
});

test('a thread older than 30 days past its resolution is read-only', async () => {
  const db = fake();
  db.tables.reservations[0].resolved_at = new Date(Date.now() - 40 * 864e5).toISOString();
  const api = routes(db);
  const r = await call(api, { method: 'POST', uid: BUYER, body: { action: 'message-send', reservation_id: R, body: 'hello?' } });
  assert.equal(r.c, 400);
  const t = await call(api, { uid: BUYER, query: { what: 'messages', reservation_id: R } });
  assert.equal(t.c, 200, 'still readable');
  assert.equal(t.body.closed, true);
});

/* ---------- A8: the buyer's own thread says buyer ---------- */
test('A8: the buyer\'s own thread reads role buyer, because the read asks for buyer_uid', async () => {
  // api/_my_messages.js built the role from r.buyer_uid, but the reservations read for the caller's own threads did
  // not select it, so on a real database (which returns only the selected columns) the buyer was labelled 'other'.
  const base = fake();
  // PostgREST returns the columns the query names; the shared fake returns whole rows, which is why this was invisible.
  const project = (row, query) => {
    const m = /(?:^|&)select=([^&]*)/.exec(query || '');
    if (!m) return row;
    const sel = decodeURIComponent(m[1]);
    const parts = []; let depth = 0, cur = '';
    for (const ch of sel) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
    }
    parts.push(cur);
    const out = {};
    for (const part of parts) {
      const embed = /^([A-Za-z_]+):/.exec(part);
      if (embed) { if (row[embed[1]] !== undefined) out[embed[1]] = row[embed[1]]; continue; }
      if (row[part] !== undefined) out[part] = row[part];
    }
    return out;
  };
  const db = {
    ...base,
    rest: async (method, table, opts = {}) => {
      const rows = await base.rest(method, table, opts);
      if (method === 'GET' && table === 'reservations' && Array.isArray(rows)) return rows.map(r => project(r, opts.query));
      return rows;
    }
  };
  const api = routes(db);
  const r = await call(api, { uid: BUYER, query: { what: 'threads' } });
  assert.equal(r.c, 200);
  assert.equal(r.body.threads[0].role, 'buyer', 'the person who paid is the buyer of their own thread');
  const own = db.calls.filter(c => c.method === 'GET' && c.table === 'reservations' && /buyer_uid=eq\./.test(c.query));
  assert.equal(own.length, 1, 'one read for the caller\'s own reservations');
  assert.match(own[0].query, /select=[^&]*buyer_uid/, 'and it carries the column the role is computed from');
});
