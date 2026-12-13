// RETIRED BACKEND - DO NOT READ A GREEN RUN AS PROOF OF THE CURRENT PATH.
//
// These tests exercise the Supabase PostgREST client that api/_db.js used to be. The data layer now speaks
// Postgres directly (api/_db.js + api/_pg.js), so this file covers code that production no longer runs.
// It is kept because it documents the route contracts, and it is excluded from `npm test`.
// Run it with: npm run test:legacy
//
// An in-memory stand-in for Supabase (REST + Storage) and the Pi API, so the server logic can be tested without any account.
const crypto = require('crypto');
const { issue } = require('../../api/_session');
const SB = 'https://sb.test';

function createBackend() {
  const db = { profiles: [], listings: [], payments: [], reservations: [], reports: [] };
  const storage = [], tokens = {}, payments = {}, piCalls = [];
  let seq = 0;
  const now = () => new Date(Date.now() + (seq++)).toISOString();
  Object.assign(process.env, { SESSION_SECRET: 'test-session-secret', SUPABASE_URL: SB, SUPABASE_SERVICE_KEY: 'service-key', PI_API_KEY: 'pi-key' });
  delete process.env.RESERVATION_PI; delete process.env.PI_SANDBOX; delete process.env.SHOW_SAMPLES;

  const reply = (data, status = 200) => ({ ok: status < 400, status, text: async () => (data === undefined ? '' : JSON.stringify(data)), json: async () => data });

  function matches(row, params) {
    for (const [k, v] of params) {
      if (['select', 'order', 'limit'].includes(k)) continue;
      const [op, ...rest] = v.split('.'), val = rest.join('.');
      const cell = row[k] === undefined || row[k] === null ? '' : String(row[k]);
      if (op === 'eq' && cell !== val) return false;
      if (op === 'neq' && cell === val) return false;
      if (op === 'gte' && !(cell >= val)) return false;
      if (op === 'in' && !val.replace(/^\(|\)$/g, '').split(',').includes(cell)) return false;
    }
    return true;
  }
  function embed(row, select) {
    const out = { ...row };
    if (/owner:profiles/.test(select)) out.owner = db.profiles.find(p => p.pi_uid === row.owner_uid) || null;
    if (/buyer:profiles/.test(select)) out.buyer = db.profiles.find(p => p.pi_uid === row.buyer_uid) || null;
    if (/listing:listings/.test(select)) out.listing = db.listings.find(l => l.id === row.listing_id) || null;
    return out;
  }
  const defaults = {
    profiles: () => ({ role: 'user', verified: false, created_at: now() }),
    listings: () => ({ id: crypto.randomUUID(), description: '', amenities: [], photos: [], beds: 0, baths: 0, area: 0, verified: false, status: 'pending_payment', created_at: now(), updated_at: now() }),
    payments: () => ({ status: 'approved', created_at: now() }),
    reservations: () => ({ id: crypto.randomUUID(), status: 'paid', created_at: now() }),
    reports: () => ({ id: crypto.randomUUID(), note: '', created_at: now() })
  };
  const exists = (table, row) => db[table].find(r =>
    table === 'profiles' ? r.pi_uid === row.pi_uid : table === 'payments' ? r.pi_payment_id === row.pi_payment_id
      : table === 'reservations' ? r.listing_id === row.listing_id && r.buyer_uid === row.buyer_uid
        : table === 'reports' ? r.listing_id === row.listing_id && r.reporter_uid === row.reporter_uid : false);

  function rest(method, table, u, opts) {
    if (!db[table]) return reply({ message: 'no such table' }, 404);
    const params = [...u.searchParams], prefer = (opts.headers && opts.headers.Prefer) || '', select = u.searchParams.get('select') || '*';
    if (method === 'GET') {
      let rows = db[table].filter(r => matches(r, params));
      const order = u.searchParams.get('order');
      if (order) { const [f, dir] = order.split('.'); rows = [...rows].sort((a, b) => (a[f] < b[f] ? -1 : 1) * (dir === 'desc' ? -1 : 1)); }
      if (u.searchParams.get('limit')) rows = rows.slice(0, Number(u.searchParams.get('limit')));
      return reply(rows.map(r => embed(r, select)));
    }
    if (method === 'POST') {
      const items = [].concat(JSON.parse(opts.body)), made = [];
      for (const it of items) {
        const dup = exists(table, it);
        if (dup) {
          if (prefer.includes('merge-duplicates')) Object.assign(dup, it);
          else if (!prefer.includes('ignore-duplicates')) return reply({ message: 'duplicate key' }, 409);
          continue;
        }
        const row = { ...defaults[table](), ...it }; db[table].push(row); made.push(row);
      }
      return reply(prefer.includes('return=representation') ? made : undefined, 201);
    }
    if (method === 'PATCH') {
      const rows = db[table].filter(r => matches(r, params)), body = JSON.parse(opts.body);
      rows.forEach(r => Object.assign(r, body));
      return reply(prefer.includes('return=representation') ? rows : undefined);
    }
    return reply({ message: 'unsupported' }, 400);
  }

  async function fetchImpl(url, opts = {}) {
    const u = new URL(url), method = (opts.method || 'GET').toUpperCase();
    if (u.origin === SB) {
      const h = opts.headers || {};
      if (be.strict === 'legacy' && !h.Authorization) return reply({ message: 'no auth' }, 401);
      if (be.strict === 'sb' && h.Authorization) return reply({ message: 'Invalid JWT' }, 401);
      if (u.pathname === '/storage/v1/bucket/listing-photos') return reply({ id: 'listing-photos', public: true });
      if (u.pathname.startsWith('/rest/v1/')) return rest(method, u.pathname.split('/')[3], u, opts);
      if (u.pathname.startsWith('/storage/v1/object/listing-photos/')) { storage.push({ path: u.pathname.replace('/storage/v1/object/listing-photos/', ''), bytes: opts.body.length }); return reply({ Key: 'ok' }); }
    }
    if (u.origin === 'https://backend.appstudio-u7cm9zhmha0ruwv8.piappengine.com' && u.pathname === '/pi/auth/v1/login') {
      be.loginCalls.push(JSON.parse(opts.body));
      if (be.studioDown) return reply({ error: 'Resource not found.' }, 404);
      if (be.studioOrigin && (opts.headers || {}).Origin !== be.studioOrigin) return reply({ error: 'Resource not found.' }, 404);
      const t = JSON.parse(opts.body).accessToken;
      return tokens[t] ? reply({ sessionToken: 'appstudio-own-token', user: tokens[t] }) : reply({ error: 'unauthorized' }, 401);
    }
    if (u.origin === 'https://api.minepi.com') {
      piCalls.push({ path: u.pathname, method });
      if (u.pathname === '/v2/me') be.meCalls++;
      const m = u.pathname.match(/^\/v2\/(me|payments\/([^/]+)(?:\/(approve|complete|cancel))?)$/);
      if (!m) return reply({ error: 'not found' }, 404);
      if (m[1] === 'me') { const t = (opts.headers.Authorization || '').replace('Bearer ', ''); return tokens[t] ? reply(tokens[t]) : reply({ error: 'unauthorized' }, 401); }
      const p = payments[m[2]]; if (!p) return reply({ error: 'payment not found' }, 404);
      if (p.key && (opts.headers.Authorization || '') !== 'Key ' + p.key) return reply({ error: 'forbidden' }, 403);   // owned by another app's key
      if (!m[3]) return reply(p);
      if (m[3] === 'approve') { p.status.developer_approved = true; return reply(p); }
      if (m[3] === 'cancel') { p.status.cancelled = true; return reply(p); }
      const txid = JSON.parse(opts.body).txid;
      if (!p.status.developer_approved) return reply({ error: 'not approved' }, 400);
      p.transaction = { txid, verified: true }; p.status.developer_completed = true; return reply(p);
    }
    return reply({ error: 'unexpected url ' + url }, 500);
  }
  global.fetch = fetchImpl;
  const be = { strict: null, loginCalls: [], meCalls: 0 };

  return Object.assign(be, {
    db, storage, SB, piCalls,
    piApprovals: () => piCalls.filter(c => /\/approve$/.test(c.path)).length,
    addUser: (token, uid, username) => { tokens[token] = { uid, username }; known[token] = { uid, username }; },
    addPayment: (id, uid, amount, metadata, extra = {}) => { payments[id] = { identifier: id, user_uid: uid, amount, metadata, status: { developer_approved: false, developer_completed: false, cancelled: false, user_cancelled: false }, transaction: null, ...extra }; return payments[id]; },
    payment: id => payments[id]
  });
}

const known = {};
// Calls an API handler the way Vercel does. A registered test token is sent as the signed session /api/login would issue.
async function call(handler, { method = 'GET', query = {}, body, headers = {}, token, raw } = {}) {
  if (token && !raw && known[token]) token = issue(known[token]);
  const req = { method, query, body, headers: { ...headers, ...(token ? { authorization: 'Bearer ' + token } : {}) }, url: '/test' };
  const res = { statusCode: 200, headers: {}, headersSent: false,
    status(c) { this.statusCode = c; return this; }, setHeader(k, v) { this.headers[k] = v; },
    json(j) { this.body = j; this.headersSent = true; }, send(s) { this.body = s; this.headersSent = true; } };
  await handler(req, res);
  return { status: res.statusCode, body: res.body, headers: res.headers };
}
const jpeg = (n = 3000) => { const b = Buffer.alloc(n, 7); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; return b; };
module.exports = { createBackend, call, jpeg, SB };
