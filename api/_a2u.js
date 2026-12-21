// App-to-user (A2U) refunds: Pi moving from the app's own wallet back to the person who paid.
//
// Pi's own documentation (https://pi-apps.github.io/pi-sdk-docs/platform/PaymentsAdvanced) says A2U is Testnet only
// and names the official Node SDK, pi-backend. This module uses that SDK rather than hand-rolling the Platform API
// calls, because the SDK is the thing Pi keeps working: it creates the payment, builds the blockchain transaction,
// submits it and completes it.
//
// Five rules make this safe enough to move money, and each one is enforced below and covered by a test:
//
//   1. Testnet only. PI_SANDBOX=false means a mainnet deployment, and this refuses to run there. A wallet holding the
//      app's real balance must not be reachable through a misconfigured deployment.
//   2. The destination is never an input. It is payments.payer_address - the address Pi recorded for the payment
//      being refunded - and the claim statement copies it out of that row. No request body, query string or admin
//      typing decides where the Pi goes. Pi's own record of the new payment is checked against it before a single
//      stroop is signed.
//   3. One refund per payment, enforced by the primary key on payment_refunds. The row is written before Pi is
//      called, so a second attempt - a second admin, a retry, a replayed request - finds the claim taken and stops.
//      A second attempt fails; it does not send again.
//   4. The amount can never exceed what the payment took, and the refunds for one payment can never add up to more.
//      The claim statement carries the bound and a trigger on the table carries it again.
//   5. Admin only (checked by the caller, api/_my_admin.js, with the console's own authorization) and a daily cap on
//      the total value sent, A2U_DAILY_CAP_PI, defaulting low.
//
// The wallet seed comes from PI_WALLET_PRIVATE_SEED, which is the only name this project uses for it: there was no
// existing one to reuse, and a second name would be a second thing to leak. It is read at call time, never stored,
// and never logged - the app's logger redacts anything that looks like a credential, and nothing here passes it to
// a log line or an error message.
const log = require('./_log');
const { httpErr, enc } = require('./_util');

const SEED_VAR = 'PI_WALLET_PRIVATE_SEED';
const ADDRESS = /^G[A-Z2-7]{55}$/;      // a Pi/Stellar account address
const SEED = /^S[A-Z2-7]{55}$/;         // a Pi/Stellar secret seed: 56 characters, starting with S
const DEFAULT_CAP_PI = 10;              // one day's refunds, in Pi, when A2U_DAILY_CAP_PI is not set
const STALE_CLAIM = "15 minutes";       // a claim that never reached Pi may be taken over after this

// Pi amounts carry seven decimals (Stellar stroops). Rounding here keeps 0.1 + 0.2 from becoming a cap breach.
const money = v => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 1e7) / 1e7 : NaN;
};
const capPi = () => {
  const n = Number(process.env.A2U_DAILY_CAP_PI);
  return n > 0 ? n : DEFAULT_CAP_PI;
};
// PI_SANDBOX is the app's one switch for which network it is talking to (api/config.js publishes it, and
// scripts/validation-key-guard.js reads it the same way): 'false' is mainnet, anything else - including unset - is
// testnet. A2U is refused in exactly the case the rest of the app calls mainnet.
const testnet = () => String(process.env.PI_SANDBOX || '').trim().toLowerCase() !== 'false';

const seedOf = () => String(process.env[SEED_VAR] || '').trim();

// The SDK is loaded here rather than at the top of the file: it pulls in stellar-sdk, which is heavy, and a
// deployment that never sends a refund should not pay for it on every cold start.
function sdk() {
  let mod;
  try {
    mod = require('pi-backend');
  } catch (e) {
    throw httpErr(503, 'the Pi SDK (pi-backend) is not installed, so no refund can be sent');
  }
  const PiNetwork = (mod && mod.default) || mod;
  if (typeof PiNetwork !== 'function') throw httpErr(503, 'the Pi SDK did not load, so no refund can be sent');
  return PiNetwork;
}

// The sentence for an SDK or axios failure. The SDK throws plain Errors and axios errors: the useful part is in
// response.data.error, or in the message. Never the seed, never the request headers.
function reason(e) {
  const d = e && e.response && e.response.data;
  const said = (d && (d.error || d.message)) || (e && e.message) || 'unknown error';
  return String(said).replace(/\s+/g, ' ').slice(0, 200);
}

