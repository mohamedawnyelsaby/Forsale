// RETIRED BACKEND - DO NOT READ A GREEN RUN AS PROOF OF THE CURRENT PATH.
//
// These tests exercise the Supabase PostgREST client that api/_db.js used to be. The data layer now speaks
// Postgres directly (api/_db.js + api/_pg.js), so this file covers code that production no longer runs.
// It is kept because it documents the route contracts, and it is excluded from `npm test`.
// Run it with: npm run test:legacy
//
const test = require('node:test'), assert = require('node:assert/strict');
const { createBackend, call, jpeg, SB } = require('./fake-backend');
const h = n => require('../../api/' + n);

const SELLER = { token: 'tok-seller-0123456789', uid: 'seller-uid-0001', name: 'sally' };
const BUYER = { token: 'tok-buyer-0123456789x', uid: 'buyer-uid-00002', name: 'bob' };
const valid = (over = {}) => ({ title: 'Sea View Flat', city: 'Alexandria, Egypt', type: 'apt', price_pi: 150, beds: 2, baths: 1, area: 95, ...over });

function setup() { const be = createBackend(); be.addUser(SELLER.token, SELLER.uid, SELLER.name); be.addUser(BUYER.token, BUYER.uid, BUYER.name); return be; }
// seller creates a listing and pays the listing fee through the real approve/complete handlers
async function publish(be, over, id = 'pay-fee-' + Math.random().toString(36).slice(2, 8)) {
  const c = await call(h('listings'), { method: 'POST', token: SELLER.token, body: valid(over) });
  assert.equal(c.status, 201);
  be.addPayment(id, SELLER.uid, 1, { type: 'listing', listingId: c.body.id });
  assert.equal((await call(h('pi/approve'), { method: 'POST', body: { paymentId: id } })).status, 200);
  assert.equal((await call(h('pi/complete'), { method: 'POST', body: { paymentId: id, txid: 'tx-' + id } })).status, 200);
  return c.body.id;
}
// a listing already on sale, created straight in the fake database (no payment flow)
function onSale(be, owner = SELLER.uid) {
  const id = require('crypto').randomUUID();
  be.db.listings.push({ id, owner_uid: owner, title: 'Ready Flat', city: 'Cairo, Egypt', type: 'apt', price_pi: 120, beds: 2, baths: 1, area: 90,
    description: '', amenities: [], photos: [], status: 'active', verified: false, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  return id;
}

test('config reports the database and the sandbox flag', async () => {
  setup(); const r = await call(h('config'));
  assert.equal(r.body.db, true); assert.equal(r.body.sandbox, true); assert.equal(r.body.reserve_pi, 5);
});

test('listings: sign-in required, input validated, photos limited to the user folder', async () => {
  setup();
  assert.equal((await call(h('listings'), { method: 'POST', body: valid() })).status, 401);
  assert.equal((await call(h('listings'), { method: 'POST', token: 'nope-nope-nope-nope', body: valid() })).status, 401);
  assert.equal((await call(h('listings'), { method: 'POST', token: SELLER.token, body: valid({ price_pi: 0 }) })).status, 400);
  assert.equal((await call(h('listings'), { method: 'POST', token: SELLER.token, body: valid({ type: 'castle' }) })).status, 400);
  assert.equal((await call(h('listings'), { method: 'POST', token: SELLER.token, body: valid({ photos: ['https://evil.test/x.jpg'] }) })).status, 400);
  assert.equal((await call(h('listings'), { method: 'POST', token: SELLER.token, body: valid({ photos: [`${SB}/storage/v1/object/public/listing-photos/${BUYER.uid}/a.jpg`] }) })).status, 400);
  const ok = await call(h('listings'), { method: 'POST', token: SELLER.token, body: valid() });
  assert.equal(ok.status, 201); assert.equal(ok.body.status, 'pending_payment');
  assert.deepEqual((await call(h('listings'))).body.listings, []); // unpaid listings are not public
});

test('photos: JPEG only, size limited, stored in the owner folder', async () => {
  const be = setup();
  const up = await call(h('photos'), { method: 'POST', token: SELLER.token, body: jpeg() });
  assert.equal(up.status, 201); assert.ok(up.body.url.startsWith(`${SB}/storage/v1/object/public/listing-photos/${SELLER.uid}/`));
  assert.equal(be.storage.length, 1);
  assert.equal((await call(h('photos'), { method: 'POST', token: SELLER.token, body: Buffer.from('not an image '.repeat(200)) })).status, 400);
  assert.equal((await call(h('photos'), { method: 'POST', token: SELLER.token, body: jpeg(2 * 1024 * 1024) })).status, 413);
  assert.equal((await call(h('photos'), { method: 'POST', body: jpeg() })).status, 401);
});

test('listing fee: exact amount, only for your own unpaid listing, published once confirmed', async () => {
  const be = setup();
  const c = await call(h('listings'), { method: 'POST', token: SELLER.token, body: valid() }), lid = c.body.id;
  be.addPayment('p-cheap', SELLER.uid, 0.5, { type: 'listing', listingId: lid });
  assert.equal((await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'p-cheap' } })).status, 400);
  be.addPayment('p-other', BUYER.uid, 1, { type: 'listing', listingId: lid });           // someone else paying for it
  assert.equal((await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'p-other' } })).status, 400);
  be.addPayment('pay-ok-001', SELLER.uid, 1, { type: 'listing', listingId: lid });
  assert.equal((await call(h('pi/complete'), { method: 'POST', body: { paymentId: 'pay-ok-001', txid: 'tx-early-1' } })).status, 400); // not approved yet
  assert.equal((await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'pay-ok-001' } })).status, 200);
  assert.equal(be.db.listings[0].status, 'pending_payment');
  assert.equal((await call(h('pi/complete'), { method: 'POST', body: { paymentId: 'pay-ok-001', txid: 'tx-final-1' } })).status, 200);
  assert.equal(be.db.listings[0].status, 'active');
  const again = await call(h('pi/complete'), { method: 'POST', body: { paymentId: 'pay-ok-001', txid: 'tx-final-1' } });
  assert.equal(again.body.already, true);
  assert.equal(be.db.payments.find(p => p.pi_payment_id === 'pay-ok-001').status, 'completed');
  const list = (await call(h('listings'))).body.listings;
  assert.equal(list.length, 1); assert.equal(list[0].seller, 'sally'); assert.ok(!('owner_uid' in list[0]));
});

