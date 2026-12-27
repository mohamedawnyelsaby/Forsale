// The owner's console in the page: its own view, one tab at a time, only for an admin, and a hostile company name
// stays text. Since T5 the console is #admin/<tab> rather than a section of the personal dashboard, so these tests
// open the view the way a person does - through the hash - and read what it renders.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { JSDOM: RawJSDOM } = require('jsdom');
// Every window this file opens, so the file can close them when it is done. A live jsdom window keeps the
// page's own timers (its connect timeout, its toast, its poll) ref'd, and those keep the test process alive
// after the last test has finished, so the run would never exit on its own.
const doms = [];
const JSDOM = function (...args) { const d = new RawJSDOM(...args); doms.push(d); return d; };
const closeDoms = () => { for (const d of doms) { try { d.window.close(); } catch (e) { /* already closed */ } } };;

const root = path.join(__dirname, '..');
const adminJs = fs.readFileSync(path.join(root, 'public/admin.js'), 'utf8');
// The console is its own file now, fetched by the page only for an admin. The test puts it on the page up front, so
// these tests still drive the console code the browser runs, just without waiting for a second request.
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8')
  .replace(/<script src="https:\/\/sdk[^>]*><\/script>/, '')
  .replace('</body>', '<script>' + adminJs + '</script></body>');
const wait = ms => new Promise(r => setTimeout(r, ms));

const NASTY = '<img src=x onerror="alert(1)">Co';

let review = [];
let flagged = [];
let incidentsFixture = null;   // null means the default two incidents below
function page(admin, companies) {
  return new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test/', beforeParse(w) {
    w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    w.Element.prototype.scrollIntoView = () => {}; w.Element.prototype.scrollTo = () => {}; w.scrollTo = () => {};
    w.matchMedia = () => ({ matches: false });
    w.__asked = [];
    w.fetch = async url => {
      w.__asked.push(String(url));
      const u = String(url);
      let body = {};
      if (u.includes('api/login')) body = { sessionToken: 'tok-0123456789abcdef', user: { uid: 'u1', username: 'tester' } };
      else if (u.includes('api/config')) body = { db: true, fee: 1, reserve: 5, prices: { 1: 650, 2: 480, 3: 120, 4: 250, 5: 720, 6: 90 }, sandbox: false };
      else if (u.includes('what=me')) body = { profile: { account_role: 'seller' }, admin, company: null, memberships: [] };
      else if (u.includes('what=listings')) body = { listings: [] };
      else if (u.includes('what=reservations')) body = { reservations: [] };
      else if (u.includes('what=admin-companies')) body = { migrated: true, companies };
      else if (u.includes('what=admin-review')) body = { listings: review };
      else if (u.includes('what=admin-flagged')) body = { listings: flagged };
      else if (u.includes('what=admin-payments')) body = { payments: [] };
      else if (u.includes('what=admin-overview')) body = { days: 14, totals: { accounts: 7, listings: 3, payments: 4, reservations: 2 }, payments_by_status: { completed: 3, refund_due: 1 }, reservations_by_status: { paid: 2 }, flagged_open: 1, refunds_due: 1, per_day: [{ day: '2026-12-14', accounts: 2, listings: 1 }],
        invariants: { checked_at: '2026-12-14T09:15:00Z', ok: false, total: 1, unavailable: 1, unavailable_checks: ['completed_listing_fee_still_pending'],
          checks: { reserved_without_one_paid_reservation: { count: 0, ids: [] }, paid_reservation_on_unreserved_listing: { count: 1, ids: ['res-9'] } } },
        incidents: incidentsFixture || { last_beacon_at: '2026-12-14T09:20:00Z', items: [{ kind: 'job', subject: 'expire', state: 'open', raised_count: 3, last_raised_at: '2026-12-14T00:00:00Z', note: 'overdue' },
                              { kind: 'invariant', subject: 'paid_reservation_on_unreserved_listing', state: 'acknowledged', raised_count: 1, last_raised_at: '2026-12-13T00:00:00Z', note: 'count=1' }], truncated: true },
        jobs: { available: true, stale: ['expire', 'reconcile'], never_ran: [], jobs: { expire: { last_ok_at: '2026-12-13T00:00:00Z', last_count: 2, stale: true, never_ran: false, last_error: null },
          reconcile: { state: 'unknown', stale: true, never_ran: false, last_ok_at: '2026-12-13T00:00:00Z' },
          alert: { state: 'ok', stale: false, never_ran: false, last_ok_at: null, last_count: 3 } } } };
      else if (u.includes('what=admin-funnel')) body = { days: ['2026-12-14'], names: ['view'], counts: { '2026-12-14': { view: 6 } }, total: 6 };
      if (u.includes('api/my') && String(w.__lastBody || '').includes('admin-incident-ack')) {
        incidentsFixture = { items: [{ kind: 'job', subject: 'expire', state: 'acknowledged', raised_count: 4, last_raised_at: '2026-12-14T00:00:00Z', rearm_after: '2026-12-14T15:00:00Z', note: 'overdue' }], truncated: false, last_beacon_at: '2026-12-14T09:20:00Z' };
      }
      return { status: 200, ok: true, json: async () => body, text: async () => JSON.stringify(body) };
    };
    w.Pi = { init() {}, authenticate: async () => ({ accessToken: 'pi-access-0123456789', user: { username: 'tester' } }), createPayment() {} };
  } }).window;
}