/* The claim. One transaction, because the cap check and the insert are one decision: two admins refunding at the
   same instant must not both see room under the cap and then both write.
   - pg_advisory_xact_lock serialises every A2U claim in the database, so the daily total is read against a state
     that cannot change until this transaction ends. It is released when the transaction commits or rolls back.
   - the insert selects from payments, so the destination, the amount bound and the refundable status all come from
     the payment row rather than from anything the caller passed. ON CONFLICT DO NOTHING is the primary key doing
     the "one refund per payment" work: a second claim writes nothing and the code below stops.
   - a row left at 'failed' provably sent nothing, so it may be claimed again - the same row, not a second one. A
     'claimed' row that never reached Pi (no pi_payment_id) may be taken over after STALE_CLAIM, which is the only
     way a crashed attempt stops blocking the refund for ever. */
const EXISTING = `select payment_id, status, pi_payment_id, txid, updated_at
  from payment_refunds where payment_id = $1 for update`;

// No ON CONFLICT here, deliberately. A BEFORE INSERT trigger runs before a conflict can be swallowed, so an
// `on conflict do nothing` insert of a payment that already has a row fires the guard first and raises 23514
// instead of doing nothing - which made the retry path unreachable after a failed full-amount attempt and turned a
// double-click into a raw database error. The claim now reads the row FOR UPDATE first (the advisory lock above is
// what makes that read-then-write safe) and only inserts when there is no row at all. The primary key stays the
// hard guarantee: if two claims ever did race, the second insert fails on it and is answered as a 409.
const CLAIM = `insert into payment_refunds (payment_id, amount, destination, status, admin_uid, note)
  select p.pi_payment_id, $2::numeric, p.payer_address, 'claimed', $3, $4
    from payments p
   where p.pi_payment_id = $1
     and p.status in ('unapplied', 'refund_due')
     and p.payer_address is not null
     and $2::numeric > 0
     and $2::numeric <= p.amount
  returning payment_id, amount, destination`;

const RECLAIM = `update payment_refunds r
   set status = 'claimed', pi_payment_id = null, txid = null, error = null,
       amount = $2::numeric, destination = p.payer_address, admin_uid = $3, note = $4, updated_at = now()
  from payments p
 where r.payment_id = $1
   and p.pi_payment_id = r.payment_id
   and p.status in ('unapplied', 'refund_due')
   and p.payer_address is not null
   and $2::numeric > 0
   and $2::numeric <= p.amount
   and (r.status = 'failed'
        or (r.status = 'claimed' and r.pi_payment_id is null and r.updated_at < now() - interval '${STALE_CLAIM}'))
returning r.payment_id, r.amount, r.destination`;

const SENT_TODAY = `select coalesce(sum(amount), 0)::text as total
  from payment_refunds
 where created_at >= date_trunc('day', now()) and status <> 'failed'`;

/* Closing the ledger: the refund row becomes completed and the payment becomes refunded in ONE statement, so the
   two can never disagree about whether the money went back. The `refundable` guard is inside the statement because
   a data-modifying CTE runs whether or not the outer one matches: without it, a payment somebody else already
   marked refunded by hand would leave a completed refund row over a payment that says otherwise. */
const FINALIZE = `with refundable as (
    select 1 from payments where pi_payment_id = $1 and status in ('unapplied', 'refund_due')
  ), done as (
    update payment_refunds
       set status = 'completed', txid = coalesce($2, txid), completed_at = now(), error = null, updated_at = now()
     where payment_id = $1 and status = 'submitted' and exists (select 1 from refundable)
     returning payment_id
  ), paid as (
    update payments
       set status = 'refunded', refund_txid = coalesce($2, refund_txid), refunded_at = now(), refund_note = $3
     where pi_payment_id = $1 and status in ('unapplied', 'refund_due') and exists (select 1 from done)
     returning pi_payment_id
  )
  select (select count(*)::int from done) as refunds, (select count(*)::int from paid) as payments`;

