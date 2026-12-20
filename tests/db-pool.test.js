// The pool, and the number of round trips a page costs (T7).
//
// Nothing here touches a database: the pool is proved by capturing the options node-postgres is constructed with, and
// the round trips are proved by counting the calls the search path makes. The numbers in the spec - 4049 ms cold,
// 671 ms warm - cannot be reproduced without a deployment, and this file does not pretend to.
const test = require('node:test');
const assert = require('node:assert/strict');

const pools = [];
const queries = [];
class FakePool {
  constructor(opts) { this.opts = opts; pools.push(opts); }
  query(text, values) { queries.push({ text, values }); return Promise.resolve({ rows: [] }); }
  connect() { return Promise.resolve({ query: (t, v) => { queries.push({ text: t, values: v }); return Promise.resolve({ rows: [] }); }, release() {} }); }
}

function fresh() {
  pools.length = 0; queries.length = 0;
  const pgPath = require.resolve('pg');
  require.cache[pgPath] = { id: pgPath, filename: pgPath, loaded: true, children: [], paths: [], exports: { Pool: FakePool } };
  delete require.cache[require.resolve('../api/_db.js')];
  delete require.cache[require.resolve('../api/_search.js')];
  delete require.cache[require.resolve('../api/listings.js')];
  process.env.DATABASE_URL = 'postgres://user:pw@db.example.com:5432/forsale?sslmode=require';
  return require('../api/_db.js');
}

test('the pool is sized for a serverless function, with a bound on every wait', () => {
  const db = fresh();
  db.raw('select 1');
  assert.equal(pools.length, 1, 'one pool per process');
  const o = pools[0];
  assert.equal(o.max, 3, 'three connections, not a server-sized pool');
  assert.equal(o.idleTimeoutMillis, 10000);
  assert.equal(o.connectionTimeoutMillis, 10000);
  assert.equal(o.allowExitOnIdle, true, 'a finished invocation does not hold the process open');
  assert.equal(o.statement_timeout, 15000, 'a runaway query is cut off by the server');
  assert.equal(o.application_name, 'forsale', 'the connections are identifiable in the database');
  assert.deepEqual(o.ssl, { rejectUnauthorized: false }, 'TLS on, with the platform chain accepted');
  assert.equal(o.connectionString.includes('sslmode'), false, 'the URL sslmode is dropped, so the driver does not warn on every connection');
});

test('the pool is created once and reused for every later query', async () => {
  const db = fresh();
  await db.raw('select 1');
  await db.raw('select 2');
  await db.rest('GET', 'profiles', { query: 'select=pi_uid' });
  assert.equal(pools.length, 1, 'still one pool');
});

test('PGPOOL_MAX changes the size without a code change', () => {
  process.env.PGPOOL_MAX = '5';
  const db = fresh();
  db.raw('select 1');
  assert.equal(pools[0].max, 5);
  delete process.env.PGPOOL_MAX;
});

test('one page of the public list is one query', async () => {
  const db = fresh();
  const search = require('../api/_search.js');
  queries.length = 0;
  await search.search({});
  assert.equal(queries.length, 1, 'a search page is one statement');
  assert.match(queries[0].text, /from listings/);
});

test('a transaction takes one connection, and gives it back', async () => {
  const db = fresh();
  let released = 0;
  const client = { query: (t, v) => { queries.push({ text: t, values: v }); return Promise.resolve({ rows: [] }); }, release() { released++; } };
  db.__proto__ = db.__proto__;   // no-op: the module exports plain functions
  const original = FakePool.prototype.connect;
  FakePool.prototype.connect = function () { return Promise.resolve(client); };
  try {
    await db.tx(async t => { await t.raw('select 1'); });
  } finally {
    FakePool.prototype.connect = original;
  }
  assert.equal(released, 1, 'the connection is released even on the way out');
  assert.equal(queries[0].text, 'begin');
  assert.equal(queries[queries.length - 1].text, 'commit');
});

/* ---------- N1: the data layer logs like everything else ---------- */
test('N1: a refused statement is one structured line, not a raw console print', async () => {
  const db = fresh();
  const lines = [];
  const realErr = console.error;
  console.error = (...a) => lines.push(a.join(' '));
  const original = FakePool.prototype.query;
  FakePool.prototype.query = () => Promise.reject(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }));
  let err = null;
  try {
    await db.rest('GET', 'profiles', { query: 'select=pi_uid' });
  } catch (e) { err = e; } finally {
    FakePool.prototype.query = original;
    console.error = realErr;
  }
  assert.ok(err && err.status === 502, 'the caller still gets the same 502');
  assert.equal(lines.some(l => l.startsWith('[db]')), false, 'no raw line: ' + lines.join(' | '));
  const ev = lines.map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean).filter(l => l.event === 'db_error');
  assert.equal(ev.length, 1, 'one line for the failure');
  assert.equal(ev[0].code, '57014');
  assert.equal(ev[0].table, 'profiles');
});
