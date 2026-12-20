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

/* ---------- this run: payer address, refund proof, suspension ---------- */

test('the payer address and the refund proof are in the schema file, with their shapes', () => {
  assert.match(flat, /alter table payments add column if not exists payer_address text/, 'payer_address is added if absent');
  assert.match(flat, /check \(payer_address is null or payer_address ~ '\^G\[A-Z2-7\]\{55\}\$'\)/, 'only a 56-character Stellar-style address, or null');
  assert.match(flat, /alter table payments add column if not exists refund_txid text/, 'refund_txid is added if absent');
  assert.match(flat, /check \(refund_txid is null or refund_txid ~ '\^\[0-9a-f\]\{64\}\$'\)/, 'only a 64-character lowercase hex id, or null');
});

test('a suspension is one decision in three parts, and the database refuses half of it', () => {
  for (const col of ['suspended_at timestamptz', 'suspended_by text', 'suspended_note text']) {
    assert.match(flat, new RegExp('alter table profiles add column if not exists ' + col), col + ' is added if absent');
  }
  assert.match(flat, /check \(suspended_note is null or char_length\(suspended_note\) <= 500\)/, 'the note is bounded');
  assert.match(flat, /profiles_suspended_all_or_nothing check/, 'the three are guarded together');
  assert.match(flat, /\(suspended_at is null and suspended_by is null and suspended_note is null\)\s*or \(suspended_at is not null and suspended_by is not null and suspended_note is not null\)/,
    'all three set, or all three null');
  assert.match(flat, /create index if not exists profiles_suspended on profiles \(suspended_at\) where suspended_at is not null/,
    'the partial index the suspension check reads');
});

test('every new constraint is dropped by name first, so running the file twice is a no-op', () => {
  for (const name of ['payments_payer_address_shape', 'payments_refund_txid_shape', 'profiles_suspended_note_check', 'profiles_suspended_all_or_nothing']) {
    assert.match(flat, new RegExp('drop constraint if exists ' + name), name + ' is not dropped before it is added');
  }
});

/* ---------- N4: the index has to serve the order the console reads ---------- */
test('N4: the unresolved-incident index is keyed on the order the console asks for', () => {
  assert.match(flat, /create index if not exists incidents_unresolved on incidents \(last_raised_at desc\) where state <> 'resolved'/,
    'the open list is state <> resolved, ordered by last_raised_at desc');
  assert.equal(/incidents_unresolved on incidents \(state\)/.test(flat), false, 'an index on (state) alone cannot answer that order by');
  assert.match(flat, /drop index if exists incidents_unresolved/, 'the old definition is dropped first, so the file stays re-runnable');
});

/* ---------- T5: the city filter's index, and what the README says about it ---------- */
// The extension and its two trigram indexes were dropped from this file by accident in bd39eb6. `city ilike '%...%'`
// is the filter the search page sends, and a leading wildcard cannot use a btree, so without them the city filter
// reads the whole table. Read as text, the way the rest of this file checks DDL: the real plan is measured against
// PostgreSQL in tests/integration/schema.test.js.
test('T5: pg_trgm and its two trigram indexes are in the schema file, idempotently', () => {
  assert.match(flat, /create extension if not exists pg_trgm/, 'the extension is created if it is missing');
  assert.match(flat, /create index if not exists listings_city_trgm on listings using gin \(city gin_trgm_ops\)/, 'the city index is created if it is missing');
  assert.match(flat, /create index if not exists listings_title_trgm on listings using gin \(title gin_trgm_ops\)/, 'the title index is created if it is missing');
  const ext = flat.indexOf('create extension if not exists pg_trgm');
  assert.ok(ext >= 0 && ext < flat.indexOf('listings_city_trgm'), 'the extension is created before the indexes that need its operator class');
  assert.equal(/drop index[^;]*trgm/i.test(flat), false, 'and the file never drops them again');
});

test('T5: the README tells a local-database reader exactly what this file creates and a no-contrib server lacks', () => {
  const readme = fs.readFileSync(path.join(__dirname, '../README.md'), 'utf8');
  const note = /For a local database,[\s\S]*?\n\n/.exec(readme);
  assert.ok(note, 'the local-database note is in the README');
  const created = [...sql.matchAll(/create extension if not exists ([a-z0-9_]+)/gi)].map(m => m[1].toLowerCase());
  assert.ok(created.includes('pg_trgm'), 'the file creates the trigram extension this note is about');
  for (const ext of created) assert.match(note[0], new RegExp(ext), 'the note names ' + ext + ', which the file creates');
  // and it does not send anyone to remove a line the file no longer has
  assert.doesNotMatch(note[0], /pgcrypto/, 'pgcrypto is not in this file, so the note must not ask for its line to be removed');
  assert.match(note[0], /gin_trgm_ops/, 'the two indexes that depend on the extension are named too');
});