// The page's own entry point: the hash, exactly as a person arrives at the console.
const open = async (w, tab = 'overview') => { w.eval(`location.hash = '#admin/${tab}'`); await wait(500); };
const view = w => (w.document.querySelector('#adm') || { textContent: '' }).textContent;
const adminAsked = w => (w.__asked || []).filter(u => /what=admin-/.test(u));

test('the console is its own view, and the company list is on its own tab', async () => {
  const w = page(true, [{ uid: 'u-co', username: 'nile', name: 'Nile Realty', verified: false }]);
  await wait(150); await open(w, 'companies');
  const t = view(w);
  assert.match(t, /Owner console/, 'the view has its own title');
  assert.match(t, /Nile Realty/);
  assert.match(t, /Unverified/);
  assert.equal(w.document.querySelector('#adm').classList.contains('on'), true, 'and it is on screen');
  assert.equal(w.document.querySelector('#dash').classList.contains('on'), false, 'not inside the dashboard');
});

test('a non-admin never sees the console, and its data is never requested', async () => {
  const w = page(false, [{ uid: 'u-co', username: 'nile', name: 'Nile Realty', verified: false }]);
  await wait(150); await open(w, 'companies');
  const t = view(w);
  assert.doesNotMatch(t, /Nile Realty/);
  assert.equal(w.document.querySelector('#adm').classList.contains('on'), false, 'the view never opened');
  assert.deepEqual(adminAsked(w), [], 'and no admin endpoint was called');
});

test('a company name full of markup is shown as text, not parsed', async () => {
  const w = page(true, [{ uid: 'u-co', username: 'nile', name: NASTY, verified: true, verified_at: '2026-12-14T00:00:00Z' }]);
  await wait(150); await open(w, 'companies');
  const t = view(w);
  assert.ok(t.includes(NASTY), 'the name is visible, escaped');
  assert.equal(w.document.querySelectorAll('img[src="x"]').length, 0, 'no element was created from the name');
  assert.match(t, /Verified/);
});

test('both languages carry the admin strings', async () => {
  const w = page(true, []);
  const I = w.eval('I');
  for (const k of ['admTitle', 'admSub', 'admVerify', 'admUnverify', 'admConfirm', 'admNotePh', 'admNoMig']) {
    assert.ok(I.en[k] && I.ar[k], k + ' is in both languages');
  }
});