// Why a claim wrote nothing, read from the same transaction that tried it. Only ever used to word a refusal.
async function whyNot(t, id) {
  const row = (await t.raw('select payment_id, status, pi_payment_id, txid from payment_refunds where payment_id = $1', [id]))[0];
  if (row) {
    if (row.status === 'completed') return `this payment was already refunded${row.txid ? ' in one transaction' : ''}`;
    if (row.status === 'submitted') return 'a refund for this payment is already on its way: check its transaction before doing anything else';
    if (row.status === 'created' || row.status === 'claimed') return 'a refund for this payment is already in progress';
  }
  const pay = (await t.raw('select status, amount, payer_address from payments where pi_payment_id = $1', [id]))[0];
  if (!pay) return 'no such payment';
  if (!['unapplied', 'refund_due'].includes(String(pay.status))) return `this payment is ${pay.status}, so it is not waiting for a refund`;
  if (!pay.payer_address) return 'Pi recorded no wallet address for this payment, so there is nowhere to send a refund';
  return 'this refund cannot be claimed: the amount is more than the payment took';
}

async function claim(db, id, amount, admin, note) {
  return db.tx(async t => {
    await t.raw('select pg_advisory_xact_lock(hashtext($1))', ['payment_refunds']);
    const held = (await t.raw(EXISTING, [id]))[0] || null;
    const total = Number(((await t.raw(SENT_TODAY))[0] || {}).total || 0);
    if (total + amount > capPi()) {
      throw httpErr(409, `this refund would pass the daily app-to-user cap of ${capPi()} π (${total} π already sent today)`);
    }
    let rows = [];
    if (!held) {
      rows = await t.raw(CLAIM, [id, amount, admin.uid, note]).catch(e => {
        // The primary key doing its job under a race the lock did not cover: one refund per payment, still.
        if (e && e.code === '23505') return [];
        throw e;
      });
    } else {
      rows = await t.raw(RECLAIM, [id, amount, admin.uid, note]);
    }
    if (!rows.length) throw httpErr(409, await whyNot(t, id));
    return rows[0];
  });
}

// A status the SDK or Pi failed us at. The row keeps what happened so the next reader - or the next attempt - knows
// whether money may have moved: 'failed' means nothing was sent, 'submitted' means a transaction exists and its
// txid is the only thing worth looking at.
async function mark(db, id, from, body) {
  return db.rest('PATCH', 'payment_refunds', {
    query: `payment_id=eq.${enc(id)}&status=eq.${from}`,
    body: { ...body, updated_at: new Date().toISOString() },
    prefer: 'return=representation'
  }).catch(e => {
    log.error('a2u', { payment_id: id, what: 'refund status not written', to: body.status, error: String((e && e.message) || e).slice(0, 120) });
    return [];
  });
}

/* Pi's record of the payment we just created, checked before anything is signed. This is the step that makes
   "the destination is the recorded address" true rather than hoped for: Pi tells us who it is about to pay, and if
   that is not the address on the payment being refunded, the payment is cancelled and nothing moves. */
function checkRecipient(dto, led, amount) {
  const to = String((dto && (dto.to_address || dto.recipient)) || '');
  if (String((dto && dto.direction) || '') !== 'app_to_user') return 'Pi did not record this as an app-to-user payment';
  if (String((dto && dto.user_uid) || '') !== String(led.uid)) return 'Pi attributed this refund to a different account';
  if (money(dto && dto.amount) !== money(amount)) return `Pi recorded ${dto && dto.amount} π for a ${amount} π refund`;
  if (to !== String(led.payer_address)) return 'Pi would send this refund to a different wallet than the one that paid';
  if (String((dto && dto.network) || '') === 'Pi Network') return 'Pi put this payment on the main network, and refunds are testnet only';
  return null;
}

