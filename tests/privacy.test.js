// Account deletion and export (SPEC B T9): the matrix, the rules, and the residue check.
const test = require('node:test');
const assert = require('node:assert');

process.env.SESSION_SECRET = 'test-secret-for-privacy';
const { issue } = require('../api/_session.js');

const ME = 'u-me', OTHER = 'u-other';
const LID = '11111111-1111-4111-8111-111111111111';
const RID = '22222222-2222-4222-8222-222222222222';
const STORAGE = 'https://cdn.test/forsale/';

function fake(seed = {}) {
  const tables = {
    profiles: [
      { pi_uid: ME, username: 'mohamed', company_name: 'Aw Realty', deleted_at: null },
      { pi_uid: OTHER, username: 'someone', company_name: null, deleted_at: null }
    ],
    listings: [{ id: LID, owner_uid: ME, title: 'Riverbank Duplex', city: 'Cairo', status: 'active', photos: [STORAGE + ME + '/1.jpg', STORAGE + ME + '/2.jpg'] }],
    reservations: [],
    payments: [{ pi_payment_id: 'pay-1', uid: ME, kind: 'listing_fee', amount: 1, status: 'completed' }],
    messages: [{ id: 'm1', reservation_id: RID, sender_uid: ME, body: 'is it still available?' }],
    company_members: [{ company_uid: 'u-co', member_uid: ME }],
    photo_hashes: [{ hash: 'a'.repeat(64), owner_uid: ME, path: ME + '/1.jpg' }],
    admin_audit: [{ admin_uid: 'u-admin', action: 'company-verify', target: 'u-co', note: 'documents reviewed' }],
    ...seed
  };
  const calls = [];
  const removed = [];
  const match = (row, filters) => filters.every(([c, op, v]) => {
    const x = row[c];
    if (op === 'eq') return String(x) === String(v);
    if (op === 'neq') return String(x) !== String(v);
    if (op === 'in') return v.includes(String(x));
    if (op === 'is') return v === 'null' ? x == null : String(x) === v;
    return true;
  });
  const rest = async (method, table, { query = '', body, prefer } = {}) => {
    calls.push({ method, table, query, body });
    const rows = tables[table] || (tables[table] = []);
    const qs = new URLSearchParams(query || '');
    const filters = [];
    for (const [k, v] of qs) {
      if (['select', 'order', 'limit', 'on_conflict'].includes(k)) continue;
      const neg = v.startsWith('not.'), i = v.indexOf('.', neg ? 4 : 0);
      const op = (neg ? 'not.' : '') + v.slice(neg ? 4 : 0, i), val = v.slice(i + 1);
      if (op === 'in') { const m = /^\((.*)\)$/.exec(val); filters.push([k, 'in', m[1] ? m[1].split(',') : []]); }
      else filters.push([k, op, decodeURIComponent(val)]);
    }
    if (method === 'GET') {
      const lim = qs.get('limit');
      const out = rows.filter(r => match(r, filters));
      return lim ? out.slice(0, Number(lim)) : out;
    }
    if (method === 'POST') { rows.push({ ...body }); return [body]; }
    if (method === 'PATCH') {
      const out = rows.filter(r => match(r, filters));
      out.forEach(r => Object.assign(r, body));
      return String(prefer || '').includes('return=representation') ? out : undefined;
    }
    if (method === 'DELETE') { tables[table] = rows.filter(r => !match(r, filters)); return undefined; }
    throw new Error('unsupported ' + method);
  };
  return {
    configured: () => true, rest, raw: async () => [], async tx(f) { return f(this); }, tables, calls, removed,
    publicUrl: p => STORAGE + String(p || ''),
    remove: async path => { removed.push(path); }
  };
}

function load(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  for (const m of ['../api/my.js', '../api/_my_privacy.js', '../api/_my_account.js', '../api/_auth.js']) delete require.cache[require.resolve(m)];
  return require('../api/my.js');
}
const res = () => ({ c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; return this; }, setHeader() {} });
const call = async (handler, { method = 'POST', uid = ME, query = {}, body } = {}) => {
  const r = res();
  await handler({ method, url: '/api/my', query, body, headers: { authorization: 'Bearer ' + issue({ uid, username: 'x' }) } }, r);
  return r;
};

