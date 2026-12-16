// The translator that turns the app's PostgREST-shaped queries into SQL. Every shape the routes issue is
// covered here, plus the cases that must throw rather than guess.
const test = require('node:test'), assert = require('node:assert/strict');
const { translate, validate } = require('../api/_pg');

const sql = (m, t, o) => translate(m, t, o).text.replace(/\s+/g, ' ').trim();

// the real select strings from api/listings.js and api/my.js
const FIELDS = 'id,owner_uid,title,city,type,price_pi,beds,baths,area,description,amenities,photos,status,created_at,owner:profiles(username)';

test('GET: select star, filters, order and limit', () => {
  const t = translate('GET', 'payments', { query: 'uid=eq.u1&status=eq.approved&order=created_at.desc&limit=5&select=*' });
  assert.equal(t.text.replace(/\s+/g, ' ').trim(),
    'select t.* from "payments" t where t."uid" = $1 and t."status" = $2 order by t."created_at" desc limit $3');
  assert.deepEqual(t.values, ['u1', 'approved', 5]);
  assert.equal(t.rows, 'always');
});

test('GET: neq and gte filters', () => {
  const t = translate('GET', 'listings', { query: 'owner_uid=eq.u1&status=neq.deleted&created_at=gte.2026-01-01&select=id' });
  assert.match(t.text, /t\."owner_uid" = \$1 and t\."status" <> \$2 and t\."created_at" >= \$3/);
  assert.deepEqual(t.values, ['u1', 'deleted', '2026-01-01']);
});

test('GET: in.(...) becomes a parameterised array, never inlined', () => {
  const t = translate('GET', 'reservations', { query: 'listing_id=in.(a,b,c)&select=id' });
  assert.match(t.text, /t\."listing_id" = any\(\$1\)/);
  assert.deepEqual(t.values, [['a', 'b', 'c']]);
  assert.doesNotMatch(t.text, /a,b,c/);
});

test('GET: the real FIELDS select with the owner embed', () => {
  const t = translate('GET', 'listings', { query: `id=eq.abc&select=${FIELDS}` });
  assert.match(t.text, /t\."id", t\."owner_uid"/);
  assert.match(t.text, /\(select json_build_object\('username', e\."username"\) from "profiles" e where e\."pi_uid" = t\."owner_uid"\) as "owner"/);
  assert.deepEqual(t.values, ['abc']);
});

test('GET: the two reservation embeds, buyer and listing', () => {
  const buyer = translate('GET', 'reservations', { query: 'listing_id=in.(x)&select=id,listing_id,created_at,buyer:profiles(username)' });
  assert.match(buyer.text, /as "buyer"/);
  assert.match(buyer.text, /where e\."pi_uid" = t\."buyer_uid"/);
  const listing = translate('GET', 'reservations', { query: 'buyer_uid=eq.u1&select=id,status,created_at,listing:listings(id,title,city,price_pi,photos)&order=created_at.desc' });
  assert.match(listing.text, /as "listing"/);
  assert.match(listing.text, /json_build_object\('id', e\."id", 'title', e\."title", 'city', e\."city", 'price_pi', e\."price_pi", 'photos', e\."photos"\)/);
  assert.match(listing.text, /order by t\."created_at" desc/);
});

test('POST: plain insert returns nothing unless representation is asked for', () => {
  const plain = translate('POST', 'payments', { body: { pi_payment_id: 'p1', uid: 'u1', amount: 5 } });
  assert.equal(plain.text.replace(/\s+/g, ' ').trim(), 'insert into "payments" ("pi_payment_id", "uid", "amount") values ($1, $2, $3)');
  assert.equal(plain.rows, 'never');
  const rep = translate('POST', 'listings', { body: { title: 'x' }, prefer: 'return=representation' });
  assert.match(rep.text, /returning \*$/);
  assert.equal(rep.rows, 'always');
});

test('POST: a two-column primary key is a valid upsert target (company_members)', () => {
  const t = translate('POST', 'company_members', { body: { company_uid: 'c1', member_uid: 'm1', role: 'member' }, prefer: 'resolution=merge-duplicates' });
  assert.match(t.text, /on conflict \("company_uid", "member_uid"\) do update set "role" = excluded\."role"$/);
});