test('the photo review queue is rendered for an admin, with a note field and a clear button', async () => {
  review = [{ id: '55555555-5555-4555-8555-555555555555', title: 'Duplicated Flat', city: 'Cairo', price_pi: 100, owner_uid: 'u2', status: 'pending_payment', photos: [] }];
  const w = page(true, []);
  await wait(150); await open(w, 'reports');
  const d = w.document, t = view(w);
  assert.match(t, /Photos to review/, 'the section is there');
  assert.match(t, /Duplicated Flat/, 'with the flagged listing');
  assert.match(t, /also uploaded by another account/, 'and why it is here');
  const row = d.querySelector('#adm .rnote');
  assert.ok(row, 'a note field for the reason');
  assert.equal(row.dataset.rid, '55555555-5555-4555-8555-555555555555');
  const btn = [...d.querySelectorAll('#adm [data-aact="review"]')][0];
  assert.ok(btn, 'and a clear button');
  assert.equal(btn.textContent.trim(), 'Clear flag');

  // a reason shorter than 5 characters is refused in the page, before anything is sent
  let posted = 0;
  w.fetch = async (u, o) => { if (o && o.method === 'POST') posted++; return { ok: true, json: async () => ({ ok: true }), text: async () => '{}' }; };
  row.value = 'no';
  btn.click(); await wait(50);
  assert.equal(posted, 0, 'nothing was sent');
  assert.match(d.getElementById('toast').textContent, /checked/i, 'and the page says why');
  review = [];
});

test('a plain account sees no review section at all', async () => {
  review = [{ id: '55555555-5555-4555-8555-555555555555', title: 'Duplicated Flat', city: 'Cairo', price_pi: 100, owner_uid: 'u2', status: 'active', photos: [] }];
  const w = page(false, []);
  await wait(150); await open(w, 'reports');
  assert.doesNotMatch(view(w), /Photos to review/);
  review = [];
});

/* ---------- the view shell: tabs, laziness, routing ---------- */

test('opening the console asks for the open tab and nothing else', async () => {
  const w = page(true, []);
  await wait(150); await open(w, 'overview');
  assert.deepEqual(adminAsked(w), ['/api/my?what=admin-overview'], 'one request, not six');
});

test('a tab that was never opened costs nothing, and opening it asks once', async () => {
  const w = page(true, []);
  await wait(150); await open(w, 'overview');
  assert.equal(adminAsked(w).some(u => /admin-payments/.test(u)), false, 'the money tab was never opened');
  w.eval("location.hash = '#admin/money'");
  await wait(300);
  assert.equal(adminAsked(w).filter(u => /admin-payments/.test(u)).length, 1, 'opening it asked once');
  w.eval("location.hash = '#admin/overview'");
  await wait(300);
  assert.equal(adminAsked(w).filter(u => /admin-overview/.test(u)).length, 1, 'coming back is served from the cache');
});

test('the hash decides the tab, and an unknown one falls back to the overview', async () => {
  const w = page(true, []);
  await wait(150); await open(w, 'companies');
  const on = w.document.querySelector('#adm .chip.on');
  assert.equal(on.textContent.trim(), 'Companies');
  w.eval("location.hash = '#admin/nonsense'");
  await wait(300);
  assert.equal(w.document.querySelector('#adm .chip.on').textContent.trim(), 'Overview', 'an unknown tab opens the overview');
});

test('every tab is in the tab bar, in both languages', async () => {
  const w = page(true, []);
  await wait(150); await open(w, 'overview');
  const tabs = [...w.document.querySelectorAll('#adm [data-admtab]')].map(b => b.dataset.admtab);
  assert.deepEqual(tabs, ['overview', 'reports', 'money', 'users', 'companies', 'audit', 'funnel']);
  const I = w.eval('I');
  for (const k of ['admConsole', 'admTab_overview', 'admTab_reports', 'admTab_money', 'admTab_companies', 'admTab_funnel', 'admTab_users', 'admTab_audit', 'admNo']) {
    assert.ok(I.en[k] && I.ar[k], k + ' is in both languages');
  }
});

