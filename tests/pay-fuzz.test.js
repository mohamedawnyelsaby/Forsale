// Seeded interleavings: every order of complete, reconcile, release, confirm, expire and cancel, and the money must
// still add up afterwards.
//
// Each seed builds a small marketplace - two homes, a listing fee, a reservation - and then plays a random sequence
// of the real operations against it: the real applyEffects, the real reconcileAll, the real reservationAction and the
// real expireReservations, on the same in-memory database. After EVERY step, checkInvariants must report zero
// violations, and no payment may be owed back while a live reservation still backs it. A seed is a fixed number, so a
// failure is reproducible: the message carries it.
//
// 200 seeds run in npm test. npm run test:fuzz runs 3000.
const test = require('node:test'), assert = require('node:assert/strict');
const { makeDb } = require('./helpers/fake-db');

process.env.SESSION_SECRET = 'test-secret-for-pay-fuzz';

const SEEDS = Number(process.env.FUZZ_SEEDS) > 0 ? Number(process.env.FUZZ_SEEDS) : 200;
const SELLER = 'u-seller', BUYER = 'u-buyer', OTHER = 'u-other';
const L1 = '11111111-1111-4111-8111-111111111111';
const L2 = '22222222-2222-4222-8222-222222222222';
const TXID = 'tx_fuzz_1';

// A tiny deterministic PRNG: the same seed is the same sequence, in every run and on every machine.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function load(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, children: [], paths: [], exports: db };
  for (const m of ['../api/_pay.js', '../api/_jobs.js', '../api/_my_reservations.js']) delete require.cache[require.resolve(m)];
  return {
    pay: require('../api/_pay.js'),
    jobs: require('../api/_jobs.js'),
    reservations: require('../api/_my_reservations.js')
  };
}

const fresh = () => makeDb({
  listings: [
    { id: L1, owner_uid: SELLER, status: 'pending_payment', created_at: new Date().toISOString() },
    { id: L2, owner_uid: SELLER, status: 'active', created_at: new Date().toISOString() }
  ],
  payments: [
    { pi_payment_id: 'pay-fee', uid: BUYER, kind: 'listing_fee', listing_ref: L1, amount: 1, status: 'approved', created_at: new Date().toISOString() },
    { pi_payment_id: 'pay-res', uid: BUYER, kind: 'reservation', listing_ref: L2, amount: 5, status: 'approved', created_at: new Date().toISOString() }
  ]
});

const payments = db => db.tables.payments;
const pick = (rand, list) => list[Math.floor(rand() * list.length)];

async function step(db, api, rand) {
  const ops = ['complete', 'reconcile', 'release', 'confirm', 'expire', 'cancel'];
  const op = pick(rand, ops);
  const swallow = async fn => { try { return await fn(); } catch (e) { if (!e || !e.status) throw e; return null; } };

  if (op === 'complete') {
    const led = pick(rand, payments(db));
    await swallow(() => api.pay.applyEffects(led, TXID));
  } else if (op === 'reconcile') {
    await api.jobs.reconcileAll(db, { piPaymentFn: async () => ({ status: { developer_completed: true }, transaction: { txid: TXID } }) });
  } else if (op === 'release' || op === 'confirm') {
    const open = db.tables.reservations.filter(r => r.status === 'paid');
    if (!open.length) return op + ' (nothing open)';
    const r = pick(rand, open);
    await swallow(() => api.reservations.reservationAction(db, { uid: SELLER, username: 'seller' }, { action: 'reservation-' + op, id: r.id }));
  } else if (op === 'expire') {
    const open = db.tables.reservations.filter(r => r.status === 'paid');
    if (!open.length) return op + ' (nothing open)';
    pick(rand, open).expires_at = new Date(Date.now() - 864e5).toISOString();
    await api.jobs.expireReservations(db);
  } else if (op === 'cancel') {
    const free = payments(db).filter(p => p.status === 'approved' && !db.tables.reservations.some(r => r.payment_id === p.pi_payment_id));
    if (!free.length) return op + ' (nothing to cancel)';
    const p = pick(rand, free);
    await db.rest('PATCH', 'payments', { query: `pi_payment_id=eq.${p.pi_payment_id}&status=eq.approved`, body: { status: 'cancelled' } });
  }
  return op;
}

test(`${SEEDS} seeded interleavings leave the money consistent after every step`, async () => {
  const failures = [];
  // Proof that the seeds do real work: a suite that silently refused every operation would pass this test and prove
  // nothing. Across all the seeds, every kind of decision must actually have happened at least once.
  const done = { completed: 0, released: 0, confirmed: 0, expired: 0 };
  for (let seed = 1; seed <= SEEDS; seed++) {
    const db = fresh();
    const api = load(db);
    const rand = rng(seed);
    const trail = [];
    for (let i = 0; i < 8; i++) {
      trail.push(await step(db, api, rand));

      for (const p of payments(db)) if (p.status === 'completed') done.completed++;
      for (const r of db.tables.reservations) {
        if (r.status === 'cancelled') done.released++;
        if (r.status === 'confirmed') done.confirmed++;
        if (r.status === 'expired') done.expired++;
      }

      const inv = await api.jobs.checkInvariants(db);
      if (inv.total !== 0) {
        failures.push(`seed ${seed} after ${trail.join(',')}: ` + JSON.stringify(inv.checks));
        break;
      }
      // The rule that matters most: a payment cannot be owed back while a live reservation still holds the home.
      for (const p of payments(db).filter(x => x.status === 'refund_due')) {
        const live = db.tables.reservations.find(r => r.payment_id === p.pi_payment_id && ['paid', 'confirmed'].includes(r.status));
        if (live) {
          failures.push(`seed ${seed} after ${trail.join(',')}: ${p.pi_payment_id} is refund_due while reservation ${live.id} is ${live.status}`);
          break;
        }
      }
      if (failures.length) break;
    }
    if (failures.length) break;
  }
  assert.deepEqual(failures, [], failures.join('\n'));
  for (const [what, n] of Object.entries(done)) assert.ok(n > 0, 'the seeds exercised a ' + what + ' decision');
});

test('every seed is reproducible: the same seed plays the same sequence', async () => {
  const play = async seed => {
    const db = fresh(); const api = load(db); const rand = rng(seed); const trail = [];
    for (let i = 0; i < 6; i++) trail.push(await step(db, api, rand));
    return { trail, state: JSON.stringify(db.tables.payments.map(p => [p.pi_payment_id, p.status])) };
  };
  const a = await play(42), b = await play(42), c = await play(43);
  assert.deepEqual(a.trail, b.trail, 'the same seed is the same run');
  assert.notDeepEqual([a.trail, a.state], [c.trail, c.state], 'a different seed is a different run');
});
