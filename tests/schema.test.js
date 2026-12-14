// db/schema.sql has to describe the database the code expects.
//
// listings.lat and listings.lng were applied to the live databases by hand and were missing from this file, so a
// database built from it would have no point on a listing and saving a map pin would answer 502. These checks read
// the file as text: the DDL is shipped for the owner to run, never executed here (nothing in this project touches
// the real database from a test).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const sql = fs.readFileSync(path.join(__dirname, '../db/schema.sql'), 'utf8');
const flat = sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ');

test('the point on a listing is in the schema file, idempotently', () => {
  assert.match(flat, /alter table listings add column if not exists lat numeric\(9,6\)/, 'lat is added if absent');
  assert.match(flat, /alter table listings add column if not exists lng numeric\(9,6\)/, 'lng is added if absent');
});

test('each check constraint is added only when an equivalent one is not already there', () => {
  // three guards, one per rule, each asking pg_constraint by definition rather than by name: the running databases
  // already carry these under names chosen when they were applied by hand.
  const guards = flat.match(/if not exists \(\s*select 1 from pg_constraint[\s\S]*?\)\s*then alter table listings add constraint/gi) || [];
  assert.equal(guards.length, 3, 'three guarded constraint additions');
  assert.match(flat, /pg_get_constraintdef\(c\.oid\)/, 'the guard reads the definition, not the name');
  assert.match(flat, /check \(lat is null or lat between -90 and 90\)/, 'latitude range');
  assert.match(flat, /check \(lng is null or lng between -180 and 180\)/, 'longitude range');
  assert.match(flat, /check \(\(lat is null\) = \(lng is null\)\)/, 'both or neither');
});

test('the box query has its partial index, created only when the table has none on lat', () => {
  assert.match(flat, /create index listings_point on listings \(lat, lng\) where lat is not null/, 'partial index on the point');
  assert.match(flat, /if not exists \(\s*select 1 from pg_indexes[\s\S]*?\)\s*then create index listings_point/, 'and only when no index on the table already covers lat');
});

test('the schema file never destroys data', () => {
  // The rule is additive and idempotent. `drop constraint if exists` before re-adding a redefined check is the
  // house style already in this file and touches no data; a dropped table, column or row would, and none of those
  // may ever appear in a file an owner runs against production.
  assert.equal(/drop\s+table/i.test(flat), false, 'no dropped tables');
  assert.equal(/drop\s+column/i.test(flat), false, 'no dropped columns');
  assert.equal(/truncate/i.test(flat), false, 'no truncate');
  assert.equal(/delete\s+from/i.test(flat), false, 'no deletes');
});
