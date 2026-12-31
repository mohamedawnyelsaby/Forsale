const db = require('./_db');
const log = require('./_log');
const { wrap, httpErr, enc } = require('./_util');
const { issue, secret } = require('./_session');
const { DEMO_UIDS } = require('./_own');
const { PI } = require('./_pi');
const { limit } = require('./_limit');
const { ipKey } = require('./_util');
const APP_STUDIO_LOGIN = 'https://backend.appstudio-u7cm9zhmha0ruwv8.piappengine.com/pi/auth/v1/login';

// Two kinds of Pi apps use this backend, so there are two ways to validate the Pi accessToken (one exchange per sign-in, in this order):
// 1. App Studio app: App Studio checks the token against the Pi Platform and returns the verified identity.
// 2. Developer Portal app (and Sandbox): the Pi Platform's own /v2/me, which is what Pi documents for those apps.
// Either way we ignore any uid/username the browser sends and issue our own session from the verified result.
// App Studio looks the app up from the page's origin (its own sample apps call it from the browser), so we pass the caller's
// origin along. If it still answers 404 (app unknown to it), skip it for 10 minutes so sign-in goes straight to Pi's /v2/me.
let studioSkipUntil = 0;
async function viaAppStudio(accessToken, origin) {
  if (Date.now() < studioSkipUntil) return { status: 404, why: 'skipped: App Studio did not know this app a moment ago' };
  try {
    const headers = { 'Content-Type': 'application/json', ...(origin ? { Origin: origin, Referer: origin + '/' } : {}) };
    const r = await fetch(APP_STUDIO_LOGIN, { method: 'POST', headers, body: JSON.stringify({ accessToken }), signal: AbortSignal.timeout(8000) });
    if (r.status === 404) studioSkipUntil = Date.now() + 10 * 60e3;
    if (!r.ok) return { status: r.status, why: (await r.text().catch(() => '')).split(accessToken).join('[token]').slice(0, 200) };
    const u = (await r.json().catch(e => { log.warn('read_failed', { where: 'login', error: String((e && e.message) || e).slice(0, 120) }); return null; }) || {}).user;
    return u && u.uid ? { user: { uid: String(u.uid), username: String(u.username || '') } } : { status: 200, why: 'no user in reply' };
  } catch (e) { return { status: 0, why: 'unreachable' }; }
}
async function viaPi(accessToken) {
  try {
    const r = await fetch(`${PI}/me`, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    const u = await r.json().catch(e => { log.warn('read_failed', { where: 'login', error: String((e && e.message) || e).slice(0, 120) }); return null; });
    return u && u.uid ? { uid: String(u.uid), username: String(u.username || '') } : null;
  } catch (e) { return null; }
}

const originOf = req => {
  const h = (req && req.headers) || {}, o = String(h.origin || '');
  if (/^https:\/\/[\w.-]{3,100}$/.test(o)) return o;
  return /^[\w.-]{3,100}$/.test(String(h.host || '')) ? `https://${h.host}` : '';
};

/* ---------- the preview-only demo entry ----------
   He needs to walk the three dashboards on his phone, and Pi sign-in does not work on a preview deployment
   (the Pi keys are Production-only, and Pi requires its own SDK anyway). So a preview build can hand out a
   fixture session. It is keyed to VERCEL_ENV, which Vercel sets to "preview" on preview deployments and to
   "production" on production ones: anywhere else - production, a laptop, a test - this branch refuses before it
   looks at the request, so the deployed app never offers another way in. */
const DEMO_ACCOUNTS = {
  buyer: { uid: DEMO_UIDS[0], username: DEMO_UIDS[0], role: 'buyer' },
  seller: { uid: DEMO_UIDS[1], username: DEMO_UIDS[1], role: 'seller' },
  company: { uid: DEMO_UIDS[2], username: DEMO_UIDS[2], role: 'company', company_name: 'Demo Realty' }
};
const DEMO_MEMBER = { uid: DEMO_UIDS[3], username: DEMO_UIDS[3], role: 'seller' };
// Every demo listing is deliberately NOT active: the preview and production share one database, and a fixture
// listing that showed up in the public list could be reserved for real Pi by a stranger. Hidden, sold and
// awaiting-payment still fill the dashboards, and none of them is reachable from the public list.
const L = (id, owner, posted, company, title, city, type, price, beds, baths, area, status) =>
  ({ id, owner_uid: owner, posted_by: posted, company_uid: company, title, city, type, price_pi: price, beds, baths, area, status, description: '' });
const DEMO_LISTINGS = [
  L('d0000000-0000-4000-8000-000000000001', 'demo_seller', 'demo_seller', null, 'Nile View Residence', 'Cairo, Egypt', 'apt', 120, 3, 2, 180, 'hidden'),
  L('d0000000-0000-4000-8000-000000000002', 'demo_company', 'demo_agent', 'demo_company', 'Palm Villa, New Cairo', 'Cairo, Egypt', 'villa', 480, 5, 4, 420, 'sold'),
  L('d0000000-0000-4000-8000-000000000003', 'demo_company', 'demo_agent', 'demo_company', 'Alexandria Corniche Flat', 'Alexandria, Egypt', 'apt', 95, 2, 1, 110, 'pending_payment'),
  L('d0000000-0000-4000-8000-000000000004', 'demo_seller', 'demo_seller', null, 'Sheikh Zayed Office Floor', 'Giza, Egypt', 'com', 720, 0, 2, 340, 'sold')
];

// Preview deployments share one database unless someone separates them. When the owner sets
// PROD_DATABASE_URL_FINGERPRINT (a distinctive fragment of the production connection string), demo mode refuses
// to run on a database that matches it, so a preview can never seed fixtures into production data.
const pointsAtProduction = () => {
  const fingerprint = String(process.env.PROD_DATABASE_URL_FINGERPRINT || '').trim();
  const url = String(process.env.DATABASE_URL || '');
  return Boolean(fingerprint) && Boolean(url) && url.includes(fingerprint);
};
const demoEnabled = () => process.env.VERCEL_ENV === 'preview' && !pointsAtProduction();

async function seedDemo() {
  const upsert = (table, body) => db.rest('POST', table, { body, prefer: 'resolution=merge-duplicates' });
  for (const a of [...Object.values(DEMO_ACCOUNTS), DEMO_MEMBER]) {
    await upsert('profiles', { pi_uid: a.uid, username: a.username, account_role: a.role, ...(a.company_name ? { company_name: a.company_name } : {}) });
  }
  await upsert('company_members', { company_uid: 'demo_company', member_uid: 'demo_agent', role: 'member' });
  for (const l of DEMO_LISTINGS) await upsert('listings', l);
  await upsert('payments', { pi_payment_id: 'demo_payment_1', uid: 'demo_buyer', kind: 'reservation', listing_ref: DEMO_LISTINGS[0].id, amount: 5, status: 'completed' });
  await upsert('reservations', { id: 'd0000000-0000-4000-8000-000000000011', listing_id: DEMO_LISTINGS[0].id, buyer_uid: 'demo_buyer', payment_id: 'demo_payment_1', status: 'paid' });
}

const handler = wrap(async (req, res) => {
  if (req.method !== 'POST') throw httpErr(405, 'POST only');
  if (!secret()) throw httpErr(503, 'server session secret is not configured');
  res.setHeader('Cache-Control', 'no-store');

  const demo = req.body && req.body.demo;
  if (demo !== undefined) {
    // preview only. In production this is a 404 before anything else happens.
    if (!demoEnabled()) throw httpErr(404, 'not found');
    const account = DEMO_ACCOUNTS[String(demo)];
    if (!account) throw httpErr(400, 'unknown demo account');
    if (!db.configured()) throw httpErr(503, 'database not configured');
    await seedDemo().catch(e => log.warn('write_failed', { where: 'login', error: String((e && e.message) || e).slice(0, 120) }));
    const user = { uid: account.uid, username: account.username };
    return res.json({ sessionToken: issue(user), user, demo: true });
  }

  // 20 sign-in attempts per 10 minutes per IP. Before the token is checked, so a flood cannot cost two
  // upstream calls per request. The demo branch above is preview-only and never counts.
  const ip = String((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim() || 'unknown';
  if (!(await limit('login:' + ipKey(ip), 20, 600, { failClosed: true }))) throw httpErr(429, 'too many sign-in attempts, try again later');

  const accessToken = req.body && req.body.accessToken;
  if (typeof accessToken !== 'string' || !/^\S{10,4000}$/.test(accessToken)) throw httpErr(400, 'invalid accessToken');
  const studio = await viaAppStudio(accessToken, originOf(req));
  const user = studio.user || await viaPi(accessToken);
  if (!user) {
    console.error('[login] token refused by App Studio and by Pi:', studio.status, studio.why);   // never the token itself
    return res.status(401).json({ error: 'invalid session', upstream: studio.status });
  }
  if (db.configured()) {
    // A deleted account stays deleted: its row was anonymised, and signing in again must not put the name back on
    // it or hand out a session that every other route will refuse.
    const known = await db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(user.uid)}&select=deleted_at` }).catch(() => null);
    if (known && known[0] && known[0].deleted_at) throw httpErr(403, 'this account was deleted');
    if (!known) {
      // null is not "no row": it is "we could not ask". The upsert below puts a username back on a row that carries
      // one, so writing after a failed read is how a deleted account comes back during a database blip. The write
      // happens only when the read answered, and an unanswered read is one line (never the uid, never the username).
      log.warn('profile_read_failed', { where: 'login' });
    } else {
      // A failure here used to vanish: the person is signed in with a valid session and no profile row, and nothing
      // anywhere said so, so the next symptom was a dashboard that could not find them and a role that could not be
      // granted. Sign-in still succeeds - a profile write is not worth refusing someone entry over - but the failure is
      // now one structured line. Only the database's own code is recorded: a Postgres error message can quote the row it
      // choked on, and that row is a person's uid and username.
      await db.rest('POST', 'profiles', { body: { pi_uid: user.uid, username: user.username, last_seen: new Date().toISOString() }, prefer: 'resolution=merge-duplicates' })
        .catch(e => log.warn('profile_write_failed', { code: String((e && e.code) || ''), status: Number((e && e.status) || 0) || undefined }));
    }
  }
  res.json({ sessionToken: issue(user), user });
});
handler.resetStudio = () => { studioSkipUntil = 0; };   // used by the tests
handler.demoEnabled = demoEnabled;                      // used by the tests
handler.pointsAtProduction = pointsAtProduction;        // used by the tests
handler.DEMO_ACCOUNTS = DEMO_ACCOUNTS;
module.exports = handler;
