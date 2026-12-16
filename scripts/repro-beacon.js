#!/usr/bin/env node
// Walk the owner's exact path through the DEPLOYED page and print what happens.
//
// The one thing nobody can do from here is sign in as him. This runs the bytes the server is actually serving - the
// deployed index.html and the deployed beacon.js - in jsdom, with Pi and the network stubbed, and prints every step:
// whether the arm function exists, what the token is, which URL was fetched with which headers, what came back, and
// whether the bar is still hidden afterwards.
//
// Usage: node scripts/repro-beacon.js [url]
const { JSDOM } = require('jsdom');

const BASE = String(process.argv[2] || process.env.LIVE_URL || 'https://forsale-homes.vercel.app').replace(/\/$/, '');

async function text(path) {
  const r = await fetch(BASE + path, { headers: { 'cache-control': 'no-cache' } });
  if (!r.ok) throw new Error(path + ' answered ' + r.status);
  return r.text();
}

const log = (...a) => console.log(...a);
const bar = w => {
  const el = w.document.getElementById('beacon');
  if (!el) return 'no #beacon element';
  return 'hidden=' + el.hasAttribute('hidden') + ' state=' + (el.getAttribute('data-state') || 'none')
    + ' text="' + ((el.querySelector('.beacon-text') || {}).textContent || '') + '"';
};

(async () => {
  const html = await text('/index.html');
  const js = await text('/beacon.js');
  const stamp = (/<meta name="forsale-build" content="([^"]*)"/.exec(html) || [])[1] || 'none';
  log('deployed page: ' + BASE + '  build stamp: ' + stamp + '  (' + html.length + ' bytes)');
  log('deployed beacon.js: ' + js.length + ' bytes');

  const calls = [];
  let status = 200;
  const dom = new JSDOM(html, {
    url: BASE + '/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(w) {
      w.localStorage.setItem('fs-auth', '1');          // he arrives signed in, the silent-restore path
      w.fetch = async (url, opts = {}) => {
        const u = String(url);
        const h = opts.headers || {};
        const auth = h.Authorization || h.authorization || '';
        calls.push({ u, auth: auth ? 'Bearer …' + String(auth).slice(-6) : 'none' });
        if (u.includes('/api/health?beacon=1')) {
          const nonce = (u.match(/nonce=([^&]+)/) || [])[1] || '';
          if (status !== 200) return { status, ok: false, json: async () => ({ error: 'stub ' + status }) };
          return { status: 200, ok: true, json: async () => ({ ok: true, schema_version: 1, nonce: decodeURIComponent(nonce), checks: { db: 'ok', jobs: 'ok', invariants: 'ok' }, incidents: { raised: 0, resolved: 0, failed: 0 } }) };
        }
        let body = {};
        if (u.includes('/api/config')) body = { db: true, fee: 1, reserve: 5, prices: {}, sandbox: false };
        else if (u.includes('/api/login')) body = { sessionToken: 'tok-owner-0123456789', user: { uid: 'u-owner', username: 'owner' } };
        else if (u.includes('what=me')) body = { profile: { role: 'admin' }, admin: true, company: null, memberships: [] };
        else if (u.includes('/api/')) body = { listings: [], reservations: [] };
        return { status: 200, ok: true, json: async () => body, text: async () => JSON.stringify(body) };
      };
      w.Pi = { init() {}, authenticate: async () => ({ accessToken: 'pi-access-0123456789' }), createPayment() {} };
      w.console.warn = (...a) => log('   console.warn:', ...a.map(x => (x && x.message) || x));
    }
  });
  const w = dom.window;
  const settle = ms => new Promise(r => setTimeout(r, ms));

  // jsdom does not fetch a <script src>, so the deployed script is injected as the tag would have loaded it.
  w.eval(js);
  await settle(400);
  log('\n1. after load (fs-auth set, before any sign-in)');
  log('   ForsaleBeaconArm: ' + typeof w.ForsaleBeaconArm + '   ForsaleToken: ' + (typeof w.ForsaleToken === 'function' ? w.ForsaleToken() : typeof w.ForsaleToken));
  log('   bar: ' + bar(w));
  log('   calls: ' + (calls.length ? calls.map(c => c.u + ' [' + c.auth + ']').join(', ') : 'none yet'));

  // the silent restore the page runs itself: if(ST.get('fs-auth')==='1')connect(true)
  await settle(600);
  log('\n2. after the silent restore (connect(true) from the page itself)');
  log('   ForsaleToken: ' + (typeof w.ForsaleToken === 'function' ? w.ForsaleToken() : 'undefined'));
  log('   bar: ' + bar(w));
  for (const c of calls.filter(c => c.u.includes('health?beacon=1'))) log('   beacon fetch: ' + c.u + ' [' + c.auth + '] -> ' + status);
  log('   __beaconArmFailed: ' + (w.__beaconArmFailed || 'not set'));

  log('\n3. sign out');
  try { w.signOut(); } catch (e) { log('   signOut threw: ' + e.message); }
  await settle(200);
  log('   bar: ' + bar(w));
  log('   ForsaleToken: ' + (typeof w.ForsaleToken === 'function' ? String(w.ForsaleToken()) : 'undefined'));

  calls.length = 0;
  log('\n4. fresh sign-in (connect(false))');
  try { await w.connect(false); } catch (e) { log('   connect threw: ' + e.message); }
  await settle(400);
  log('   bar: ' + bar(w));
  log('   __beaconArmFailed: ' + (w.__beaconArmFailed || 'not set'));
  for (const c of calls) log('   call: ' + c.u + ' [' + c.auth + ']');

  log('\n5. the same page with a 404 from the endpoint (a signed-in non-owner)');
  status = 404; calls.length = 0;
  try { await w.connect(false); } catch (e) { log('   connect threw: ' + e.message); }
  await settle(400);
  log('   bar: ' + bar(w));

  log('\n6. the same page with a 503 (the server answered badly)');
  status = 503; calls.length = 0;
  try { await w.connect(false); } catch (e) { log('   connect threw: ' + e.message); }
  await settle(400);
  log('   bar: ' + bar(w));
  process.exit(0);
})().catch(e => { console.error('repro failed:', (e && e.message) || e); process.exit(1); });
