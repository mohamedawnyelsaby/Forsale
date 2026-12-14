// The shared rate limiter: one number for every serverless instance, and a safe fallback when the table is not
// there yet.
const test = require('node:test');
const assert = require('node:assert');

/* a stand-in for api/_db.js that behaves like the upsert in the real query */
function fake({ configured = true, failRaw = false } = {}) {
  const rows = new Map();          // "key|bucket" -> n
  const calls = [];
  return {
    configured: () => configured,
    calls,
    rows,
    raw: async (text, values) => {
      calls.push({ text, values });
      if (failRaw) throw Object.assign(new Error('relation "rate_hits" does not exist'), { code: '42P01' });
      if (/^delete from rate_hits/i.test(text)) return [];
      const k = values[0] + '|' + values[1];
      const n = (rows.get(k) || 0) + 1;
      rows.set(k, n);
      return [{ n }];
    }
  };
}

function fresh(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  const m = require.resolve('../api/_limit.js');
  delete require.cache[m];
  return require('../api/_limit.js');
}

test('the limit is shared: the third call past the maximum is refused', async () => {
  const db = fake();
  const { limit } = fresh(db);
  assert.equal(await limit('photo:u1', 2, 3600), true);
  assert.equal(await limit('photo:u1', 2, 3600), true);
  assert.equal(await limit('photo:u1', 2, 3600), false, 'the counter is one number, not per call');
});

test('different keys do not share a counter', async () => {
  const db = fake();
  const { limit } = fresh(db);
  assert.equal(await limit('ai:1.2.3.4', 1, 3600), true);
  assert.equal(await limit('ai:5.6.7.8', 1, 3600), true);
  assert.equal(await limit('ai:1.2.3.4', 1, 3600), false);
});

test('the key travels as a parameter, never as SQL text', async () => {
  const db = fake();
  const { limit } = fresh(db);
  const nasty = "x'; drop table rate_hits; --";
  await limit(nasty, 5, 3600);
  const insert = db.calls.find(c => /^insert into rate_hits/.test(c.text));
  assert.ok(insert, 'an insert was issued');
  assert.ok(!insert.text.includes('drop table'), 'the key is not interpolated into the statement');
  assert.match(insert.text, /\$1/);
  assert.match(insert.text, /\$2/);
  assert.equal(insert.values[0], nasty, 'the key arrives as a parameter');
});

test('the window rolls over and the count starts again', async () => {
  const db = fake();
  const { limit, bucketOf } = fresh(db);
  assert.equal(await limit('photo:u2', 1, 1), true);
  assert.equal(await limit('photo:u2', 1, 1), false);
  const before = bucketOf(1);
  await new Promise(r => setTimeout(r, 1100));
  assert.notEqual(bucketOf(1), before, 'a new second is a new bucket');
  assert.equal(await limit('photo:u2', 1, 1), true);
});

test('a missing table falls back to the in-memory limit instead of throwing', async () => {
  const db = fake({ failRaw: true });
  const { limit } = fresh(db);
  assert.equal(await limit('photo:u3', 1, 3600), true, 'the first call still works');
  assert.equal(await limit('photo:u3', 1, 3600), false, 'and the fallback still limits');
});

test('with no database configured the in-memory limit still applies', async () => {
  const db = fake({ configured: false });
  const { limit } = fresh(db);
  assert.equal(await limit('photo:u4', 1, 3600), true);
  assert.equal(await limit('photo:u4', 1, 3600), false);
  assert.equal(db.calls.length, 0, 'nothing tried to reach a database that is not configured');
});