test('POST: ignore-duplicates catches any unique violation, not just the primary key', () => {
  // the duplicate reservation is a unique (listing_id, buyer_uid) conflict, so a primary-key target would raise
  // 23505 after Pi had already taken the money. PostgREST uses a bare target here, and so do we.
  const t = translate('POST', 'reservations', { body: { listing_id: 'l1', buyer_uid: 'u1', payment_id: 'p1' }, prefer: 'resolution=ignore-duplicates' });
  assert.match(t.text, /on conflict do nothing$/);
  const keyed = translate('POST', 'payments', { body: { pi_payment_id: 'p1', uid: 'u1' }, prefer: 'resolution=ignore-duplicates' });
  assert.match(keyed.text, /on conflict do nothing$/);
  const explicit = translate('POST', 'reports', { query: 'on_conflict=listing_id,reporter_uid', body: { listing_id: 'l1', reporter_uid: 'u1', reason: 'spam' }, prefer: 'resolution=ignore-duplicates,return=representation' });
  assert.match(explicit.text, /on conflict \("listing_id", "reporter_uid"\) do nothing returning \*$/);
});

test('POST: merge-duplicates becomes an upsert on the primary key', () => {
  const t = translate('POST', 'profiles', { body: { pi_uid: 'u1', username: 'sally' }, prefer: 'resolution=merge-duplicates' });
  assert.match(t.text, /on conflict \("pi_uid"\) do update set "username" = excluded\."username"$/);
});

test('PATCH: updates one row set by filter, representation optional', () => {
  const plain = translate('PATCH', 'payments', { query: 'pi_payment_id=eq.p1&status=eq.approved', body: { status: 'cancelled' } });
  assert.equal(plain.text.replace(/\s+/g, ' ').trim(), 'update "payments" t set "status" = $1 where t."pi_payment_id" = $2 and t."status" = $3');
  assert.deepEqual(plain.values, ['cancelled', 'p1', 'approved']);
  assert.equal(plain.rows, 'never');
  const rep = translate('PATCH', 'listings', { query: 'id=eq.l1&owner_uid=eq.u1&status=eq.pending_payment', body: { status: 'active' }, prefer: 'return=representation' });
  assert.match(rep.text, /returning \*$/);
  assert.equal(rep.rows, 'always');
});

test('values are always parameters, never inlined', () => {
  const t = translate('GET', 'listings', { query: `id=eq.${encodeURIComponent("x' or 1=1 --")}` });
  assert.deepEqual(t.values, ["x' or 1=1 --"]);
  assert.doesNotMatch(t.text, /or 1=1/);
  // a statement smuggled in as a value is data, not SQL: it is bound, never executed
  const smuggled = translate('GET', 'listings', { query: 'id=eq.x;drop table listings' });
  assert.deepEqual(smuggled.values, ['x;drop table listings']);
  assert.doesNotMatch(smuggled.text, /drop table/);
});

test('it throws instead of guessing', () => {
  const cases = [
    () => translate('GET', 'listings', { query: 'id=like.x' }),                        // unknown operator
    () => translate('GET', 'listings', { query: 'select=owner:agents(username)' }),     // unknown embed
    () => translate('GET', 'listings', { query: 'select=id', prefer: 'return=headers-only' }), // unknown prefer token
    () => translate('DELETE', 'listings', { query: '' }),                              // no filter: would empty the table
    () => translate('GET', 'listings', { query: 'id;drop=eq.x' }),                     // identifier injection
    () => translate('POST', 'listings', { body: { a: 1 }, prefer: 'resolution=ignore-duplicates,resolution=merge-duplicates' }),
    () => translate('PATCH', 'listings', { body: { status: 'active' } }),               // no filter: would touch every row
    () => translate('GET', 'listings', { body: { a: 1 } }),                             // body on a GET
    () => translate('POST', 'listings', { body: {} }),                                  // empty body
    () => translate('GET', 'listings', { query: 'select=id&order=created_at.sideways' }),
    () => translate('POST', 'profiles', { body: { username: 'x' }, prefer: 'resolution=merge-duplicates' }) // no pk, no target
  ];
  for (const run of cases) assert.throws(run, /query not supported/, String(run));
});