test('the console is reachable from the account sheet only for an admin', async () => {
  for (const admin of [true, false]) {
    const w = page(admin, []);
    await wait(150);
    // the sheet is the signed-in menu: it renders its rows from user and me.admin, which the page fills on sign-in
    w.eval(`user = { uid: 'u1', username: 'tester' }; A.token = 'tok'; me = { profile: { account_role: 'seller' }, admin: ${admin}, company: null, memberships: [] }`);
    w.eval('openAcc()');
    await wait(100);
    const entry = w.document.querySelector('#aAdmin');
    assert.equal(Boolean(entry), admin, admin ? 'an admin sees the way in' : 'a plain account does not');
  }
});

test('the overview is labelled counts, not a row of numbers without a key', async () => {
  const w = page(true, []);
  await wait(150); await open(w, 'overview');
  const t = view(w);
  assert.match(t, /The last 14 days/, 'the window is stated');
  for (const label of ['New accounts', 'New listings', 'Payments by status', 'Reservations by status', 'Flagged listings open', 'Refunds due', 'Per day']) {
    assert.ok(t.includes(label), 'the count is labelled: ' + label);
  }
  assert.doesNotMatch(t, /\d + \+ \d + \+ \d/, 'the unlabelled "a + b + c" row is gone');
  assert.match(t, /completed 3/, 'a payment status carries its own name');
});

test('a flagged listing is shown with its photos, its seller and every report, and no reporter', async () => {
  const NASTY_DESC = '<script>alert(1)</script> a flat that is not real';
  flagged = [{
    id: '44444444-4444-4444-8444-444444444444', title: NASTY, city: 'Cairo', price_pi: 10,
    description: NASTY_DESC, owner: 'seller-x',
    photos: ['https://storage.test/listing-photos/u-x/home.jpg', 'https://storage.test/listing-photos/u-x/home-t.jpg'],
    reports: [{ reason: 'scam', note: 'asked for money off-platform', created_at: '2026-12-14T00:00:00Z' }]
  }];
  const w = page(true, []);
  await wait(150); await open(w, 'reports');
  const d = w.document, t = view(w);
  assert.ok(t.includes('Nile') || t.includes('<img'), 'the row rendered');
  assert.equal(d.querySelectorAll('#adm img[src="x"]').length, 0, 'the hostile title made no element');
  assert.ok(t.includes(NASTY_DESC.slice(0, 20)), 'the description is shown as text');
  assert.equal(d.querySelectorAll('#adm script').length, 0, 'and its markup is not parsed');
  const imgs = [...d.querySelectorAll('#adm img')].map(i => i.getAttribute('src'));
  assert.deepEqual(imgs, ['https://storage.test/listing-photos/u-x/home.jpg', 'https://storage.test/listing-photos/u-x/home-t.jpg'], 'thumbnails come from our own storage');
  assert.match(t, /seller-x/, 'the seller is named');
  assert.match(t, /scam/, 'the reason is there');
  assert.match(t, /asked for money off-platform/, 'and the note');
  assert.doesNotMatch(t, /reporter/i, 'and never the reporter');

  // the listing opens inside the app, never in a new tab or another site
  const openBtn = [...d.querySelectorAll('#adm [data-aact="open"]')][0];
  assert.ok(openBtn, 'there is a way to open the listing');
  assert.equal(openBtn.getAttribute('target'), null);
  assert.equal(openBtn.dataset.lid, '44444444-4444-4444-8444-444444444444');
  // the page serves a listing it asks for, so opening it settles instead of retrying
  w.fetch = async u => {
    const b = String(u).includes('/api/listings?id=') ? { id: '44444444-4444-4444-8444-444444444444', title: 'Long', city: 'Cairo', type: 'apt', price_pi: 10, beds: 1, baths: 1, area: 50, description: '', amenities: [], photos: [], status: 'active', seller: 'seller-x', created_at: '2026-12-14T00:00:00Z' } : {};
    return { ok: true, json: async () => b, text: async () => JSON.stringify(b) };
  };
  openBtn.click(); await wait(200);
  assert.equal(w.location.hash, '#p44444444-4444-4444-8444-444444444444', 'the listing opens in the app');
  flagged = [];
});