test('a deletion needs the username typed, and only ever acts on the session that asked', async () => {
  const db = fake(); const api = load(db);
  const noConfirm = await call(api, { body: { action: 'delete-account' } });
  assert.equal(noConfirm.c, 400);
  assert.equal(db.tables.profiles.find(p => p.pi_uid === ME).deleted_at, null, 'nothing happened');

  // someone else's username, and a uid in the body, change nothing: the uid comes from the session
  const wrong = await call(api, { body: { action: 'delete-account', confirm: 'someone', uid: OTHER } });
  assert.equal(wrong.c, 400);
  assert.equal(db.tables.profiles.find(p => p.pi_uid === OTHER).deleted_at, null, 'the other account is untouched');
  assert.equal(db.tables.profiles.find(p => p.pi_uid === ME).deleted_at, null);
});

test('the deletion matrix: what goes, what stays', async () => {
  const db = fake(); const api = load(db);
  const r = await call(api, { body: { action: 'delete-account', confirm: 'mohamed' } });
  assert.equal(r.c, 200, JSON.stringify(r.body));

  const me = db.tables.profiles.find(p => p.pi_uid === ME);
  assert.equal(me.username, null, 'the name is gone');
  assert.equal(me.company_name, null, 'the company name is gone');
  assert.ok(me.deleted_at, 'and the account is marked');

  assert.equal(db.tables.listings[0].status, 'deleted', 'listings leave the site');
  assert.deepEqual(db.tables.listings[0].photos, [], 'and their photo keys are cleared');
  assert.deepEqual(db.removed.sort(), [ME + '/1-t.jpg', ME + '/1.jpg', ME + '/2-t.jpg', ME + '/2.jpg'], 'both variants of every photo deleted from storage');
  assert.equal(db.tables.messages[0].body, '[deleted]', 'message bodies become a tombstone');
  assert.equal(db.tables.company_members.length, 0, 'team memberships are removed');
  assert.equal(db.tables.photo_hashes.length, 0, 'photo hashes are removed');

  // what money and accountability need
  assert.equal(db.tables.payments.length, 1, 'the ledger row stays');
  assert.equal(db.tables.payments[0].uid, ME, 'with the uid');
  assert.equal(db.tables.admin_audit.length, 1, 'the admin trail stays');
});

test('nothing identifying survives anywhere the account touched', async () => {
  const db = fake(); const api = load(db);
  await call(api, { body: { action: 'delete-account', confirm: 'mohamed' } });
  const residue = JSON.stringify(db.tables);
  for (const needle of ['mohamed', 'Aw Realty', ME + '/1.jpg', ME + '/2.jpg', 'is it still available']) {
    assert.equal(residue.includes(needle), false, 'still present after deletion: ' + needle);
  }
  // and the one thing that must remain is the ledger's uid
  assert.ok(residue.includes(`"uid":"${ME}"`), 'the payment row keeps its uid');
});

test('a deletion is refused while money is in flight, and allowed once it is settled', async () => {
  const live = fake({ reservations: [{ id: RID, listing_id: LID, buyer_uid: ME, status: 'paid', payment_id: 'pay-1' }] });
  let api = load(live);
  let r = await call(api, { body: { action: 'delete-account', confirm: 'mohamed' } });
  assert.equal(r.c, 409, 'a live reservation blocks it');
  assert.equal(live.tables.profiles.find(p => p.pi_uid === ME).deleted_at, null);

  const owed = fake({ payments: [{ pi_payment_id: 'pay-2', uid: ME, kind: 'reservation', amount: 5, status: 'refund_due' }] });
  api = load(owed);
  r = await call(api, { body: { action: 'delete-account', confirm: 'mohamed' } });
  assert.equal(r.c, 409, 'a payment still owed blocks it');

  const settled = fake({ payments: [{ pi_payment_id: 'pay-3', uid: ME, kind: 'reservation', amount: 5, status: 'completed' }] });
  api = load(settled);
  r = await call(api, { body: { action: 'delete-account', confirm: 'mohamed' } });
  assert.equal(r.c, 200, 'and a settled ledger does not');
});

test('a deleted account cannot sign in again, on any route that needs a user', async () => {
  const db = fake(); const api = load(db);
  await call(api, { body: { action: 'delete-account', confirm: 'mohamed' } });
  const again = await call(api, { method: 'GET', query: { what: 'me' } });
  assert.equal(again.c, 401);
  assert.match(again.body.error, /deleted/);
});

