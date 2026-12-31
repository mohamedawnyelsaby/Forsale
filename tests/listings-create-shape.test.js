// A create answers with the same shape a read does.
//
// insert ... returning * carries no profiles embed, so the listing a create answered with had an empty seller and a
// null company while the read path had both - the client's own optimistic row was richer than the server's answer.
// The handler now answers through the same read the GET path uses.
const test = require('node:test');
const assert = require('node:assert');

process.env.SESSION_SECRET = 'test-secret-for-create-shape';
const { issue } = require('../api/_session.js');
const OWNER = 'u-owner';
const bearer = 'Bearer ' + issue({ uid: OWNER, username: 'owner' });

// The fake's GET on listings plays the part of the read path's join: it is the only place `owner` comes from, so a
// body that carries a seller can only have come through that read.
function fake() {
  const tables = {
    profiles: [{ pi_uid: OWNER, username: 'owner', account_role: 'seller' }],
    listings: [], company_members: []
  };
  const rest = async (method, table, { query = '', body } = {}) => {
    const rows = tables[table] || (tables[table] = []);
    if (method === 'GET') {
      if (table !== 'listings') return rows;
      return rows.map(r => ({ ...r, owner: { username: 'owner' } }));
    }
    if (method === 'POST') {
      if (table === 'listings') { const row = { id: '11111111-1111-4111-8111-111111111111', created_at: '2026-12-16T00:00:00Z', ...body }; rows.push(row); return [row]; }
      return [body];
    }
    if (method === 'PATCH') return rows;
    return [];
  };
  // Issue 8: the daily listing cap is the shared atomic counter now, so this fake counts the way Postgres does
  // (one row per key per bucket) instead of answering a constant - a constant would make the cap unreachable and the
  // daily-limit test would pass for the wrong reason.
  const counts = new Map();
  const raw = async (text, values = []) => {
    if (/^delete from rate_hits/i.test(String(text))) return [];
    const k = String(values[0]) + '|' + String(values[1]);
    const n = (counts.get(k) || 0) + 1;
    counts.set(k, n);
    return [{ n }];
  };
  return { configured: () => true, rest, raw, tables, publicUrl: p => 'https://cdn.test/forsale/' + String(p || '') };
}

function routes(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  for (const m of ['../api/listings.js', '../api/_fields.js', '../api/_own.js']) delete require.cache[require.resolve(m)];
  return require('../api/listings.js');
}

test('a created listing comes back with its seller, like a read does', async () => {
  const handler = routes(fake());
  const r = { c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; return this; }, setHeader() {} };
  await handler({
    method: 'POST', url: '/api/listings', headers: { authorization: bearer },
    body: { title: 'Riverbank Duplex', city: 'Cairo', type: 'apt', price_pi: 480, beds: 2, baths: 1, area: 90 }
  }, r);
  assert.equal(r.c, 201, 'the create succeeded');
  assert.equal(r.body.seller, 'owner', 'the seller is the same as the read path reports, not empty');
});