test('a long description is truncated rather than printed whole', async () => {
  flagged = [{ id: '44444444-4444-4444-8444-444444444444', title: 'Long', city: 'Cairo', price_pi: 10, description: 'x'.repeat(400), owner: 'seller-x', photos: [], reports: [] }];
  const w = page(true, []);
  await wait(150); await open(w, 'reports');
  const t = view(w);
  assert.ok(t.includes('x'.repeat(140)), 'the start of the description is shown');
  assert.equal(t.includes('x'.repeat(200)), false, 'and not all of it');
  assert.match(t, /No reports recorded/, 'a listing with no report says so');
  flagged = [];
});

test('the users tab searches, opens one account, and offers suspend with a note', async () => {
  const w = page(true, []);
  await wait(150);
  const base = w.fetch;   // everything that is not the user search still answers as before
  w.fetch = async (u, o) => {
    const p = String(u);
    if (!p.includes('what=admin-users')) return base(u, o);
    let b = { results: [], min: 3 };
    if (p.includes('&q=nile')) b = { results: [{ uid: 'u-nile', username: 'niletrader', role: 'user', company_name: null, suspended: false }], min: 3 };
    else if (p.includes('&uid=u-nile')) b = {
      user: { uid: 'u-nile', username: 'niletrader', role: 'user', account_role: 'seller', company_name: null, joined: '2026-12-01T00:00:00Z', suspended: false, suspended_at: null, suspended_note: null },
      listings: { active: 2, hidden: 1 }, reservations: { paid: 1 }, payments: { completed: 3 }, reports: { scam: 2 }
    };
    return { ok: true, json: async () => b, text: async () => JSON.stringify(b) };
  };
  await open(w, 'users');
  const d = w.document;
  assert.match(view(w), /Type at least 3 letters/, 'an empty search says what it needs');
  d.querySelector('#admUserQ').value = 'nile';
  d.querySelector('[data-aact="user-search"]').click();
  await wait(200);
  assert.match(view(w), /niletrader/, 'the result appears');
  d.querySelector('[data-admuser]').click();
  await wait(200);
  const t = view(w);
  assert.match(t, /Listings by status/, 'the counts are labelled');
  assert.match(t, /active 2/, 'with their numbers');
  assert.match(t, /scam 2/, 'including reports against their listings');
  assert.doesNotMatch(t, /payer_address|wallet/i, 'and no wallet address');
  const suspend = d.querySelector('#adm [data-aact="suspend"]');
  assert.ok(suspend, 'a suspend button is offered');
  // a reason is required before anything is sent
  let posted = 0;
  const before = w.fetch;
  w.fetch = async (u, o) => { if (o && o.method === 'POST') posted++; return before(u, o); };
  suspend.click(); await wait(80);
  assert.equal(posted, 0, 'nothing was sent without a reason');
  assert.match(d.getElementById('toast').textContent, /reason|reviewed|note/i, 'and the page says why');
});