test('deleting twice is not an error, and does not undo anything', async () => {
  const db = fake(); const api = load(db);
  await call(api, { body: { action: 'delete-account', confirm: 'mohamed' } });
  const second = await call(api, { body: { action: 'delete-account', confirm: 'mohamed' } });
  assert.ok(second.c === 401 || (second.c === 200 && second.body.already), 'either the session is gone or it says so plainly');
});

test('the export holds the caller\'s own data and nothing about anyone else', async () => {
  const db = fake({
    reservations: [{ id: RID, listing_id: LID, buyer_uid: ME, status: 'paid', payment_id: 'pay-1' }],
    messages: [
      { id: 'm1', reservation_id: RID, sender_uid: ME, body: 'mine' },
      { id: 'm2', reservation_id: RID, sender_uid: OTHER, body: 'theirs' }
    ]
  });
  const api = load(db);
  const r = await call(api, { method: 'GET', query: { what: 'export' } });
  assert.equal(r.c, 200);
  assert.equal(r.body.account.pi_uid, ME);
  assert.equal(r.body.listings.length, 1);
  assert.equal(r.body.reservations.length, 1);
  assert.equal(r.body.payments.length, 1);
  assert.equal(r.body.messages.length, 1, 'only the messages this account sent');
  assert.equal(r.body.messages[0].body, 'mine');
  assert.ok(!JSON.stringify(r.body).includes('theirs'), 'and nothing the other side wrote');
  assert.match(r.body.note, /financial record/);
});

test('the buyer keeps a coherent record when the seller deletes', async () => {
  const db = fake({ reservations: [{ id: RID, listing_id: LID, buyer_uid: OTHER, status: 'confirmed', payment_id: 'pay-9', created_at: new Date().toISOString() }] });
  const api = load(db);
  await call(api, { body: { action: 'delete-account', confirm: 'mohamed' } });
  const view = await call(api, { method: 'GET', uid: OTHER, query: { what: 'reservations' } });
  assert.equal(view.c, 200);
  const row = view.body.reservations[0];
  assert.equal(row.listing_removed, true, 'the buyer is told the home was withdrawn');
  assert.equal(row.listing, null, 'instead of a card with no title');
  assert.equal(row.status, 'confirmed', 'and their own reservation record is untouched');
});

test('a blocker read that fails refuses the deletion instead of deleting on an answer we never got', async () => {
  // The bug this exists for: blockers() logged a failed read and returned [], so all three gates read as "nothing
  // holds this account" and the profile was tombstoned while a paid reservation was still live. A failed read must
  // refuse - the reversible direction - and leave the account exactly as it was.
  const db = fake({ reservations: [{ id: RID, listing_id: LID, buyer_uid: ME, payment_id: 'pay-1', status: 'paid' }] });
  const down = { ...db, rest: async (method, table, opts) => {
    if (method === 'GET' && (table === 'reservations' || table === 'payments')) throw new Error('the database is not answering');
    return db.rest(method, table, opts);
  } };
  const api = load(down);
  const r = await call(api, { body: { action: 'delete-account', confirm: 'mohamed' } });

  assert.equal(r.c, 503, 'a deletion that cannot be checked is refused: ' + JSON.stringify(r.body));
  const me = db.tables.profiles.find(p => p.pi_uid === ME);
  assert.equal(me.deleted_at, null, 'the profile is untouched');
  assert.equal(me.username, 'mohamed', 'and its name is still there');
  assert.equal(db.tables.reservations[0].status, 'paid', 'the live reservation is still live');
});

test('an export that could not read a section says so instead of reading as complete', async () => {
  // A partial export presented as complete is worse than an error: the person relies on it to know what the service
  // holds about them, and half of it silently missing is a false answer.
  const db = fake();
  const down = { ...db, rest: async (method, table, opts) => {
    if (method === 'GET' && table === 'messages') throw new Error('the database is not answering');
    return db.rest(method, table, opts);
  } };
  const api = load(down);
  const r = await call(api, { method: 'GET', query: { what: 'export' } });

  assert.equal(r.c, 200);
  assert.equal(r.body.complete, false, 'the export does not claim to be complete');
  assert.deepEqual(r.body.missing, ['messages'], 'and it names the section that is missing');
  assert.match(r.body.note, /incomplete/i);
  assert.ok(Array.isArray(r.body.listings), 'the sections that could be read are still there');

  const whole = await call(load(fake()), { method: 'GET', query: { what: 'export' } });
  assert.equal(whole.body.complete, true, 'a full export says so');
  assert.deepEqual(whole.body.missing, []);
});