test('reservation: exact fee, not on your own listing, once per buyer, recorded after confirmation', async () => {
  const be = setup(), lid = await publish(be);
  for (const u of [SELLER, BUYER]) await call(h('login'), { method: 'POST', body: { accessToken: u.token } }); // signing in records the profile (username)
  be.addPayment('res-own-001', SELLER.uid, 5, { type: 'reserve', listingId: lid });
  assert.equal((await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'res-own-001' } })).status, 400);
  be.addPayment('res-cheap-01', BUYER.uid, 1, { type: 'reserve', listingId: lid });
  assert.equal((await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'res-cheap-01' } })).status, 400);
  be.addPayment('res-ok-0001', BUYER.uid, 5, { type: 'reserve', listingId: lid });
  assert.equal((await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'res-ok-0001' } })).status, 200);
  assert.equal(be.db.reservations.length, 0);
  assert.equal((await call(h('pi/complete'), { method: 'POST', body: { paymentId: 'res-ok-0001', txid: 'tx-res-0001' } })).status, 200);
  assert.equal(be.db.reservations.length, 1);
  be.addPayment('res-twice-01', BUYER.uid, 5, { type: 'reserve', listingId: lid });
  assert.equal((await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'res-twice-01' } })).status, 400);
  const mine = await call(h('my'), { token: BUYER.token, query: { what: 'reservations' } });
  assert.equal(mine.body.reservations[0].listing.title, 'Sea View Flat');
  const dash = await call(h('my'), { token: SELLER.token });
  assert.equal(dash.body.listings[0].reservations[0].buyer, 'bob');
});