test('the audit tab reads the log, pages with the cursor the server gave it, and offers no edit', async () => {
  const w = page(true, []);
  await wait(150);
  const base = w.fetch;
  const row = (i) => ({ id: `00000000-0000-4000-8000-00000000000${i}`, admin: 'owner', action: 'payment-refunded', target: 'pay-' + i, target_kind: null, target_label: 'pay-' + i, note: 'sent back ' + i, created_at: '2026-12-14T00:00:00Z' });
  w.fetch = async (u, o) => {
    const p = String(u);
    if (!p.includes('what=admin-audit')) return base(u, o);
    const b = p.includes('cursor=')
      ? { rows: [row(3)], next: null }
      : { rows: [row(1), row(2)], next: 'eyJjIjoiMjAyNi0xMi0xNCIsImkiOiJ4In0' };
    return { ok: true, json: async () => b, text: async () => JSON.stringify(b) };
  };
  await open(w, 'audit');
  const d = w.document;
  let t = view(w);
  assert.match(t, /refund recorded/, 'the action is a human label, not a raw key');
  assert.match(t, /sent back 1/, 'with its note');
  assert.doesNotMatch(t, /edit|delete/i, 'there is no edit or delete anywhere in the log');
  const more = d.querySelector('#adm [data-aact="audit-more"]');
  assert.ok(more, 'a load-more control while there is more');
  assert.equal(more.dataset.cursor, 'eyJjIjoiMjAyNi0xMi0xNCIsImkiOiJ4In0', 'the page hands back exactly the cursor it was given');
  more.click(); await wait(200);
  t = view(w);
  assert.match(t, /sent back 1/); assert.match(t, /sent back 3/, 'the next page is appended');
  assert.equal(d.querySelector('#adm [data-aact="audit-more"]'), null, 'and the control goes away at the end');
});

test('hostile text is text in every tab that carries it', async () => {
  const EVIL = '<img src=x onerror="alert(1)">';
  flagged = [{ id: '44444444-4444-4444-8444-444444444444', title: EVIL, city: EVIL, price_pi: 1, description: EVIL, owner: EVIL, photos: [], reports: [{ reason: 'scam', note: EVIL, created_at: '2026-12-14T00:00:00Z' }] }];
  const w = page(true, [{ uid: 'u-co', username: EVIL, name: EVIL, verified: false }]);
  await wait(150);
  const base = w.fetch;
  w.fetch = async (u, o) => {
    const p = String(u);
    if (!p.includes('what=admin-users') && !p.includes('what=admin-audit')) return base(u, o);
    const b = p.includes('what=admin-audit')
      ? { rows: [{ id: '00000000-0000-4000-8000-000000000001', admin: EVIL, action: 'payment-refunded', target: 'pay-1', target_kind: null, target_label: EVIL, note: EVIL, created_at: '2026-12-14T00:00:00Z' }], next: null }
      : { results: [{ uid: 'u-x', username: EVIL, role: 'user', company_name: EVIL, suspended: false }], min: 3 };
    return { ok: true, json: async () => b, text: async () => JSON.stringify(b) };
  };
  for (const tab of ['reports', 'companies', 'users', 'audit']) {
    w.eval(`location.hash = '#admin/${tab}'`); await wait(250);
    if (tab === 'users') {
      // the users tab shows results once there is a search, and a person types one: the console is its own file now,
      // so its state is not the page's to set from outside
      const i = w.document.getElementById('admUserQ');
      i.value = 'nile';
      w.document.querySelector('#adm [data-aact="user-search"]').click();
      await wait(250);
    }
    const d = w.document;
    assert.equal(d.querySelectorAll('#adm img[src="x"]').length, 0, tab + ' parsed markup from user text');
    assert.equal(d.querySelectorAll('#adm script').length, 0, tab + ' ran script from user text');
    assert.ok(view(w).includes(EVIL), tab + ' did not show the text at all');
  }
  flagged = [];
});

