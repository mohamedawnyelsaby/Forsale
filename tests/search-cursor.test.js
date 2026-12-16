// Keyset pagination must not lose rows that share a timestamp.
//
// created_at is timestamptz to the microsecond but node-postgres hands it back as a Date, which stops at the
// millisecond, so a cursor built from the row's own Date is EARLIER than the row it names. The next page's
// (created_at, id) < (cursor) is then false for every row sharing that microsecond - which is any multi-row insert,
// because now() is the transaction time. The cursor is taken from a full-precision string instead.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const dbPath = require.resolve('../api/_db.js');
const seen = [];
const rows = [
  { id: '11111111-1111-4111-8111-111111111111', created_at: new Date('2026-01-01T00:00:00.123Z'), created_cursor: '2026-01-01T00:00:00.123456Z', price_pi: 10, status: 'active' },
  { id: '22222222-2222-4222-8222-222222222222', created_at: new Date('2026-01-01T00:00:00.123Z'), created_cursor: '2026-01-01T00:00:00.123456Z', price_pi: 20, status: 'active' },
  { id: '33333333-3333-4333-8333-333333333333', created_at: new Date('2026-01-01T00:00:00.123Z'), created_cursor: '2026-01-01T00:00:00.123456Z', price_pi: 30, status: 'active' }
];
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { raw: async (sql, values) => { seen.push({ sql, values }); return rows; } } };
process.env.SESSION_SECRET = 'test-secret-for-search-cursor';
const { search } = require('../api/_search.js');

test('the page cursor carries the microsecond instant, not the millisecond Date', async () => {
  const out = await search({ limit: '2', sort: 'newest' });
  assert.match(seen[0].sql, /to_char\(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS\.US"Z"'\) as created_cursor/, 'the query asks for the full-precision instant');
  assert.equal(out.listings.length, 2, 'the extra row is the has-more signal, not part of the page');
  assert.ok(out.listings.every(l => !('created_cursor' in l)), 'the helper column never reaches a visitor');
  assert.ok(out.next, 'there is a next page');
  const cursor = JSON.parse(Buffer.from(out.next, 'base64').toString('utf8'));
  assert.equal(cursor.k, '2026-01-01T00:00:00.123456Z', 'the cursor is the microsecond instant of the last row served');
  assert.equal(cursor.i, rows[1].id);
});