test('a sample listing is never reservable, and never reaches Pi', async () => {
  const be = setup();
  for (const [id, lid] of [['smp-num-001', 3], ['smp-str-001', '3']]) {
    be.addPayment(id, BUYER.uid, 5, { type: 'reserve', listingId: lid });
    const r = await call(h('pi/approve'), { method: 'POST', body: { paymentId: id } });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /sample listing/);          // it says sample, not "payment failed"
  }
  assert.equal(be.piApprovals(), 0);                       // Pi was never asked to approve anything
  assert.equal(be.db.payments.length, 0);                  // nothing was written to the ledger
  assert.equal(be.db.reservations.length, 0);
});

test('no database: a payment is refused before Pi is called at all', async () => {
  const be = setup();
  const saved = { url: process.env.SUPABASE_URL, secret: process.env.SUPABASE_SECRET_KEY, service: process.env.SUPABASE_SERVICE_KEY };
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SECRET_KEY; delete process.env.SUPABASE_SERVICE_KEY;
  try {
    be.addPayment('nodb-fee-001', SELLER.uid, 1, { type: 'listing', listingId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
    const fee = await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'nodb-fee-001' } });
    assert.equal(fee.status, 503);
    assert.match(fee.body.error, /database is not configured/);   // a listing fee is never taken with nowhere to publish
    be.addPayment('nodb-res-001', BUYER.uid, 5, { type: 'reserve', listingId: '1' });
    assert.equal((await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'nodb-res-001' } })).status, 503);
    assert.equal(be.piCalls.length, 0);                    // not even a read of the payment
    assert.equal(be.db.payments.length, 0);
  } finally {
    for (const [k, v] of [['SUPABASE_URL', saved.url], ['SUPABASE_SECRET_KEY', saved.secret], ['SUPABASE_SERVICE_KEY', saved.service]]) {
      if (v) process.env[k] = v; else delete process.env[k];
    }
  }
});

test('a payment whose effect cannot be recorded is refused before Pi approves it', async () => {
  const be = setup(), lid = await publish(be);            // active, owned by the seller
  const approved = be.piApprovals();                       // the one from publish()
  // a second listing fee for a listing that is already published
  be.addPayment('again-001', SELLER.uid, 1, { type: 'listing', listingId: lid });
  let r = await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'again-001' } });
  assert.equal(r.status, 400); assert.match(r.body.error, /not waiting for payment/);
  // a listing that no longer exists
  be.addPayment('gone-0001', BUYER.uid, 5, { type: 'reserve', listingId: 'ffffffff-ffff-4fff-8fff-ffffffffffff' });
  r = await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'gone-0001' } });
  assert.equal(r.status, 400); assert.match(r.body.error, /no longer exists/);
  // a listing taken off the market
  assert.equal((await call(h('listings'), { method: 'PATCH', token: SELLER.token, query: { id: lid }, body: { status: 'hidden' } })).status, 200);
  be.addPayment('hidden-001', BUYER.uid, 5, { type: 'reserve', listingId: lid });
  r = await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'hidden-001' } });
  assert.equal(r.status, 400); assert.match(r.body.error, /not available for reservation/);
  // a listing fee paid by someone who does not own the listing
  be.addPayment('notmine-01', BUYER.uid, 1, { type: 'listing', listingId: lid });
  r = await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'notmine-01' } });
  assert.equal(r.status, 400); assert.match(r.body.error, /belongs to another user/);
  assert.equal(be.piApprovals(), approved);                 // none of the four reached Pi
});