test('the console fits a 380px phone: the tab bar wraps and nothing is fixed wider than the screen', async () => {
  const src = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  assert.match(src, /\.chips\{display:flex;gap:8px;flex-wrap:wrap\}/, 'the tab bar wraps rather than scrolling sideways');
  // no rule in the console sets a width wider than a 380px phone
  // a declaration, not a media condition: (min-width:1500px) is a viewport query and not a fixed width
  const wide = [...src.matchAll(/(?<!\()min-width\s*:\s*(\d{3,})px/g)].map(m => Number(m[1])).filter(n => n > 380);
  assert.deepEqual(wide, [], 'nothing demands more than 380px');
  const w = page(true, []);
  await wait(150); await open(w, 'overview');
  const el = w.document.querySelector('#adm');
  assert.ok(el, 'the view exists');
  assert.equal(el.getAttribute('style'), null, 'it carries no inline width');
});

test('the console is not in the page: it is a file of its own, fetched only when an admin opens it', () => {
  const src = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  // B8: nobody who is not an admin downloads the console. Its code and its endpoints are in public/admin.js, and the
  // page only ever mentions the file it will fetch.
  assert.doesNotMatch(src, /what=admin-users/, 'the console code is still in the page');
  assert.doesNotMatch(src, /function admShell\(/, 'the console shell is still in the page');
  const load = /s\.src\s*=\s*'([^']+)'/.exec(src);
  assert.ok(load, 'the page no longer fetches the console at all');
  assert.equal(load[1], '/admin.js');
  assert.ok(fs.existsSync(path.join(root, 'public', load[1])), 'the file the page asks for exists');
  assert.match(adminJs, /what=admin-users/, 'and the console code really is in it');
  assert.match(src, /if\(me&&me\.profile&&!me\.admin\)/, 'a known non-admin is refused without downloading anything');
});

test('the overview shows the money checks and the job heartbeat, not just counts', async () => {
  // Both were computed and returned before this test: the console rendered neither, so a violation and a stopped cron
  // were invisible in the place the owner actually works.
  const w = page(true, []);
  await wait(150); await open(w, 'overview');
  const t = view(w);

  assert.match(t, /paid reservation on unreserved listing/, 'the violated check is shown');
  assert.match(t, /res-9/, 'with the id to look at');
  assert.match(t, /completed listing fee still pending/, 'and the check that could not run is shown too');
  assert.match(t, /could not run/, 'named as unavailable, not as zero');
  assert.match(t, /expire/, 'the job heartbeat is shown');
  assert.match(t, /stale/, 'and a stale job says so');
});

test('the overview lists the incidents that are open, and says when the list is cut short', async () => {
  const w = page(true, []);
  await wait(150); await open(w, 'overview');
  const t = view(w);
  assert.match(t, /Open incidents/, 'the block has a name');
  assert.match(t, /job · expire/, 'the failing job is named');
  assert.match(t, /invariant · paid_reservation_on_unreserved_listing/, 'and so is the broken invariant');
  assert.match(t, /acknowledged, still open/, 'an acknowledgement is not a repair, and the label says so');
  assert.match(t, /×3/, 'a repeat says how many times');
  assert.match(t, /cut at 100/, 'a truncated list says so instead of reading as complete');
});

test('the overview says when the checks were computed, and re-asks when the page comes back', async () => {
  const w = page(true, []);
  await wait(150); await open(w, 'overview');
  const t = view(w);
  assert.match(t, /checks computed/, 'a number with no time on it is a claim about now');
  // Rendered in the reader's timezone, so the expectation is computed the same way rather than hard-coded to UTC.
  const expectStamp = new Date('2026-12-14T09:15:00Z').toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  assert.ok(t.includes(expectStamp), 'the time the server sent, in local time: ' + expectStamp);

  // A tab left open overnight looked exactly like a current one: the cache answered for ever.
  const before = adminAsked(w).filter(u => /admin-overview/.test(u)).length;
  w.document.dispatchEvent(new w.Event('visibilitychange'));
  await wait(400);
  const after = adminAsked(w).filter(u => /admin-overview/.test(u)).length;
  assert.equal(after, before + 1, 'coming back asks the server again');
});

