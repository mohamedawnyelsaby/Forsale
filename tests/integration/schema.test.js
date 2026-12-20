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

/* ---------- T5: the city filter's index, measured against real rows ---------- */
// api/_search.js filters with `city ilike '%...%'`. A leading wildcard cannot use a btree, so the only index that can
// answer it is the GIN trigram one. The extension and both indexes were dropped from db/schema.sql by accident in
// bd39eb6, which left that filter reading every row. This applies the file to a real PostgreSQL 16, fills the table
// with rows, and reads the plan the server actually chose.
test('T5: the city filter reads the trigram index instead of the whole table', { skip: h.SKIP }, async () => {
  const c = await h.client();
  try {
    await h.rebuild(c);
    const idx = (await c.query(`select indexname, indexdef from pg_indexes
                                 where schemaname = current_schema()
                                   and indexname in ('listings_city_trgm', 'listings_title_trgm') order by 1`)).rows;
    assert.deepEqual(idx.map(r => r.indexname), ['listings_city_trgm', 'listings_title_trgm'],
      'both trigram indexes exist after applying the file');
    assert.match(idx[0].indexdef, /using gin \(city gin_trgm_ops\)/i, 'the city index is a GIN trigram index');
    assert.match(idx[1].indexdef, /using gin \(title gin_trgm_ops\)/i, 'the title index is a GIN trigram index');

    // Rows are inserted and rolled back: the plan needs a table with real rows and real statistics, the rest of the
    // suite needs an empty one.
    await c.query('begin');
    try {
      await c.query(`insert into profiles (pi_uid, username) select 'u' || g, 'u' || g from generate_series(1, 50) g`);
      await c.query(`insert into listings (owner_uid, title, city, type, price_pi, status)
                     select 'u' || (1 + g % 50), 'Home number ' || g,
                            (array['Cairo','Alexandria','Giza','Mansurah','Aswan','Luxor','Tanta','Suez','Ismailia','Port Said'])[1 + g % 10]
                              || ' district ' || g,
                            'apt', 100 + g % 900, 'active'
                     from generate_series(1, 20000) g`);
      await c.query('analyze listings');
      const plan = (await c.query(`explain (analyze)
        select id from listings
         where status = any(array['active','reserved']::text[])
           and city ilike '%mansurah district 7%' escape '\\'
         order by created_at desc, id desc limit 20`)).rows.map(r => r['QUERY PLAN']).join('\n');
      assert.match(plan, /listings_city_trgm/, 'the city filter must read the trigram index; the plan was:\n' + plan);
      assert.doesNotMatch(plan, /Seq Scan on listings/, 'and must not read the whole table; the plan was:\n' + plan);
    } finally { await c.query('rollback'); }
  } finally { await c.end(); }
});