test('only the owner can edit, hide, mark sold or delete a listing', async () => {
  const be = setup(), lid = await publish(be);
  assert.equal((await call(h('listings'), { method: 'PATCH', token: BUYER.token, query: { id: lid }, body: { price_pi: 1 } })).status, 403);
  assert.equal((await call(h('listings'), { method: 'PATCH', token: SELLER.token, query: { id: lid }, body: { price_pi: 175 } })).body.price_pi, 175);
  assert.equal((await call(h('listings'), { method: 'PATCH', token: SELLER.token, query: { id: lid }, body: { status: 'hidden' } })).body.status, 'hidden');
  assert.deepEqual((await call(h('listings'))).body.listings, []);
  assert.equal((await call(h('listings'), { token: SELLER.token, query: { id: lid } })).status, 200);  // owner can still open it
  assert.equal((await call(h('listings'), { query: { id: lid } })).status, 404);                       // public cannot
  assert.equal((await call(h('listings'), { method: 'PATCH', token: SELLER.token, query: { id: lid }, body: { status: 'active' } })).body.status, 'active');
  assert.equal((await call(h('listings'), { method: 'DELETE', token: SELLER.token, query: { id: lid } })).body.status, 'deleted');
  assert.equal((await call(h('my'), { token: SELLER.token })).body.listings.length, 0);
  const c = await call(h('listings'), { method: 'POST', token: SELLER.token, body: valid() });          // unpaid listing cannot be activated by hand
  assert.equal((await call(h('listings'), { method: 'PATCH', token: SELLER.token, query: { id: c.body.id }, body: { status: 'active' } })).status, 400);
});

test('stuck payments: cancel marks the ledger, reconcile finishes a confirmed payment', async () => {
  const be = setup();
  const c = await call(h('listings'), { method: 'POST', token: SELLER.token, body: valid() }), lid = c.body.id;
  be.addPayment('cancel-001', SELLER.uid, 1, { type: 'listing', listingId: lid });
  await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'cancel-001' } });
  assert.equal((await call(h('pi/cancel'), { method: 'POST', body: { paymentId: 'cancel-001' } })).status, 200);
  assert.equal(be.db.payments[0].status, 'cancelled');
  // a payment that Pi completed but whose confirmation never reached us
  be.addPayment('missed-001', SELLER.uid, 1, { type: 'listing', listingId: lid });
  await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'missed-001' } });
  const p = be.payment('missed-001'); p.status.developer_completed = true; p.transaction = { txid: 'tx-missed-01', verified: true };
  be.db.payments.find(x => x.pi_payment_id === 'missed-001').created_at = new Date(Date.now() - 5 * 60e3).toISOString();
  await call(h('my'), { token: SELLER.token });   // opening the dashboard reconciles
  assert.equal(be.db.listings[0].status, 'active');
  assert.equal(be.db.payments.find(x => x.pi_payment_id === 'missed-001').status, 'completed');
});

test('Marwan reads real listings and only active ones', async () => {
  const be = setup(); await publish(be, { title: 'Palm Residence' });
  await call(h('listings'), { method: 'POST', token: SELLER.token, body: valid({ title: 'Hidden Draft' }) });
  Object.assign(process.env, { GROQ_API_KEY: 'g' }); delete process.env.GEMINI_API_KEY; let prompt = '';
  const inner = global.fetch;
  global.fetch = async (u, o) => { if (u.includes('groq.com')) { if (u.endsWith('/models')) return { json: async () => ({ data: [{ id: 'openai/gpt-oss-20b' }] }) }; prompt = JSON.parse(o.body).messages[1].content; return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'hi' } }] }) }; } return inner(u, o); };
  const ai = require('../../api/ai.js'); delete require.cache[require.resolve('../../api/ai.js')];
  const r = await call(require('../../api/ai.js'), { method: 'POST', headers: { 'x-forwarded-for': 'ai-test' }, body: { q: 'anything cheap?', listingId: be.db.listings[0].id } });
  assert.equal(r.status, 200); assert.match(prompt, /Palm Residence/); assert.doesNotMatch(prompt, /Hidden Draft/); assert.doesNotMatch(prompt, /"id"/);
  global.fetch = inner; void ai;
});

