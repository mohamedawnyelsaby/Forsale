// A missing migration must not be silent.
//
// api/_fields.js keeps its fallback: a database without the geo or badge columns still serves listings, which is what
// lets this code deploy before the migration. What changed is that the fallback now says so, once per process, and
// the key-protected /api/health reports which optional migrations are present.
const test = require('node:test');
const assert = require('node:assert/strict');

function fieldsWith(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  for (const m of ['../api/_fields.js', '../api/_log.js']) delete require.cache[require.resolve(m)];
  return require('../api/_fields.js');
}

function capture() {
  const lines = [];
  const real = console.error;
  console.error = (...a) => { lines.push(a.join(' ')); };
  return { lines, restore: () => { console.error = real; } };
}

const noColumn = () => Object.assign(new Error('column "lat" does not exist'), { code: '42703' });

test('a database without the new columns still serves listings, and says so exactly once', async () => {
  const queries = [];
  const db = {
    configured: () => true,
    rest: async (method, table, { query }) => {
      queries.push(query);
      if (query.includes('select=id,owner_uid,posted_by,company_uid,title,city,type,price_pi,beds,baths,area,description,amenities,photos,status,created_at,lat,lng')) throw noColumn();
      return [{ id: 'L1', title: 'Fallback Flat' }];
    }
  };
  const f = fieldsWith(db);
  const cap = capture();
  const out = [];
  for (let i = 0; i < 3; i++) out.push(await f.rows(db, 'status=eq.active'));
  cap.restore();

  assert.equal(out.length, 3);
  assert.equal(out[0][0].id, 'L1', 'the safe query answered');
  assert.equal(queries.filter(q => q.includes('lat,lng')).length, 3, 'every read tried the full column list first');
  assert.equal(queries.filter(q => q.includes('select=id,owner_uid,posted_by,company_uid,title,city,type,price_pi,beds,baths,area,description,amenities,photos,status,created_at,owner')).length, 3, 'and fell back each time');

  const warns = cap.lines.map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean)
    .filter(l => l.event === 'schema_fallback');
  assert.equal(warns.length, 1, 'one warning per process, not one per query');
  assert.equal(warns[0].level, 'warn');
  assert.equal(warns[0].feature, 'listings');
  assert.match(String(warns[0].dropped), /lat,lng/);
  assert.equal(warns[0].code, '42703');
  // nothing from a row, and nothing that looks like a credential
  assert.equal(/Fallback Flat|L1/.test(JSON.stringify(warns[0])), false, 'no row data in the line');
});

test('an error that is not a missing column is still thrown, and logs nothing', async () => {
  const db = { configured: () => true, rest: async () => { throw Object.assign(new Error('boom'), { code: '08006' }); } };
  const f = fieldsWith(db);
  const cap = capture();
  await assert.rejects(() => f.rows(db, 'status=eq.active'), /boom/);
  cap.restore();
  const warns = cap.lines.map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean)
    .filter(l => l.event === 'schema_fallback');
  assert.equal(warns.length, 0, 'a connection error is not a schema fallback');
});

test('/api/health reports which optional migrations are present, for a caller with the key', async () => {
  const db = {
    configured: () => true,
    rest: async () => [],
    ping: async () => true,
    bucketExists: async () => true,
    raw: async (sql) => {
      assert.match(sql, /information_schema\.columns/, 'columns are asked about');
      assert.match(sql, /information_schema\.tables/, 'tables are asked about');
      assert.match(sql, /current_schema\(\)/, 'scoped to the current schema');
      return [{ geo: true, badge: false, deleted_at: true, reservations: true, messages: true, photo_hashes: true, ai_cache: true, saved_searches: true, events: false, rate_hits: true, beacon_runs: false }];
    }
  };
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  delete require.cache[require.resolve('../api/health.js')];
  const health = require('../api/health.js');
  process.env.VERCEL_ENV = 'production'; process.env.HEALTH_KEY = 'k-abcdef';
  const r = { c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} };
  await health({ method: 'GET', url: '/api/health', query: { key: 'k-abcdef' }, headers: {} }, r);
  delete process.env.HEALTH_KEY; delete process.env.VERCEL_ENV;

  assert.equal(r.c, 200);
  assert.equal(r.body.schema.geo, true);
  assert.equal(r.body.schema.badge, false, 'a missing badge migration is visible');
  assert.equal(r.body.schema.events, false);
  for (const k of ['geo', 'badge', 'deleted_at', 'reservations', 'messages', 'photo_hashes', 'ai_cache', 'saved_searches', 'events', 'rate_hits']) {
    assert.equal(typeof r.body.schema[k], 'boolean', `${k} is a boolean`);
  }
  // H5: the heartbeat table is part of the probe. A dropped beacon_runs otherwise reads as "no page has ever asked",
  // which is a claim about the owner's behaviour when the truth is that the record is missing.
  assert.ok('beacon_runs' in r.body.schema, 'beacon_runs is asked about, not assumed present');
  assert.equal(typeof r.body.schema.beacon_runs, 'boolean');
});

test('a failing schema probe reports unavailable and never breaks the health answer', async () => {
  const db = { configured: () => true, rest: async () => [], raw: async () => { throw new Error('information_schema unavailable'); } };
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  delete require.cache[require.resolve('../api/health.js')];
  const health = require('../api/health.js');
  const r = { c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} };
  await health({ method: 'GET', url: '/api/health', query: {}, headers: {} }, r);
  assert.equal(r.c, 200, 'the endpoint still answers');
  assert.deepEqual(r.body.schema, { error: 'unavailable' });
});

// T4: the runtime probes. A probe that fails says ok:false instead of taking the whole health answer down with it,
// because "sharp will not load on this platform" is exactly what someone needs to read at 2am.
test('the runtime section reports sharp, the node version and how long a query took', async () => {
  const db = {
    configured: () => true,
    rest: async () => [],
    raw: async () => [{ ok: 1 }]
  };
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  delete require.cache[require.resolve('../api/health.js')];
  const health = require('../api/health.js');
  const r = { c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} };
  await health({ method: 'GET', url: '/api/health', query: {}, headers: {} }, r);

  assert.equal(r.c, 200);
  assert.equal(r.body.runtime.node, process.version);
  assert.equal(typeof r.body.runtime.sharp.ok, 'boolean', 'sharp either loads or says it did not');
  if (r.body.runtime.sharp.ok) assert.match(String(r.body.runtime.sharp.version), /^\d+\./, 'a version, not a boolean');
  assert.equal(typeof r.body.runtime.db_ms, 'number');
  assert.ok(r.body.runtime.db_ms >= 0);
});

test('a probe that throws reports ok:false and the endpoint still answers', async () => {
  const db = {
    configured: () => true,
    rest: async () => [],
    raw: async (sql) => { if (/select 1 as ok/.test(sql)) throw new Error('connection terminated'); return []; }
  };
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  delete require.cache[require.resolve('../api/health.js')];
  const health = require('../api/health.js');
  const r = { c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} };
  await health({ method: 'GET', url: '/api/health', query: {}, headers: {} }, r);
  assert.equal(r.c, 200, 'the endpoint answered anyway');
  assert.equal(r.body.runtime.db_ms, null, 'no time to report when the query failed');
  assert.match(String(r.body.runtime.db_error), /connection terminated/);
});