async function refund(db, admin, body = {}) {
  // 1. Testnet only, and only with a wallet that can sign.
  if (!testnet()) {
    throw httpErr(403, 'app-to-user payments are testnet only, so this refuses to run while PI_SANDBOX is false');
  }
  const key = require('./_pi').piKey();
  if (!key) throw httpErr(503, 'the Pi app key is not configured, so no refund can be sent');
  const seed = seedOf();
  if (!seed) throw httpErr(503, `${SEED_VAR} is not set, so the app wallet cannot sign a refund`);
  if (!SEED.test(seed)) throw httpErr(503, `${SEED_VAR} is not a Pi wallet secret seed (56 characters, starting with S), so nothing was sent`);

  const id = String(body.pi_payment_id || '');
  if (!/^[\w.-]{4,80}$/.test(id)) throw httpErr(400, 'invalid payment');
  const note = String(body.note || '').replace(/\s+/g, ' ').trim();

  // 2. What is being refunded, and where to. The address is read here only to refuse early and to word the refusal;
  //    the claim below takes it from the row itself.
  const led = (await db.rest('GET', 'payments', {
    query: `pi_payment_id=eq.${enc(id)}&select=pi_payment_id,uid,amount,status,payer_address`
  }))[0];
  if (!led) throw httpErr(404, 'no such payment');
  if (!['unapplied', 'refund_due'].includes(String(led.status))) {
    throw httpErr(409, `this payment is ${led.status}, so it is not waiting for a refund`);
  }
  if (!ADDRESS.test(String(led.payer_address || ''))) {
    throw httpErr(409, 'Pi recorded no wallet address for this payment, so there is nowhere to send a refund');
  }
  const amount = body.amount == null ? money(led.amount) : money(body.amount);
  if (!(amount > 0)) throw httpErr(400, 'the refund amount must be a positive number of Pi');
  if (amount > money(led.amount)) {
    throw httpErr(400, `the refund cannot be more than the ${money(led.amount)} π this payment took`);
  }

  // 3. Claim it. From here on, a second attempt cannot get past this line.
  const held = await claim(db, id, amount, admin, note);
  const destination = String(held.destination);
  log.info('a2u', { payment_id: id, amount, destination, what: 'refund claimed' });

  const PiNetwork = sdk();
  const pi = new PiNetwork(key, seed);
  const memo = `Refund ${id}`.slice(0, 28);   // Stellar memos are 28 bytes, and this one names the payment

  // 4. Create the Pi payment. Nothing has moved yet: this only tells Pi what we intend to send.
  let piId;
  try {
    piId = await pi.createPayment({ amount, memo, metadata: { type: 'refund', paymentId: id }, uid: String(led.uid) });
  } catch (e) {
    // Pi allows one outstanding A2U payment per app. The SDK's own documentation says to look the outstanding one
    // up rather than guess, so: adopt it if it is ours, refuse if it is not. Adopting is what lets a retry after a
    // crash finish the refund it already started instead of being blocked by it for ever.
    const open = /ongoing/i.test(JSON.stringify((e && e.response && e.response.data) || (e && e.message) || ''));
    const mine = open
      ? (await pi.getIncompleteServerPayments().catch(() => [])) || []
      : [];
    const found = (Array.isArray(mine) ? mine : []).find(p => p && String((p.metadata || {}).paymentId) === id);
    if (!found) {
      await mark(db, id, 'claimed', { status: 'failed', error: reason(e) });
      log.error('a2u', { payment_id: id, amount, destination, what: 'Pi refused to create the refund', error: reason(e) });
      throw httpErr(502, `Pi refused to create the refund (${reason(e)}), and nothing was sent`);
    }
    piId = String(found.identifier);
  }
  if (!piId) {
    await mark(db, id, 'claimed', { status: 'failed', error: 'Pi returned no payment id' });
    throw httpErr(502, 'Pi returned no payment id, so nothing was sent');
  }
  const created = await mark(db, id, 'claimed', { status: 'created', pi_payment_id: String(piId) });
  if (!created || !created.length) throw httpErr(409, 'this refund is no longer ours to send: its record changed underneath us');

  // 5. Read Pi's own record of it and check the destination before signing anything.
  let dto;
  try {
    dto = await pi.getPayment(piId);
  } catch (e) {
    await mark(db, id, 'created', { status: 'failed', error: reason(e) });
    throw httpErr(502, `Pi would not read the refund back (${reason(e)}), so nothing was sent`);
  }
  const wrong = checkRecipient(dto, led, amount);
  if (wrong) {
    await pi.cancelPayment(piId).catch(e => log.warn('a2u', { payment_id: id, what: 'the refused refund could not be cancelled at Pi', error: reason(e) }));
    await mark(db, id, 'created', { status: 'failed', error: wrong });
    log.error('a2u', { payment_id: id, amount, destination, what: 'refund refused before signing', error: wrong });
    throw httpErr(409, `${wrong}, so the refund was cancelled and nothing was sent`);
  }

  // 6. Sign and submit. After this call the money may have moved, and the row must say so even if the call throws.
  let txid;
  try {
    txid = await pi.submitPayment(piId);
  } catch (e) {
    // Pi's own README gives the recovery: read the payment back rather than guess. No transaction on Pi's record
    // means nothing was signed, so the attempt is retryable; a transaction means the money may be gone and the row
    // must say so. A read that fails leaves the row 'submitted' - the conservative direction, because a retry of an
    // unknown outcome is the one thing that could send twice.
    const state = await pi.getPayment(piId).catch(() => null);
    const sent = state && state.transaction && state.transaction.txid;
    if (sent) {
      await mark(db, id, 'created', { status: 'submitted', txid: String(sent), error: reason(e) });
      log.error('a2u', { payment_id: id, amount, destination, what: 'the refund transaction was sent but did not come back', error: reason(e) });
      throw httpErr(502, `the refund was sent but Pi did not confirm it to us (${reason(e)}). Check payment ${piId} in Pi`);
    }
    if (!state) {
      await mark(db, id, 'created', { status: 'submitted', error: reason(e) });
      log.error('a2u', { payment_id: id, amount, destination, what: 'the refund transaction did not come back and Pi could not be asked', error: reason(e) });
      throw httpErr(502, `the refund transaction did not come back (${reason(e)}) and Pi could not be asked whether it was sent. Check payment ${piId} before trying again`);
    }
    await mark(db, id, 'created', { status: 'failed', error: reason(e) });
    log.warn('a2u', { payment_id: id, amount, destination, what: 'the refund transaction was not sent', error: reason(e) });
    // "Nothing was sent" is what Pi's record says, not what the app can prove: a submit that hung may have reached
    // the chain with its response lost, and Pi's record can lag the chain. The sentence says both, because the
    // difference is somebody's Pi.
    throw httpErr(502, `Pi did not confirm the refund (${reason(e)}) and its record shows no transaction, so as far as Pi knows nothing was sent and the refund can be tried again. If the submit hung rather than failed, check payment ${piId} in Pi for a transaction before you press again`);
  }
  if (!txid) {
    const state = await pi.getPayment(piId).catch(() => null);
    const sent = state && state.transaction && state.transaction.txid;
    if (sent) {
      await mark(db, id, 'created', { status: 'submitted', txid: String(sent), error: 'Pi returned no transaction id' });
      throw httpErr(502, `Pi returned no transaction id, but its record shows one for ${piId}: check it before trying again`);
    }
    await mark(db, id, 'created', { status: state ? 'failed' : 'submitted', error: 'Pi returned no transaction id' });
    throw httpErr(502, state
      ? `Pi returned no transaction id and its record shows no transaction, so as far as Pi knows nothing was sent and the refund can be tried again. Check payment ${piId} in Pi for a transaction before you press again`
      : `Pi returned no transaction id and could not be asked whether the refund was sent: check payment ${piId} before trying again`);
  }
  await mark(db, id, 'created', { status: 'submitted', txid: String(txid) });

  // 7. Complete it at Pi, then close the ledger in one statement.
  try {
    await pi.completePayment(piId, txid);
  } catch (e) {
    await mark(db, id, 'submitted', { error: reason(e) });
    log.error('a2u', { payment_id: id, amount, destination, what: 'the refund was sent but Pi would not complete it', error: reason(e) });
    throw httpErr(502, `the refund was sent but Pi would not complete it (${reason(e)}). Check payment ${piId} in Pi`);
  }

  const out = await db.raw(FINALIZE, [id, String(txid), note]);
  const done = (out && out[0]) || {};
  if (!Number(done.payments)) {
    log.error('a2u', { payment_id: id, amount, destination, what: 'the refund was sent but the ledger could not be closed' });
    throw httpErr(502, `the refund was sent, but the ledger could not be closed: payment ${id} still says it is owed. Fix it by hand`);
  }

  // The audit row is the record a reviewer looks for. The money has already moved by now, so a failure here is
  // logged and reported, never turned into a 500 that claims nothing happened.
  await db.rest('POST', 'admin_audit', {
    body: {
      admin_uid: admin.uid,
      action: 'payment-refund-a2u',
      target: id,
      note: `${note} · ${amount} π to ${destination} · txid ${txid}`.slice(0, 500)
    }
  }).catch(e => log.error('a2u', { payment_id: id, what: 'the refund went through but its audit row did not', error: reason(e) }));

  log.info('a2u', { payment_id: id, amount, destination, what: 'refund completed' });
  return {
    payment: { pi_payment_id: id, status: 'refunded', amount, destination, refund_txid: String(txid) },
    refund: { payment_id: id, status: 'completed', amount, destination, txid: String(txid), pi_payment_id: String(piId) }
  };
}

module.exports = {
  refund, testnet, capPi, SEED_VAR, ADDRESS, SEED, DEFAULT_CAP_PI, SQL: { CLAIM, RECLAIM, SENT_TODAY, FINALIZE }
};