test('a job whose run log could not be read says so, instead of showing a tick or Invalid Date', async () => {
  const w = page(true, []);
  await wait(150); await open(w, 'overview');
  const t = view(w);
  // The page language comes from the document, which earlier tests in this file switch to Arabic, so either label
  // counts: what matters is that the gap is stated in the reader's language rather than shown as a tick.
  const labels = ['could not be read - the run log did not answer', 'تعذّرت قراءته'];
  assert.ok(labels.some(l => t.includes(l)), 'the console states the gap: ' + t.slice(t.indexOf('Heartbeats') >= 0 ? t.indexOf('Heartbeats') : 0));
  assert.match(t, /reconcile/, 'and the job is still named');
  assert.doesNotMatch(t, /Invalid Date/, 'and nothing renders a date it never received');
  assert.match(t, /no run recorded|لا تشغيل مسجّل/, 'a job with no date says so: ' + t.slice(-300));
});

test('D1: the heartbeat is shown whether or not an incident is open', async () => {
  // The heartbeat used to render only inside the empty-list branch, so it vanished on every database where something
  // was already wrong - the state the owner is most likely to be in when he runs the hand test, and the only thing
  // that makes its refresh step provable.
  const w = page(true, []);
  await wait(150); await open(w, 'overview');
  const t = view(w);
  assert.match(t, /job · expire/, 'an incident is open in this fixture');
  assert.match(t, /The beacon last answered at|آخر إجابة من البيكون في/, 'and the heartbeat is still on the page: ' + t.slice(0, 400));
  assert.match(t, /2026-12-14/, 'with its time');
});

test('an empty incident list is an empty table, not a statement that nothing is wrong', async () => {
  // The page that said "Nothing is wrong right now" beside a red bar over a cron that never ran.
  incidentsFixture = { items: [], truncated: false, last_beacon_at: '2026-12-14T09:20:00Z' };
  try {
    const w = page(true, []);
    await wait(150);
    await open(w, 'overview');
    const t = view(w);
    assert.doesNotMatch(t, /Nothing is wrong right now/);
    assert.match(t, /No incident is recorded|لا يوجد بلاغ مسجّل/, 'it says what the list is, not what the world is: ' + t.slice(0, 300));
    assert.match(t, /The beacon last answered at|آخر إجابة من البيكون في/, 'and it carries the age: a fresh empty list and a stale one are different facts');
    assert.doesNotMatch(t, /No beacon has answered since/, 'this database has answered');
  } finally { incidentsFixture = null; }
});

test('the open incident carries an acknowledge button, and pressing it posts the acknowledgement', async () => {
  const w = page(true, []);
  await wait(150); await open(w, 'overview');
  const btn = w.document.querySelector('#adm [data-act="ackIncident"]');
  assert.ok(btn, 'the open incident has a button');
  assert.equal(btn.dataset.kind, 'job');
  assert.equal(btn.dataset.subject, 'expire');
  const before = (w.__asked || []).length;
  btn.click();
  await wait(300);
  const posted = (w.__asked || []).slice(before).join(' ');
  assert.match(posted, /api\/my/, 'it talks to the app');
  assert.match(w.document.querySelector('#adm').textContent, /acknowledged, still open|مُطّلع عليه/, 'and the row reads as acknowledged afterwards');
});

test('H3: nothing promises a notice, because nothing sends one', () => {
  // The acknowledged row read "no repeat notice until <time>". Nothing in this app sends a notice - the beacon's
  // constraints forbid email, push, bots and pagers - so that sentence promised a message that could never arrive,
  // and an owner who trusted it would wait instead of opening the app.
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.doesNotMatch(html, /no repeat notice/i, 'the English label must not promise a message');
  assert.doesNotMatch(html, /لا تنبيه متكرر/, 'and neither must the Arabic one');
  assert.match(html, /incQuietUntil:'acknowledgement ends'/);
  assert.match(html, /incQuietUntil:'ينتهي الاطّلاع في'/);
});

// Close every window this file opened once its tests are done, so no page timer outlives the run.
test.after(closeDoms);