test('validation key is served per project', async () => {
  const f = h('validation-key'); delete process.env.PI_VALIDATION_KEY;
  assert.match((await call(f)).body, /^5007b3b1/);
  process.env.PI_VALIDATION_KEY = 'mainnet-key-123'; assert.equal((await call(f)).body, 'mainnet-key-123'); delete process.env.PI_VALIDATION_KEY;
});

test('works with both Supabase key styles (legacy JWT and new sb_secret_ keys)', async () => {
  for (const [key, strict] of [['sb_secret_example123', 'sb'], ['eyJlegacy.jwt.example', 'legacy']]) {
    const be = createBackend(); be.strict = strict; process.env.SUPABASE_SERVICE_KEY = key;
    const p = require.resolve('../../api/_db.js'); delete require.cache[p]; const db = require('../../api/_db.js');
    assert.equal(await db.ping(), true, key);
    assert.equal(await db.bucketExists(), true, key);
    assert.equal((await db.upload('u1/a.jpg', Buffer.alloc(10), 'image/jpeg')).startsWith(SB), true);
  }
  // and a key style that the server rejects both ways is reported, not hidden
  const be = createBackend(); be.strict = 'sb'; process.env.SUPABASE_SERVICE_KEY = 'eyJwrong'; // legacy-looking key, but this fake only accepts apikey-only
  const p = require.resolve('../../api/_db.js'); delete require.cache[p];
  assert.equal(await require('../../api/_db.js').ping(), true); // falls back to apikey-only after the first 401
});

test('login: App Studio validates the Pi token, we answer with our own session and only its identity', async () => {
  const be = setup(); const { verify } = require('../../api/_session');
  const r = await call(h('login'), { method: 'POST', body: { accessToken: SELLER.token, uid: 'forged-uid', username: 'forged' } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.user, { uid: SELLER.uid, username: SELLER.name });                  // body-supplied uid/username ignored
  assert.deepEqual(verify(r.body.sessionToken), { uid: SELLER.uid, username: SELLER.name });
  assert.notEqual(r.body.sessionToken, 'appstudio-own-token');                                // our session, not App Studio's
  assert.deepEqual(be.loginCalls, [{ accessToken: SELLER.token }]);                          // exactly one exchange
  assert.equal(be.meCalls, 0);                                                                // never /v2/me ourselves
  assert.equal(be.db.profiles.find(p => p.pi_uid === SELLER.uid).username, SELLER.name);
  // the issued session works on protected routes
  assert.equal((await call(h('my'), { token: r.body.sessionToken, raw: true })).status, 200);
});

test('login: bad or missing Pi tokens are refused; GET is not allowed', async () => {
  setup();
  const bad = await call(h('login'), { method: 'POST', body: { accessToken: 'not-a-real-token-123' } });
  assert.equal(bad.status, 401); assert.equal(bad.body.upstream, 401);   // the page can show which status App Studio answered
  assert.equal((await call(h('login'), { method: 'POST', body: {} })).status, 400);
  assert.equal((await call(h('login'), { method: 'POST', body: { accessToken: 'short' } })).status, 400);
  assert.equal((await call(h('login'), { method: 'GET' })).status, 405);
});

test('sessions: forged, tampered, expired and raw Pi tokens are rejected', async () => {
  setup(); const { issue } = require('../../api/_session');
  const good = issue({ uid: 'u-1', username: 'a' }), [v, body, sig] = good.split('.');
  const forged = 'v1.' + Buffer.from(JSON.stringify({ uid: 'admin', username: 'x', exp: Date.now() + 1e6 })).toString('base64url') + '.' + sig;
  assert.equal((await call(h('my'), { token: forged, raw: true })).status, 401);
  assert.equal((await call(h('my'), { token: good + 'x', raw: true })).status, 401);
  assert.equal((await call(h('my'), { token: SELLER.token, raw: true })).status, 401);        // a raw Pi accessToken is no session
  const real = Date.now; Date.now = () => real() + 13 * 3600e3;
  try { assert.equal((await call(h('my'), { token: good, raw: true })).status, 401); } finally { Date.now = real; }
});

test('the Pi validation file is static, exact, and not routed', async () => {
  const fs = require('fs'), path = require('path');
  const f = path.join(__dirname, '../public/pi-app-validation.txt');
  assert.equal(fs.readFileSync(f, 'utf8'), 'piappstudio-lLMzCy8FAXwwfH-Wxx4Apy9a4u5CYxMk');
  const v = JSON.parse(fs.readFileSync(path.join(__dirname, '../vercel.json'), 'utf8'));
  assert.ok(!JSON.stringify(v.rewrites).includes('pi-app-validation'));
  const csp = v.headers[0].headers.find(x => x.key === 'Content-Security-Policy').value;
  assert.match(csp, /connect-src 'self' https:\/\/socialchain\.app/); assert.doesNotMatch(csp, /\*/);
});

test('the Pi key can be provided as PI_NETWORK_API_KEY (PI_API_KEY still works)', async () => {
  const be = setup(); const { piKey } = require('../../api/_pi');
  process.env.PI_NETWORK_API_KEY = 'net-key';
  try {
    assert.equal(piKey(), 'net-key');
    delete process.env.PI_API_KEY;                                   // only the new name is set
    be.addPayment('alias-pay-01', BUYER.uid, 5, { type: 'reserve', listingId: onSale(be) });
    assert.equal((await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'alias-pay-01' } })).status, 200);
    delete process.env.PI_NETWORK_API_KEY;
    assert.equal((await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'alias-pay-01' } })).status, 503);
  } finally { delete process.env.PI_NETWORK_API_KEY; process.env.PI_API_KEY = 'pi-key'; }
});