test('a batch POST is one insert of several rows, and return=minimal is a known no-op', () => {
  // api/_events.js sends a batch. It used to fail twice over: the array body was "POST without an object body"
  // and 'return=minimal' was an unknown token, so no funnel event was ever stored. Both are now supported, and
  // this test is the one that keeps them supported - the fake database in tests/events.test.js accepts anything.
  const batch = translate('POST', 'events', { body: [{ name: 'view', uid_hash: 'a' }, { name: 'search', uid_hash: 'b' }], prefer: 'return=minimal' });
  assert.equal(batch.text.replace(/\s+/g, ' ').trim(),
    'insert into "events" ("name", "uid_hash") values ($1, $2), ($3, $4)');
  assert.deepEqual(batch.values, ['view', 'a', 'search', 'b']);
  assert.equal(batch.rows, 'never', 'return=minimal asks for no body');
  // one row is still one row, and rows of different shapes are refused rather than written with nulls
  assert.equal(translate('POST', 'events', { body: { name: 'view' } }).values.length, 1);
  assert.throws(() => translate('POST', 'events', { body: [{ name: 'view' }, { name: 'view', uid_hash: 'b' }] }), /query not supported/);
  assert.throws(() => translate('POST', 'events', { body: [] }), /query not supported/);
});

test('DELETE is supported, and refuses to run without a filter', () => {
  const t = translate('DELETE', 'company_members', { query: 'company_uid=eq.c1&member_uid=eq.m1' });
  assert.equal(t.text.replace(/\s+/g, ' ').trim(), 'delete from "company_members" t where t."company_uid" = $1 and t."member_uid" = $2');
  assert.deepEqual(t.values, ['c1', 'm1'], 'values are parameters, never inlined');
  assert.equal(t.rows, 'never');
  assert.throws(() => translate('DELETE', 'company_members', {}), /query not supported/);
});

test('DELETE can return the removed rows when asked, and refuses a body', () => {
  const t = translate('DELETE', 'company_members', { query: 'company_uid=eq.c1', prefer: 'return=representation' });
  assert.match(t.text, /returning \*$/);
  assert.equal(t.rows, 'always');
  assert.throws(() => translate('DELETE', 'company_members', { query: 'company_uid=eq.c1', body: { a: 1 } }), /query not supported/);
});

test('GET: lt, lte and gt filters, including on a timestamp column', () => {
  // The bug the 16 December review found: 'lt' was not implemented, and three call sites in the app use it -
  // reservation expiry, the reconciler's cutoff, and the console's stuck-payments read. Every one of them threw
  // "query not supported" at runtime, and two swallowed the error, so nobody saw it. These assertions are what
  // would have failed.
  const before = translate('GET', 'reservations', { query: 'status=eq.paid&expires_at=lt.2026-12-16T00:00:00Z&select=id' });
  assert.equal(before.text.replace(/\s+/g, ' ').trim(),
    'select t."id" from "reservations" t where t."status" = $1 and t."expires_at" < $2');
  assert.deepEqual(before.values, ['paid', '2026-12-16T00:00:00Z'], 'the timestamp is a parameter, never inlined');

  const at = translate('GET', 'payments', { query: 'created_at=lte.2026-12-16&select=id' });
  assert.match(at.text, /t\."created_at" <= \$1/);

  const after = translate('GET', 'payments', { query: 'created_at=gt.2026-12-16&select=id' });
  assert.match(after.text, /t\."created_at" > \$1/);

  // and the operator is not silently accepted on a shape it cannot build
  assert.throws(() => translate('GET', 'payments', { query: 'created_at=lt&select=id' }), /query not supported/);
});

test('validate() answers the same question as translate() without building a query', () => {
  assert.equal(validate('GET', 'payments', { query: 'created_at=lt.2026-12-16&select=id' }), true);
  assert.throws(() => validate('GET', 'payments', { query: 'created_at=between.1.2&select=id' }), /query not supported/);
  // the fake database calls this before answering, so a filter the app cannot send fails in the suite too
});

test('the shared fake database rejects a query the real translator rejects, with the translator\'s own answer', async () => {
  // The single line that makes the fake faithful is the validate() call in tests/helpers/fake-db.js. The 16 December
  // review deleted it and the whole suite still passed 480/480, which means the headline of the P0-1 fix could be
  // removed silently. The fake has its own, different error for a filter it does not model, so the message here says
  // which check answered: the translator's.
  const { makeDb } = require('./helpers/fake-db.js');
  const db = makeDb();
  await assert.rejects(
    () => db.rest('GET', 'listings', { query: 'status=like.active' }),
    /query not supported: operator "like"/,
    'the fake must reject what the translator rejects, and say so in the translator\'s words'
  );
  // and it still answers a query the app really sends, so this is a gate and not a wall
  assert.deepEqual(await db.rest('GET', 'listings', { query: 'status=eq.active' }), []);
});
