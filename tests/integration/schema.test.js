// db/schema.sql against a real PostgreSQL 16: it must apply, and applying it a second time must change nothing.
//
// This is the test that would have caught a migration that was believed applied because a web editor split it on a
// semicolon. It compares the whole catalog - every table, column, constraint and index - before and after the second
// run, so "idempotent" is measured, not asserted.
const test = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

test('db/schema.sql applies to an empty database and a second run changes nothing', { skip: h.SKIP }, async () => {
  const c = await h.client();
  try {
    // Start from nothing, so the first apply is the same work a fresh database does. The extensions go first: a
    // schema drop removes their objects but can leave the pg_extension row, and `create extension if not exists` then
    // fails on the leftover name (23505, seen on the first CI run).
    await c.query('drop extension if exists pg_trgm cascade; drop extension if exists pgcrypto cascade;');
    await c.query('drop schema public cascade; create schema public;');
    await h.applySchema(c);
    const first = await h.catalog(c);

    await h.applySchema(c);
    const second = await h.catalog(c);

    assert.deepEqual(second, first, 'the second run changed the schema');
    assert.ok(first.tables.length > 5, 'the schema created its tables');
  } finally { await c.end(); }
});

test('the objects the money paths depend on exist, with the shapes they depend on', { skip: h.SKIP }, async () => {
  const c = await h.client();
  try {
    await h.applySchema(c);
    const one = async (text, values = []) => (await c.query(text, values)).rows;

    // one live reservation per listing is enforced by a partial unique index, not by hope
    const idx = await one(`select indexdef from pg_indexes where schemaname = current_schema()
                            and indexname = 'reservations_one_live_per_listing'`);
    assert.equal(idx.length, 1, 'the partial unique index is missing');
    assert.match(idx[0].indexdef, /unique/i);
    assert.match(idx[0].indexdef, /status = 'paid'::text|status = ANY/);

    // P0-5: the table-level unique on (listing_id, buyer_uid) is gone, and the partial index is what guards a listing.
    const tableUniques = await one(`select conname, pg_get_constraintdef(oid) as def from pg_constraint
                                     where conrelid = 'reservations'::regclass and contype = 'u'`);
    assert.deepEqual(tableUniques, [], 'a table-level unique still forbids re-reservation');

    // the heartbeat table (P0-3) and its one-row-per-job key
    const beats = await one(`select column_name from information_schema.columns
                              where table_schema = current_schema() and table_name = 'job_runs' order by 1`);
    assert.deepEqual(beats.map(r => r.column_name),
      ['job', 'last_count', 'last_error', 'last_error_at', 'last_ok_at']);

    // the status vocabularies the code writes: a payment can never be given a status the check rejects
    await assert.rejects(
      c.query(`insert into payments (pi_payment_id, uid, kind, amount, status) values ('p-bad', 'u', 'reservation', 1, 'paid')`),
      /violates check constraint/,
      'payments.status accepts a value the code never writes'
    );
  } finally { await c.end(); }
});
