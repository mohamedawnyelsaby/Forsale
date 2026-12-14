// Proves the data layer against a real database, through the same api/_db.js the routes use.
//
//   DATABASE_URL='postgres://...' node scripts/db-check.js
//
// It writes a few rows with a "probe-" prefix, exercises every query shape the app issues, then removes them
// again. It prints one line per shape and never prints the connection string or any value from it.
const db = require('../api/_db');

const LISTING = '11111111-1111-4111-8111-111111111111';
const BUYER = 'probe-buyer', SELLER = 'probe-seller', PAY = 'probe-payment-1';
const rows = [];
const ok = (name, detail = '') => rows.push([true, name, detail]);
const bad = (name, detail) => rows.push([false, name, detail]);

async function check(name, fn) {
  try { const detail = await fn(); ok(name, detail == null ? '' : String(detail)); }
  catch (e) { bad(name, `${e.status || ''} ${e.message}`.trim()); }
}

async function cleanup() {
  await db.rest('PATCH', 'listings', { query: `id=eq.${LISTING}`, body: { status: 'deleted' } }).catch(() => {});
  for (const sql of [
    `delete from reservations where buyer_uid='${BUYER}'`,
    `delete from payments where pi_payment_id='${PAY}'`,
    `delete from listings where id='${LISTING}'`,
    `delete from profiles where pi_uid in ('${BUYER}','${SELLER}','probe-dup')`
  ]) { try { await db.raw(sql); } catch (e) { /* best effort */ } }
}