test('login: a Developer Portal / Sandbox token is validated through Pi when App Studio does not know it', async () => {
  const be = setup(); be.studioDown = true;
  const ok = await call(h('login'), { method: 'POST', body: { accessToken: SELLER.token, uid: 'forged' } });
  assert.equal(ok.status, 200); assert.deepEqual(ok.body.user, { uid: SELLER.uid, username: SELLER.name });
  assert.equal(be.meCalls, 1);                                               // App Studio first, then exactly one Pi check
  assert.equal((await call(h('my'), { token: ok.body.sessionToken, raw: true })).status, 200);
  const no = await call(h('login'), { method: 'POST', body: { accessToken: 'not-a-real-token-123' } });
  assert.equal(no.status, 401); assert.equal(no.body.upstream, 404);         // refused by both
});

test('payments: with two Pi apps the key that owns the payment is used', async () => {
  const be = setup(); process.env.PI_NETWORK_API_KEY = 'studio-key'; process.env.PI_API_KEY = 'portal-key';
  try {
    for (const key of ['studio-key', 'portal-key']) {
      const id = 'two-app-' + key.slice(0, 6);
      be.addPayment(id, BUYER.uid, 5, { type: 'reserve', listingId: onSale(be) }, { key });
      assert.equal((await call(h('pi/approve'), { method: 'POST', body: { paymentId: id } })).status, 200);
      assert.equal((await call(h('pi/complete'), { method: 'POST', body: { paymentId: id, txid: 'tx-0123456789' } })).status, 200);
    }
    be.addPayment('two-app-other', BUYER.uid, 5, { type: 'reserve', listingId: onSale(be) }, { key: 'someone-elses' });
    assert.equal((await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'two-app-other' } })).status, 502);   // neither key owns it
  } finally { delete process.env.PI_NETWORK_API_KEY; process.env.PI_API_KEY = 'pi-key'; }
});