(async () => {
  if (!db.configured()) {
    console.error('DATABASE_URL is not set. Nothing to check.');
    process.exit(2);
  }
  await check('the database itself allows one live reservation per listing', async () => {
    // The index, not the application, is what makes "one live reservation" true under a race. It has to cover
    // 'confirmed' as well as 'paid': a confirmed reservation still holds the home, and an index that stopped at
    // 'paid' would let a second payment start the moment the seller confirmed.
    const rows = await db.raw("select indexdef from pg_indexes where indexname = 'reservations_one_live_per_listing'");
    const def = rows.length ? String(rows[0].indexdef) : '';
    if (!def) throw new Error('the partial unique index is missing');
    if (!/'paid'/.test(def) || !/'confirmed'/.test(def)) throw new Error('the index does not cover every live state: ' + def);
    if (!/UNIQUE/i.test(def)) throw new Error('the index is not unique');
    return "unique, and covers 'paid' and 'confirmed'";
  });

  await check('a listing can carry a point, and the database enforces what a point is', async () => {
    // db/schema.sql now ships this DDL, but these three checks and the index were applied by hand first. What
    // matters is that they are all present under whatever name, not that the names match the file.
    const cols = await db.raw(`select column_name, data_type, numeric_precision, numeric_scale from information_schema.columns
                                where table_name = 'listings' and column_name in ('lat','lng') order by column_name`);
    if (cols.length !== 2) throw new Error('expected two columns, found ' + cols.map(c => c.column_name).join(','));
    for (const c of cols) {
      if (c.data_type !== 'numeric' || Number(c.numeric_precision) !== 9 || Number(c.numeric_scale) !== 6) {
        throw new Error(`${c.column_name} is ${c.data_type}(${c.numeric_precision},${c.numeric_scale}), expected numeric(9,6)`);
      }
    }
    const cons = await db.raw(`select conname, pg_get_constraintdef(oid) def from pg_constraint
                                where conrelid = 'listings'::regclass and contype = 'c'`);
    const has = re => cons.filter(c => re.test(c.def));
    const latOnly = has(/\mlat\M/) .filter(c => !/\mlng\M/.test(c.def));
    const lngOnly = has(/\mlng\M/).filter(c => !/\mlat\M/.test(c.def));
    const both = has(/\mlat\M/).filter(c => /\mlng\M/.test(c.def));
    if (!latOnly.length) throw new Error('no check constraint on lat alone');
    if (!lngOnly.length) throw new Error('no check constraint on lng alone');
    if (!both.length) throw new Error('no check constraint tying lat and lng together');
    const idx = await db.raw(`select indexdef from pg_indexes where schemaname = current_schema() and tablename = 'listings'`);
    const geo = idx.filter(i => /\(lat/.test(i.indexdef) && /lng/.test(i.indexdef) && /WHERE/i.test(i.indexdef));
    if (!geo.length) throw new Error('the partial lat/lng index is missing');
    // What the database refuses (a point outside the world, half a point) is exercised in tests/geo.test.js
    // against the route, because proving it here would mean writing a row this script must not leave behind.
    return `numeric(9,6) both, ${latOnly.length + lngOnly.length + both.length} checks, ${geo.length} partial index`;
  });

  await check('the shared rate limiter counts across instances', async () => {
    const { limit } = require('../api/_limit');
    const key = 'probe-limit-' + Date.now();
    const seen = [];
    for (let i = 0; i < 3; i++) seen.push(await limit(key, 2, 3600));
    // a second key must not be affected by the first
    const other = await limit(key + '-b', 2, 3600);
    await db.raw('delete from rate_hits where key like $1', ['probe-limit-%']);
    if (JSON.stringify(seen) !== JSON.stringify([true, true, false])) throw new Error(`expected true,true,false, got ${JSON.stringify(seen)}`);
    if (!other) throw new Error('a second key was refused by the first key\'s count');
    return 'two allowed, the third refused, counters are per key';
  });

  await cleanup();

  await check('ping (connection + schema)', async () => (await db.ping()) && 'listings table reachable');

  await check('POST profiles (merge-duplicates upsert)', async () => {
    await db.rest('POST', 'profiles', { body: { pi_uid: SELLER, username: 'probe_seller' }, prefer: 'resolution=merge-duplicates' });
    await db.rest('POST', 'profiles', { body: { pi_uid: SELLER, username: 'probe_seller2' }, prefer: 'resolution=merge-duplicates' });
    const r = await db.rest('GET', 'profiles', { query: `pi_uid=eq.${SELLER}&select=username` });
    if (r.length !== 1 || r[0].username !== 'probe_seller2') throw new Error('upsert did not update in place');
    return 'one row, updated in place';
  });

  await check('POST listing (return=representation)', async () => {
    const r = await db.rest('POST', 'listings', {
      body: { id: LISTING, owner_uid: SELLER, title: 'Probe Flat', city: 'Cairo, Egypt', type: 'apt', price_pi: 120, beds: 2, baths: 1, area: 90, status: 'pending_payment' },
      prefer: 'return=representation'
    });
    if (!r || !r.length || r[0].id !== LISTING) throw new Error('no row returned');
    return 'row returned with its id';
  });

  await check('GET embed owner:profiles(username)', async () => {
    const r = await db.rest('GET', 'listings', { query: `id=eq.${LISTING}&select=id,title,owner:profiles(username)` });
    if (!r[0] || !r[0].owner || r[0].owner.username !== 'probe_seller2') throw new Error('embed missing or wrong');
    return `owner=${r[0].owner.username}`;
  });

  await check('PATCH listing (filter + return=representation)', async () => {
    const r = await db.rest('PATCH', 'listings', {
      query: `id=eq.${LISTING}&owner_uid=eq.${SELLER}&status=eq.pending_payment`,
      body: { status: 'active' }, prefer: 'return=representation'
    });
    if (!r || r.length !== 1 || r[0].status !== 'active') throw new Error('update did not land');
    return 'one row, status active';
  });

  await check('PATCH with a filter that matches nothing returns no rows', async () => {
    const r = await db.rest('PATCH', 'listings', { query: `id=eq.${LISTING}&status=eq.pending_payment`, body: { status: 'active' }, prefer: 'return=representation' });
    if (r.length !== 0) throw new Error('expected no rows');
    return 'zero rows, as the payment fix relies on';
  });

  await check('GET in.(...) list', async () => {
    const r = await db.rest('GET', 'listings', { query: `status=in.(active,hidden)&select=id` });
    if (!r.length) throw new Error('in-list returned nothing');
    return `${r.length} row(s)`;
  });

  await check('GET order + limit', async () => {
    const r = await db.rest('GET', 'listings', { query: 'status=eq.active&select=id&order=created_at.desc&limit=1' });
    if (r.length !== 1) throw new Error('limit not applied');
    return 'one row';
  });

  await check('GET gte filter', async () => {
    const r = await db.rest('GET', 'listings', { query: `owner_uid=eq.${SELLER}&created_at=gte.2000-01-01&select=id` });
    if (!r.length) throw new Error('gte returned nothing');
    return `${r.length} row(s)`;
  });

  await check('POST buyer profile (what applyEffects does before a reservation)', async () => {
    // the real payment path inserts the buyer's profile before the reservation, because reservations.buyer_uid
    // is a foreign key into profiles. The check has to follow the same order or it tests a sequence we never run.
    await db.rest('POST', 'profiles', { body: { pi_uid: BUYER, username: 'probe_buyer' }, prefer: 'resolution=ignore-duplicates' });
    const r = await db.rest('GET', 'profiles', { query: `pi_uid=eq.${BUYER}&select=pi_uid` });
    if (r.length !== 1) throw new Error('buyer profile missing');
    return 'one row';
  });

  await check('POST payment (ignore-duplicates)', async () => {
    await db.rest('POST', 'payments', { body: { pi_payment_id: PAY, uid: BUYER, kind: 'reservation', listing_ref: LISTING, amount: 5, status: 'approved' }, prefer: 'resolution=ignore-duplicates' });
    await db.rest('POST', 'payments', { body: { pi_payment_id: PAY, uid: BUYER, kind: 'reservation', listing_ref: LISTING, amount: 5, status: 'approved' }, prefer: 'resolution=ignore-duplicates' });
    const r = await db.rest('GET', 'payments', { query: `pi_payment_id=eq.${PAY}&select=pi_payment_id` });
    if (r.length !== 1) throw new Error('duplicate insert was not ignored');
    return 'second insert ignored';
  });

  await check('POST reservation twice: the race is a no-op, not an error', async () => {
    const one = await db.rest('POST', 'reservations', { body: { listing_id: LISTING, buyer_uid: BUYER, payment_id: PAY }, prefer: 'resolution=ignore-duplicates,return=representation' });
    const two = await db.rest('POST', 'reservations', { body: { listing_id: LISTING, buyer_uid: BUYER, payment_id: PAY }, prefer: 'resolution=ignore-duplicates,return=representation' });
    if (one.length !== 1 || two.length !== 0) throw new Error(`expected 1 then 0 rows, got ${one.length} then ${two.length}`);
    return 'first inserted, second returned no rows';
  });

  await check('GET embed buyer + listing on reservations', async () => {
    const r = await db.rest('GET', 'reservations', { query: `buyer_uid=eq.${BUYER}&select=id,status,listing:listings(id,title,city,price_pi,photos)` });
    if (!r[0] || !r[0].listing || r[0].listing.title !== 'Probe Flat') throw new Error('listing embed missing');
    return `listing=${r[0].listing.title}`;
  });

  await check('GET select=* on payments', async () => {
    const r = await db.rest('GET', 'payments', { query: `uid=eq.${BUYER}&status=eq.approved&order=created_at.desc&limit=5&select=*` });
    if (!r.length) throw new Error('no rows');
    return `${r.length} row(s)`;
  });

  await check('the translator refuses what it cannot express', async () => {
    let threw = false;
    try { await db.rest('GET', 'listings', { query: 'id=like.x' }); } catch (e) { threw = true; }
    if (!threw) throw new Error('unsupported operator did not throw');
    return 'unknown operator rejected';
  });

  await check('company verification columns exist', async () => {
    const r = await db.raw(`select column_name from information_schema.columns where table_name = 'profiles' and column_name like 'company_verified%'`);
    if (r.length !== 4) throw new Error(`expected 4 company_verified columns, found ${r.length}`);
    return 'company_verified, company_verified_at, company_verified_by, company_verified_note';
  });

  await check('a personal account cannot carry the company badge', async () => {
    // a personal profile: account_role left null, which is what every ordinary seller has
    await db.rest('POST', 'profiles', { body: { pi_uid: SELLER, username: 'probe_seller' }, prefer: 'resolution=merge-duplicates' });
    let code = '';
    try {
      await db.rest('PATCH', 'profiles', {
        query: `pi_uid=eq.${SELLER}`,
        body: { company_verified: true, company_verified_at: new Date().toISOString() },
        prefer: 'return=representation'
      });
    } catch (e) { code = e.code || e.message; }
    if (code !== '23514') throw new Error(`constraint did not refuse it (${code || 'it succeeded'})`);
    return 'refused by profiles_company_verified_check (23514)';
  });

  await check('company names are unique, ignoring case and surrounding spaces', async () => {
    await db.rest('POST', 'profiles', {
      body: { pi_uid: BUYER, username: 'probe_buyer', account_role: 'company', company_name: 'Probe Realty' },
      prefer: 'resolution=merge-duplicates'
    });
    let code = '';
    try {
      await db.rest('POST', 'profiles', {
        body: { pi_uid: 'probe-dup', username: 'probe_dup', account_role: 'company', company_name: '  probe REALTY ' },
        prefer: 'resolution=merge-duplicates'
      });
    } catch (e) { code = e.code || ''; }
    if (code !== '23505') throw new Error(`the duplicate was not refused (${code || 'it succeeded'})`);
    return 'a second company with the same name is refused (23505)';
  });

  await check('the audit trail refuses both an edit and a delete', async () => {
    let edit = '', del = '';
    // each probe runs inside a transaction that is rolled back, so no audit row is left behind
    try { await db.raw(`begin; insert into admin_audit (admin_uid, action) values ('probe-admin', 'probe'); update admin_audit set note = 'x' where admin_uid = 'probe-admin'; rollback;`); }
    catch (e) { edit = e.message; }
    try { await db.raw(`begin; insert into admin_audit (admin_uid, action) values ('probe-admin', 'probe'); delete from admin_audit where admin_uid = 'probe-admin'; rollback;`); }
    catch (e) { del = e.message; }
    // a refusal by privilege is also a refusal, but the trigger is the guarantee: require its message
    if (!/append-only/.test(edit)) throw new Error(`an audit row could be edited: ${edit || 'the update succeeded'}`);
    if (!/append-only/.test(del)) throw new Error(`an audit row could be deleted: ${del || 'the delete succeeded'}`);
    return 'update and delete both refused, nothing left behind';
  });

  await check('the payer address and the refund proof are there, and the database refuses anything that is not one', async () => {
    const cols = await db.raw(`select table_name, column_name, data_type from information_schema.columns
                                where (table_name = 'payments' and column_name in ('payer_address','refund_txid'))
                                   or (table_name = 'profiles' and column_name in ('suspended_at','suspended_by','suspended_note'))
                                order by table_name, column_name`);
    if (cols.length !== 5) throw new Error('expected five columns, found ' + cols.map(c => c.table_name + '.' + c.column_name).join(', '));
    const type = Object.fromEntries(cols.map(c => [c.column_name, c.data_type]));
    if (type.payer_address !== 'text' || type.refund_txid !== 'text') throw new Error('payer_address or refund_txid is not text');
    if (type.suspended_at !== 'timestamp with time zone') throw new Error('suspended_at is ' + type.suspended_at);

    const SHAPE = 'probe-payment-shape';
    let bad = '';
    try { await db.raw(`insert into payments (pi_payment_id, uid, kind, amount, status, payer_address) values ($1,$2,'reservation',5,'approved','not-an-address')`, [SHAPE, BUYER]); }
    catch (e) { bad = e.code || 'error'; }
    if (bad !== '23514') throw new Error('a payer address that is not an address was accepted (' + (bad || 'it succeeded') + ')');

    let good = '';
    try {
      await db.raw(`insert into payments (pi_payment_id, uid, kind, amount, status, payer_address) values ($1,$2,'reservation',5,'approved',$3)`,
        [SHAPE, BUYER, 'G' + 'A'.repeat(55)]);
    } catch (e) { good = e.message; }
    if (good) throw new Error('a 56-character Stellar-style address was refused: ' + good);
    await db.raw('delete from payments where pi_payment_id = $1', [SHAPE]);

    let partial = '';
    try { await db.raw(`update profiles set suspended_at = now() where pi_uid = $1`, [SELLER]); }
    catch (e) { partial = e.code || 'error'; }
    if (partial !== '23514') throw new Error('a suspension with no note and no admin was accepted (' + (partial || 'it succeeded') + ')');
    return 'five columns, the address shape is enforced, a half-recorded suspension is refused';
  });

  await check('the suspended index exists, and only over the accounts that are suspended', async () => {
    const rows = await db.raw(`select indexdef from pg_indexes where schemaname = current_schema() and indexname = 'profiles_suspended'`);
    const def = rows.length ? String(rows[0].indexdef) : '';
    if (!def) throw new Error('the partial index on profiles.suspended_at is missing');
    if (!/where \(suspended_at is not null\)/i.test(def)) throw new Error('the index is not partial: ' + def);
    return 'partial index present';
  });

  await cleanup();

  const width = Math.max(...rows.map(r => r[1].length));
  let failed = 0;
  for (const [pass, name, detail] of rows) {
    if (!pass) failed++;
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${name.padEnd(width)}  ${detail}`);
  }
  console.log(`\n${rows.length - failed}/${rows.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('db-check crashed:', e.message); process.exit(1); });