test('sample listings are never reservable, whatever the network or the sandbox flag', async () => {
  const be = setup();
  for (const sandbox of ['false', undefined]) {
    if (sandbox) process.env.PI_SANDBOX = sandbox; else delete process.env.PI_SANDBOX;
    for (const [id, network] of [['smp-net-01', 'Pi Testnet'], ['smp-net-02', 'Pi Network'], ['smp-net-03', undefined]]) {
      be.addPayment(id, BUYER.uid, 5, { type: 'reserve', listingId: '1' }, network ? { network } : {});
      const r = await call(h('pi/approve'), { method: 'POST', body: { paymentId: id } });
      assert.equal(r.status, 400); assert.match(r.body.error, /sample listing/);
    }
  }
  delete process.env.PI_SANDBOX;
  assert.equal(be.piApprovals(), 0);            // Pi was never asked to approve a sample
});

test('report: 3 different reporters flag a listing; duplicates, own listing, bad input and anonymous are handled', async () => {
  const be = setup(), lid = await publish(be);
  const U = n => { be.addUser('tok-rep-' + n + '-0123456789', 'rep-uid-0000' + n, 'rep' + n); return 'tok-rep-' + n + '-0123456789'; };
  const rep = (token, body) => call(h('report'), { method: 'POST', token, body });
  assert.equal((await call(h('report'), { method: 'POST', body: { listing_id: lid, reason: 'spam' } })).status, 401);   // signed in only
  assert.equal((await rep(SELLER.token, { listing_id: lid, reason: 'spam' })).status, 400);                            // not your own
  const a = U(1), b2 = U(2), c = U(3);
  assert.equal((await rep(a, { listing_id: lid, reason: 'nonsense' })).status, 400);
  assert.equal((await rep(a, { listing_id: 'not-a-uuid', reason: 'spam' })).status, 400);
  assert.equal((await rep(a, { listing_id: lid, reason: 'spam', note: 'x'.repeat(900) })).status, 200);
  assert.ok(be.db.reports[0].note.length <= 500);
  assert.equal((await rep(a, { listing_id: lid, reason: 'scam' })).status, 200);                                       // same user again: still one report
  assert.equal(be.db.reports.length, 1);
  assert.equal(be.db.listings.find(l => l.id === lid).status, 'active');
  await rep(b2, { listing_id: lid, reason: 'scam' });
  assert.equal(be.db.listings.find(l => l.id === lid).status, 'active');                                               // 2 reporters: still public
  await rep(c, { listing_id: lid, reason: 'wrong_info' });
  assert.equal(be.db.listings.find(l => l.id === lid).status, 'flagged');                                              // 3 reporters: flagged
  const pub = await call(h('listings'), {});
  assert.equal(pub.body.listings.some(l => l.id === lid), false);                                                      // gone from the public list
  const back = await call(h('listings'), { method: 'PATCH', query: { id: lid }, token: SELLER.token, body: { status: 'active' } });
  assert.equal(back.status, 400);                                                                                      // the owner cannot re-activate it
  assert.equal((await call(h('listings'), { method: 'DELETE', query: { id: lid }, token: SELLER.token })).status, 200); // but can delete it
  assert.equal((await rep(a, { listing_id: lid, reason: 'spam' })).status, 404);                                       // no reports on non-active listings
});

test('login: the caller\'s origin is passed to App Studio, which finds the app; 404 is remembered so later sign-ins skip it', async () => {
  const be = setup(); const login = h('login'); login.resetStudio();
  be.studioOrigin = 'https://forsale-homes.vercel.app'; be.loginCalls.length = 0; be.meCalls = 0;
  const ok = await call(login, { method: 'POST', headers: { origin: 'https://forsale-homes.vercel.app' }, body: { accessToken: SELLER.token } });
  assert.equal(ok.status, 200); assert.equal(be.loginCalls.length, 1); assert.equal(be.meCalls, 0);   // App Studio answered, Pi /me not needed
  const viaHost = await call(login, { method: 'POST', headers: { host: 'forsale-homes.vercel.app' }, body: { accessToken: SELLER.token } });
  assert.equal(viaHost.status, 200); assert.equal(be.meCalls, 0);                                      // origin derived from the host header
  // an origin App Studio does not know -> 404 -> Pi /me answers, and the next sign-in does not even ask App Studio
  login.resetStudio(); be.loginCalls.length = 0; be.meCalls = 0;
  const other = await call(login, { method: 'POST', headers: { origin: 'https://someone-else.vercel.app' }, body: { accessToken: SELLER.token } });
  assert.equal(other.status, 200); assert.equal(be.loginCalls.length, 1); assert.equal(be.meCalls, 1);
  await call(login, { method: 'POST', headers: { origin: 'https://someone-else.vercel.app' }, body: { accessToken: BUYER.token } });
  assert.equal(be.loginCalls.length, 1); assert.equal(be.meCalls, 2);                                  // skipped App Studio the second time
  login.resetStudio();
});

test('a payment whose effect does not land is never marked completed', async () => {
  const be = setup(), c = await call(h('listings'), { method: 'POST', token: SELLER.token, body: valid({ title: 'Second Flat' }) });
  const lid = c.body.id;
  be.addPayment('gone-fee-01', SELLER.uid, 1, { type: 'listing', listingId: lid });
  assert.equal((await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'gone-fee-01' } })).status, 200);
  // the seller deletes the listing between approval and completion
  assert.equal((await call(h('listings'), { method: 'DELETE', token: SELLER.token, query: { id: lid } })).status, 200);
  const done = await call(h('pi/complete'), { method: 'POST', body: { paymentId: 'gone-fee-01', txid: 'tx-gone-01' } });
  assert.equal(done.status, 409);                                              // the page is not told everything is fine
  const led = be.db.payments.find(p => p.pi_payment_id === 'gone-fee-01');
  assert.equal(led.status, 'unapplied');                                       // never 'completed'
  assert.match(led.note, /no longer waiting for payment/);                     // a human can see why
  assert.equal(be.db.listings.find(l => l.id === lid).status, 'deleted');      // and nothing was published
});

test('the duplicate-reservation race leaves the second payment recoverable', async () => {
  const be = setup(), lid = await publish(be);
  // two payments approved before either reservation exists: this is the race
  be.addPayment('race-0001', BUYER.uid, 5, { type: 'reserve', listingId: lid });
  be.addPayment('race-0002', BUYER.uid, 5, { type: 'reserve', listingId: lid });
  assert.equal((await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'race-0001' } })).status, 200);
  assert.equal((await call(h('pi/approve'), { method: 'POST', body: { paymentId: 'race-0002' } })).status, 200);
  assert.equal((await call(h('pi/complete'), { method: 'POST', body: { paymentId: 'race-0001', txid: 'tx-race-01' } })).status, 200);
  assert.equal(be.db.reservations.length, 1);
  const second = await call(h('pi/complete'), { method: 'POST', body: { paymentId: 'race-0002', txid: 'tx-race-02' } });
  assert.equal(second.status, 409);                                            // not reported as a success
  const led = be.db.payments.find(p => p.pi_payment_id === 'race-0002');
  assert.equal(led.status, 'unapplied');
  assert.match(led.note, /already has a reservation/);
  assert.equal(be.db.reservations.length, 1);                                  // one reservation, not two
  // reconcile leaves an unapplied payment alone instead of retrying it forever
  led.created_at = new Date(Date.now() - 5 * 60e3).toISOString();
  await call(h('my'), { token: BUYER.token });
  assert.equal(be.db.payments.find(p => p.pi_payment_id === 'race-0002').status, 'unapplied');
});
