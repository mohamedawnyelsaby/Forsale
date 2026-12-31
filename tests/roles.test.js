// Roles and the rule that decides who may change a listing.
//
// Two layers are tested: the rule itself (_own.canManage, pure) and the routes that enforce it (listings, me,
// company) against an in-memory fake of the data layer. The point of the route tests is that a browser asking
// nicely, or a member of a different company, cannot get past it.
const test = require('node:test')
const statusWrite = require('./helpers/status-write.js'), assert = require('node:assert/strict');

process.env.SESSION_SECRET = 'test-secret-for-roles';
const { canManage, companyOf, ROLES } = require('../api/_own.js');
const { issue } = require('../api/_session.js');
const { translate } = require('../api/_pg.js');

const U = { owner: 'u-owner', member: 'u-member', stranger: 'u-stranger', other: 'u-other', company: 'u-company' };
const bearer = uid => 'Bearer ' + issue({ uid, username: uid.replace('u-', '') });

/* ---------- an in-memory stand-in for api/_db.js ---------- */
const PK = { profiles: ['pi_uid'], company_members: ['company_uid', 'member_uid'], listings: ['id'], reservations: ['id'], payments: ['pi_payment_id'] };

function fake(tables) {
  const calls = [];
  const match = (row, filters) => filters.every(([col, op, val]) => {
    const v = row[col];
    if (op === 'eq') return String(v) === String(val);
    if (op === 'neq') return String(v) !== String(val);
    if (op === 'gte') return v != null && String(v) >= String(val);
    if (op === 'in') return val.includes(String(v));
    if (op === 'not.in') return !val.includes(String(v));
    throw new Error('fake db: unsupported op ' + op);
  });
  const rest = async (method, table, { query = '', body, prefer } = {}) => {
    calls.push({ method, table, query, body, prefer });
    const rows = tables[table] || (tables[table] = []);
    const qs = new URLSearchParams(query || '');
    const filters = [];
    for (const [k, v] of qs) {
      if (['select', 'order', 'limit', 'on_conflict'].includes(k)) continue;
      const neg = v.startsWith('not.'), i = v.indexOf('.', neg ? 4 : 0);
      const op = (neg ? 'not.' : '') + v.slice(neg ? 4 : 0, i), val = v.slice(i + 1);
      if (op === 'in') { const m = /^\((.*)\)$/.exec(val); filters.push([k, 'in', m[1] ? m[1].split(',') : []]); }
      else filters.push([k, op, val]);
    }
    const rep = String(prefer || '').includes('return=representation');
    if (method === 'GET') {
      let out = rows.filter(r => match(r, filters));
      const lim = qs.get('limit');
      return lim ? out.slice(0, Number(lim)) : out;
    }
    if (method === 'POST') {
      if (String(prefer || '').includes('merge-duplicates')) {
        const ex = rows.find(r => String(r.pi_uid) === String(body.pi_uid));
        if (ex) { Object.assign(ex, body); return rep ? [ex] : undefined; }
      }
      // a bare "on conflict do nothing" swallows any duplicate the primary key would reject
      const pk = PK[table] || [];
      if (String(prefer || '').includes('ignore-duplicates') && pk.length && rows.some(r => pk.every(c => String(r[c]) === String(body[c])))) return undefined;
      const row = { ...body };
      rows.push(row);
      return rep ? [row] : undefined;
    }
    if (method === 'PATCH') {
      const out = rows.filter(r => match(r, filters));
      out.forEach(r => Object.assign(r, body));
      return rep ? out : undefined;
    }
    if (method === 'DELETE') { tables[table] = rows.filter(r => !match(r, filters)); return undefined; }
    throw new Error('fake db: unsupported method ' + method);
  };
  // the public list reads through db.raw (api/_search.js); answer it from the same tables
  const raw = async (sql, values) => {
    const guarded = statusWrite(tables)(sql, values);
    if (guarded) return guarded;
    // Issue 8: the daily listing cap is the shared atomic counter now, and it fails closed.
    if (/insert into rate_hits/i.test(String(sql))) return [{ n: 1 }];
    calls.push({ method: 'GET', table: 'listings', query: String(sql), values: values || [] });
    if (!/from listings/.test(String(sql))) return [];
    const [statuses, demoUids] = values;
    const limit = values[values.length - 1];
    return (tables.listings || [])
      .filter(l => statuses.includes(l.status) && !demoUids.map(String).includes(String(l.owner_uid)))
      .slice(0, Number(limit));
  };
  return { configured: () => true, rest, raw, calls, tables, publicUrl: p => 'https://cdn.test/' + p };
}

// load the routes against a given fake data layer
function routes(db) {
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  for (const m of ['../api/listings.js', '../api/my.js']) delete require.cache[require.resolve(m)];
  // one function carries the account, the company and the two dashboards (Vercel Hobby allows twelve functions)
  return { listings: require('../api/listings.js'), my: require('../api/my.js') };
}

const res = () => {
  const r = { c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; }, setHeader() {} };
  return r;
};
const call = async (handler, { method = 'GET', uid, query = {}, body, url = '/api/x' } = {}) => {
  const r = res();
  const q = new URLSearchParams(query).toString();
  await handler({ method, url, query, body, headers: uid ? { authorization: bearer(uid) } : {} }, r);
  return r;
};

const base = () => ({
  profiles: [
    { pi_uid: U.owner, username: 'owner', account_role: 'seller', company_name: null },
    { pi_uid: U.member, username: 'member', account_role: 'seller' },
    { pi_uid: U.stranger, username: 'stranger', account_role: 'buyer' },
    { pi_uid: U.other, username: 'other', account_role: 'company', company_name: 'Other Co' },
    { pi_uid: U.company, username: 'nile', account_role: 'company', company_name: 'Nile Realty' }
  ],
  listings: [
    { id: '11111111-1111-4111-8111-111111111111', owner_uid: U.owner, posted_by: U.owner, company_uid: null, status: 'active', title: 'Solo Flat', city: 'Cairo', type: 'apt', price_pi: 10, beds: 1, baths: 1, area: 50, description: '', amenities: [], photos: [], verified: false, created_at: '2026-12-01T00:00:00Z' },
    { id: '22222222-2222-4222-8222-222222222222', owner_uid: U.member, posted_by: U.member, company_uid: U.company, status: 'active', title: 'Team Flat', city: 'Alexandria', type: 'apt', price_pi: 20, beds: 2, baths: 1, area: 80, description: '', amenities: [], photos: [], verified: false, created_at: '2026-12-02T00:00:00Z' },
    { id: '33333333-3333-4333-8333-333333333333', owner_uid: U.other, posted_by: U.other, company_uid: U.other, status: 'active', title: 'Other Co Flat', city: 'Giza', type: 'apt', price_pi: 30, beds: 1, baths: 1, area: 60, description: '', amenities: [], photos: [], verified: false, created_at: '2026-12-03T00:00:00Z' }
  ],
  company_members: [{ company_uid: U.company, member_uid: U.member, role: 'member', created_at: '2026-12-05T00:00:00Z' }],
  reservations: []
});

/* ---------- the rule ---------- */
test('the owner of a listing may manage it, and nobody else may', () => {
  const l = { owner_uid: U.owner, company_uid: null };
  assert.equal(canManage({ uid: U.owner }, l, false), true);
  assert.equal(canManage({ uid: U.stranger }, l, false), false);
  assert.equal(canManage({ uid: U.stranger }, l, true), false, 'a member flag with no company must not open a personal listing');
  assert.equal(canManage(null, l, true), false);
  assert.equal(canManage({ uid: U.owner }, null, false), false);
});

test('a member of the company that owns a listing may manage it', () => {
  const l = { owner_uid: U.member, company_uid: U.company };
  assert.equal(canManage({ uid: U.member }, l, true), true);   // the poster
  assert.equal(canManage({ uid: U.stranger }, l, true), true); // another member of the same company
  assert.equal(canManage({ uid: U.stranger }, l, false), false);
});

test('companyOf reads the role and the team, never a name in the request', async () => {
  const db = fake(base());
  assert.equal(await companyOf(db, U.company), U.company);      // holds the company role
  assert.equal(await companyOf(db, U.member), U.company);       // member of a company
  assert.equal(await companyOf(db, U.owner), null);             // plain seller
  assert.deepEqual(ROLES, ['buyer', 'seller', 'company']);
});

/* ---------- the routes ---------- */
test('PATCH a listing: the owner gets through, a stranger gets 403', async () => {
  const db = fake(base()); const api = routes(db);
  const id = '11111111-1111-4111-8111-111111111111';
  const ok = await call(api.listings, { method: 'PATCH', uid: U.owner, query: { id }, body: { status: 'hidden' } });
  assert.equal(ok.c, 200); assert.equal(ok.body.status, 'hidden');
  const no = await call(api.listings, { method: 'PATCH', uid: U.stranger, query: { id }, body: { status: 'hidden' } });
  assert.equal(no.c, 403); assert.equal(no.body.error, 'not your listing');
  const del = await call(api.listings, { method: 'DELETE', uid: U.stranger, query: { id } });
  assert.equal(del.c, 403);
  assert.equal(db.tables.listings.find(l => l.id === id).status, 'hidden', 'the stranger changed nothing');
});

test('PATCH a company listing: a teammate gets through, another company does not', async () => {
  const db = fake(base()); const api = routes(db);
  const id = '22222222-2222-4222-8222-222222222222';
  const mate = await call(api.listings, { method: 'PATCH', uid: U.member, query: { id }, body: { status: 'hidden' } });
  assert.equal(mate.c, 200);
  const rival = await call(api.listings, { method: 'PATCH', uid: U.other, query: { id }, body: { status: 'hidden' } });
  assert.equal(rival.c, 403);
  const rivalOwn = await call(api.listings, { method: 'PATCH', uid: U.other, query: { id: '33333333-3333-4333-8333-333333333333' }, body: { status: 'hidden' } });
  assert.equal(rivalOwn.c, 200, 'a company still manages its own listing');
});

test('creating a listing records who posted it and, for a company, which company', async () => {
  const db = fake(base()); const api = routes(db);
  const post = body => call(api.listings, { method: 'POST', uid: body.__uid, body });
  const solo = await post({ __uid: U.owner, title: 'New Flat', city: 'Cairo', type: 'apt', price_pi: 5 });
  assert.equal(solo.c, 201); assert.equal(solo.body.owner_uid, undefined); // public shape, no internal ids
  const madeSolo = db.tables.listings.find(l => l.title === 'New Flat');
  assert.equal(madeSolo.posted_by, U.owner); assert.equal(madeSolo.company_uid, null);
  const team = await post({ __uid: U.member, title: 'Team New', city: 'Cairo', type: 'apt', price_pi: 6 });
  assert.equal(team.c, 201);
  const madeTeam = db.tables.listings.find(l => l.title === 'Team New');
  assert.equal(madeTeam.posted_by, U.member); assert.equal(madeTeam.company_uid, U.company);
  const co = await post({ __uid: U.company, title: 'Company New', city: 'Cairo', type: 'apt', price_pi: 7 });
  assert.equal(co.c, 201);
  assert.equal(db.tables.listings.find(l => l.title === 'Company New').company_uid, U.company);
});

test('choosing a role: only the three roles, and a company needs a name', async () => {
  const db = fake(base()); const api = routes(db);
  const bad = await call(api.my, { method: 'POST', uid: U.stranger, body: { action: 'role', account_role: 'admin' } });
  assert.equal(bad.c, 400);
  const noName = await call(api.my, { method: 'POST', uid: U.stranger, body: { action: 'role', account_role: 'company' } });
  assert.equal(noName.c, 400);
  const co = await call(api.my, { method: 'POST', uid: U.stranger, body: { action: 'role', account_role: 'company', company_name: '  Delta  Homes ' } });
  assert.equal(co.c, 200);
  assert.equal(co.body.profile.role, 'company');
  assert.equal(co.body.profile.company_name, 'Delta Homes');
  const back = await call(api.my, { method: 'POST', uid: U.stranger, body: { action: 'role', account_role: 'buyer' } });
  assert.equal(back.c, 200); assert.equal(back.body.profile.role, 'buyer');
});

test('a company with listings cannot drop the company role and orphan them', async () => {
  const db = fake(base()); const api = routes(db);
  const r = await call(api.my, { method: 'POST', uid: U.company, body: { action: 'role', account_role: 'seller' } });
  assert.equal(r.c, 400);
  assert.equal(db.tables.profiles.find(p => p.pi_uid === U.company).account_role, 'company');
});

test('GET /api/me creates the profile on first entry and reports the role', async () => {
  const db = fake({ profiles: [], listings: [], company_members: [], reservations: [] });
  const api = routes(db);
  const r = await call(api.my, { uid: 'u-new', query: { what: 'me' } });
  assert.equal(r.c, 200);
  assert.equal(r.body.profile.role, null);
  assert.equal(db.tables.profiles.length, 1);
  const again = await call(api.my, { uid: 'u-new', query: { what: 'me' } });
  assert.equal(db.tables.profiles.length, 1, 'no second profile row');
  assert.equal(again.body.profile.role, null);
});

test('the team: only the company holder adds or removes, and a member cannot', async () => {
  const db = fake(base()); const api = routes(db);
  const asMember = await call(api.my, { method: 'POST', uid: U.member, body: { action: 'team-add', username: 'stranger' } });
  assert.equal(asMember.c, 403);
  const asSeller = await call(api.my, { method: 'POST', uid: U.owner, body: { action: 'team-add', username: 'stranger' } });
  assert.equal(asSeller.c, 403);
  const added = await call(api.my, { method: 'POST', uid: U.company, body: { action: 'team-add', username: 'stranger' } });
  assert.equal(added.c, 200);
  assert.deepEqual(added.body.members.map(m => m.username).sort(), ['member', 'stranger']);
  assert.equal(added.body.members.find(m => m.username === 'member').posted, 1, 'who posted what');
  const twice = await call(api.my, { method: 'POST', uid: U.company, body: { action: 'team-add', username: 'stranger' } });
  assert.equal(twice.body.members.length, 2, 'adding twice is not two rows');
  const removed = await call(api.my, { method: 'POST', uid: U.company, body: { action: 'team-remove', uid: U.stranger } });
  assert.equal(removed.body.members.length, 1);
  // The fake above only records the call, so a route that speaks a dialect the real translator cannot express
  // would still pass. Run the exact call the route made through the real translator and require real SQL.
  const del = db.calls.filter(c => c.method === 'DELETE' && c.table === 'company_members').pop();
  assert.ok(del, 'team-remove really deletes through the data layer');
  const sql = translate('DELETE', del.table, { query: del.query });
  assert.match(sql.text, /^delete from "company_members"/);
  assert.deepEqual(sql.values, [U.company, U.stranger], 'both filters are parameters');
});

test('the company snapshot holds every listing, the requests across them, and simple counts', async () => {
  const tables = base();
  tables.reservations = [{ id: 'r1', listing_id: '22222222-2222-4222-8222-222222222222', buyer_uid: U.stranger, status: 'paid', created_at: '2026-12-10T00:00:00Z', buyer: { username: 'stranger' } }];
  const db = fake(tables); const api = routes(db);
  const r = await call(api.my, { uid: U.company, query: { what: 'company' } });
  assert.equal(r.c, 200);
  assert.equal(r.body.company.name, 'Nile Realty');
  assert.equal('verified' in r.body.company, false, 'the company snapshot grades nothing');
  assert.equal(r.body.listings.length, 1);
  assert.equal(r.body.listings[0].posted_by_name, 'member');
  assert.equal(r.body.requests.length, 1);
  assert.equal(r.body.requests[0].buyer, 'stranger');
  assert.deepEqual(r.body.counts, { listings: 1, active: 1, pending_payment: 0, sold: 0, requests: 1, team: 1 });
});

test('a member reads the company they belong to, and a stranger reads nothing', async () => {
  const db = fake(base()); const api = routes(db);
  const mate = await call(api.my, { uid: U.member, query: { what: 'company' } });
  assert.equal(mate.c, 200); assert.equal(mate.body.company.name, 'Nile Realty');
  const stranger = await call(api.my, { uid: U.stranger, query: { what: 'company' } });
  assert.equal(stranger.c, 200); assert.equal(stranger.body.company, null);
  assert.equal(stranger.body.listings.length, 0);
});

test('every route here needs a session', async () => {
  const db = fake(base()); const api = routes(db);
  for (const what of ['me', 'company', 'listings', 'reservations']) {
    const r = await call(api.my, { uid: null, query: { what } });
    assert.equal(r.c, 401, what);
  }
  const r = await call(api.listings, { method: 'PATCH', uid: null, query: { id: '11111111-1111-4111-8111-111111111111' }, body: { status: 'hidden' } });
  assert.equal(r.c, 401);
});

/* ---------- the page ---------- */
const fs = require('fs'), path = require('path'), { JSDOM: RawJSDOM } = require('jsdom');
// Every window this file opens, so the file can close them when it is done. A live jsdom window keeps the
// page's own timers (its connect timeout, its toast, its poll) ref'd, and those keep the test process alive
// after the last test has finished, so the run would never exit on its own.
const doms = [];
const JSDOM = function (...args) { const d = new RawJSDOM(...args); doms.push(d); return d; };
const closeDoms = () => { for (const d of doms) { try { d.window.close(); } catch (e) { /* already closed */ } } };;
const wait = ms => new Promise(r => setTimeout(r, ms));
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8').replace(/<script src="https:\/\/sdk[^>]*><\/script>/, '');
const ROW = { id: '44444444-4444-4444-8444-444444444444', title: 'Nile Flat', city: 'Cairo, Egypt', type: 'apt', price_pi: 120, beds: 2, baths: 1, area: 90,
  description: '', amenities: [], photos: [], status: 'active', seller: 'sally' };

function page({ profile = null, company = null, companyData = null, reservations = [], listings = [], myListings = [], favs } = {}) {
  const calls = [];
  const w = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x.test/', beforeParse(w) {
    w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    w.Element.prototype.scrollIntoView = () => {}; w.Element.prototype.scrollTo = () => {}; w.scrollTo = () => {};
    w.matchMedia = () => ({ matches: false }); w.confirm = () => true;
    if (favs) w.localStorage.setItem('fs-fav', JSON.stringify(favs));
    w.fetch = async (u, o = {}) => {
      const url = new URL(u, 'https://x.test'), method = o.method || 'GET';
      calls.push({ path: url.pathname, method, body: o.body, query: url.search });
      const ok = d => ({ ok: true, status: 200, json: async () => d });
      if (url.pathname === '/api/login') return ok({ sessionToken: 'tok-0123456789abcdef', user: { uid: 'u1', username: 'sally' } });
      if (url.pathname === '/api/config') return ok({ db: true, show_samples: false, reserve_pi: 5, listing_fee_pi: 1, prices: {} });
      if (url.pathname === '/api/my' && (method === 'POST' || url.searchParams.get('what') === 'me')) {
        if (method === 'POST') { const b = JSON.parse(o.body); return ok({ profile: { ...(profile || { uid: 'u1', username: 'sally' }), account_role: b.account_role, company_name: b.company_name } }); }
        return ok({ profile, company, memberships: [] });
      }
      if (url.pathname === '/api/my' && url.searchParams.get('what') === 'company') return ok(companyData);
      if (url.pathname === '/api/listings') return ok({ listings });
      if (url.pathname === '/api/my') return ok(url.searchParams.get('what') === 'reservations' ? { reservations } : { listings: myListings });
      return ok({});
    };
    w.Pi = { init() {}, authenticate: async () => ({ accessToken: 'pi-access-0123456789', user: {} }), createPayment() {} };
  } }).window;
  return { w, d: w.document, calls, click: el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })) };
}

test('first entry asks for a role, and the choice is sent to the server', async () => {
  const { d, calls, click } = page({ profile: { uid: 'u1', username: 'sally', account_role: null } });
  await wait(350);
  click(d.getElementById('login')); await wait(150);
  const dl = d.getElementById('roled');
  assert.ok(dl.hasAttribute('open'), 'the role picker opens on first entry');
  assert.equal(dl.querySelectorAll('[data-role]').length, 3);
  click(dl.querySelector('[data-role=seller]'));
  click(dl.querySelector('#roleGo')); await wait(120);
  const post = calls.find(c => c.path === '/api/my' && c.method === 'POST');
  assert.deepEqual(JSON.parse(post.body), { account_role: 'seller', action: 'role' });
  assert.equal(dl.hasAttribute('open'), false);
});

test('the company role asks for a name and cannot be saved without one', async () => {
  const { d, calls, click } = page({ profile: { uid: 'u1', username: 'sally', account_role: null } });
  await wait(350);
  click(d.getElementById('login')); await wait(150);
  const dl = d.getElementById('roled');
  click(dl.querySelector('[data-role=company]'));
  assert.equal(d.getElementById('coWrap').hidden, false);
  click(dl.querySelector('#roleGo')); await wait(60);
  assert.equal(calls.some(c => c.path === '/api/my' && c.method === 'POST'), false, 'nothing sent without a name');
  d.getElementById('coName').value = 'Delta Homes';
  click(dl.querySelector('#roleGo')); await wait(120);
  assert.deepEqual(JSON.parse(calls.find(c => c.path === '/api/my' && c.method === 'POST').body), { account_role: 'company', company_name: 'Delta Homes', action: 'role' });
});

test('buyer dashboard: saved homes and the requests made', async () => {
  const { d, click } = page({
    profile: { uid: 'u1', username: 'sally', account_role: 'buyer' },
    listings: [ROW], favs: [ROW.id],
    reservations: [{ id: 'r1', status: 'paid', created_at: '2026-12-10T00:00:00Z', listing: { id: ROW.id, title: 'Nile Flat', city: 'Cairo', price_pi: 120, photos: [] } }]
  });
  await wait(350);
  click(d.getElementById('login')); await wait(150);
  d.defaultView.location.hash = 'dash'; await wait(200);
  const dash = d.getElementById('dash');
  assert.match(dash.querySelector('.pgbar b').textContent, /Buyer dashboard/);
  assert.match(dash.textContent, /Saved homes/);
  assert.match(dash.textContent, /Nile Flat/);
  assert.match(dash.textContent, /Saved searches/);
  assert.equal(dash.querySelectorAll('.dl').length, 0, 'no seller rows in the buyer view');
});

test('company dashboard: team, who posted what, requests and counts', async () => {
  const co = {
    company: { uid: 'u1', name: 'Nile Realty', holder: 'sally' },
    members: [{ uid: 'u2', username: 'omar', role: 'member', joined: '2026-12-05T00:00:00Z', posted: 1 }],
    listings: [{ ...ROW, posted_by: 'u2', posted_by_name: 'omar', reservations: [{ id: 'r1', buyer: 'kate', created_at: '2026-12-10T00:00:00Z' }] }],
    requests: [{ id: 'r1', listing_id: ROW.id, listing: 'Nile Flat', buyer: 'kate', created_at: '2026-12-10T00:00:00Z', status: 'paid' }],
    counts: { listings: 1, active: 1, pending_payment: 0, sold: 0, requests: 1, team: 1 }
  };
  const { d, calls, click } = page({ profile: { uid: 'u1', username: 'sally', account_role: 'company', company_name: 'Nile Realty' }, companyData: co });
  await wait(350);
  click(d.getElementById('login')); await wait(150);
  d.defaultView.location.hash = 'dash'; await wait(200);
  const dash = d.getElementById('dash');
  assert.match(dash.querySelector('.pgbar b').textContent, /Company dashboard/);
  assert.match(dash.textContent, /Nile Realty/);
  // This used to assert that nothing graded the company. The owner has since made the badge part of the product
  // (his decision, SPEC C), so the assertion is now the opposite: the status is shown, read-only, with its meaning.
  assert.match(dash.textContent, /Unverified company/, 'the company sees its own status');
  assert.match(dash.textContent, /removes the verification/, 'and is told that renaming costs the badge');
  assert.doesNotMatch(dash.textContent, /Verify\b/, 'the company cannot grant it to itself');
  assert.match(dash.textContent, /@omar/);
  assert.match(dash.textContent, /posted by @omar/);
  assert.match(dash.textContent, /@kate/);
  assert.ok(calls.some(c => c.path === '/api/my' && c.query.includes('what=company')), 'the company view reads /api/my?what=company');
  // adding a teammate goes through the same route the server guards
  d.getElementById('mName').value = 'kate';
  click(dash.querySelector('[data-act=addmember]')); await wait(120);
  assert.deepEqual(JSON.parse(calls.find(c => c.path === '/api/my' && c.method === 'POST').body), { action: 'team-add', username: 'kate' });
});

/* ---------- a reservation's state reaches the seller ---------- */
// The seller's Release button is the only thing that puts a paid reservation back on the market and marks the
// payment refundable, and the dashboard draws it only for a reservation whose status is 'paid'. The route used to
// hand back {id, buyer, created_at} and drop the state, so the button could never render: no seller on any listing
// could release anything. These two tests read the payload the route really returns, not a hand-written one.
const LID = '11111111-1111-4111-8111-111111111111';
const RID = '55555555-5555-4555-8555-555555555555';
const withReservations = () => {
  const tables = base();
  tables.reservations = [
    { id: RID, listing_id: LID, buyer_uid: U.stranger, status: 'paid', created_at: '2026-12-10T00:00:00Z', expires_at: '2026-12-17T00:00:00Z', buyer: { username: 'stranger' } },
    { id: '66666666-6666-4666-8666-666666666666', listing_id: LID, buyer_uid: U.other, status: 'cancelled', created_at: '2026-12-09T00:00:00Z', resolved_at: '2026-12-09T12:00:00Z', buyer: { username: 'other' } }
  ];
  return tables;
};

test('my listings carry each reservation\'s status, so the seller knows which one is open', async () => {
  const db = fake(withReservations()); const api = routes(db);
  const r = await call(api.my, { uid: U.owner, query: { what: 'listings' } });
  assert.equal(r.c, 200);
  const res = r.body.listings.find(l => l.id === LID).reservations;
  assert.deepEqual(res.find(x => x.id === RID), { id: RID, status: 'paid', buyer: 'stranger', created_at: '2026-12-10T00:00:00Z' });
  assert.equal(res.find(x => x.id === '66666666-6666-4666-8666-666666666666').status, 'cancelled', 'and a closed one says so');
  // the same reservation, as the buyer reads it, keeps its state too: one shape, two audiences
  const buyer = await call(api.my, { uid: U.stranger, query: { what: 'reservations' } });
  assert.equal(buyer.body.reservations.find(x => x.id === RID).status, 'paid');
});

test('the seller dashboard draws Confirm and Release on the paid reservation the route returns', async () => {
  const db = fake(withReservations()); const api = routes(db);
  const payload = await call(api.my, { uid: U.owner, query: { what: 'listings' } });
  assert.equal(payload.c, 200);
  const { d, calls, click } = page({ profile: { uid: U.owner, username: 'owner', account_role: 'seller' }, myListings: payload.body.listings });
  await wait(350);
  click(d.getElementById('login')); await wait(150);
  d.defaultView.location.hash = 'dash'; await wait(250);
  const dash = d.getElementById('dash');
  const release = dash.querySelector('[data-act=resrelease]');
  assert.ok(release, 'a paid reservation has a Release button');
  assert.ok(dash.querySelector('[data-act=resconfirm]'), 'and a Confirm button');
  assert.equal(dash.querySelectorAll('[data-act=resrelease]').length, 1, 'the cancelled reservation offers neither');
  // Release asks once before it acts: the first press arms the button, the second sends
  click(release); await wait(60);
  click(dash.querySelector('[data-act=resrelease]')); await wait(250);
  const post = calls.filter(c => c.path === '/api/my' && c.method === 'POST').pop();
  assert.deepEqual(JSON.parse(post.body), { action: 'reservation-release', id: RID }, 'Release calls the action the server guards');
});

/* ---------- a demo fixture never reaches a visitor ---------- */
test('the public list never shows a demo-owned listing, whatever its status', async () => {
  const tables = base();
  // an active listing owned by a demo account: the exact shape that leaked onto the live site
  tables.listings.push({
    id: '99999999-9999-4999-8999-999999999999', owner_uid: 'demo_seller', posted_by: 'demo_seller', company_uid: null,
    status: 'active', title: 'Demo Flat', city: 'Cairo', type: 'apt', price_pi: 10, beds: 1, baths: 1, area: 40,
    description: '', amenities: [], photos: [], created_at: '2026-12-13T22:00:00Z'
  });
  const db = fake(tables); const api = routes(db);
  const list = await call(api.listings, { query: {} });
  assert.equal(list.c, 200);
  assert.deepEqual(list.body.listings.map(l => l.title).sort(), ['Other Co Flat', 'Solo Flat', 'Team Flat'], 'the real listings come back, the demo one does not');
  const filter = db.calls.find(c => c.table === 'listings' && /from listings/.test(c.query));
  assert.ok(filter, 'the exclusion is in the query, not a filter after the fact');
  assert.deepEqual(filter.values[1], ['demo_buyer', 'demo_seller', 'demo_company', 'demo_agent'],
    'the demo accounts are excluded as parameters, in the query itself');

  const direct = await call(api.listings, { query: { id: '99999999-9999-4999-8999-999999999999' } });
  assert.equal(direct.c, 404, 'and it cannot be opened by id either');
});

test('a member who left the company loses control of the company listings they posted', async () => {
  const tables = base();
  const db = fake(tables); const api = routes(db);
  const TEAM = '22222222-2222-4222-8222-222222222222';
  // while on the team, the member may edit the company listing they posted
  const before = await call(api.listings, { method: 'PATCH', uid: U.member, query: { id: TEAM }, body: { title: 'Team Flat edited' } });
  assert.equal(before.c, 200);
  // the company removes them
  const removed = await call(api.my, { method: 'POST', uid: U.company, body: { action: 'team-remove', uid: U.member } });
  assert.equal(removed.c, 200);
  assert.equal(tables.company_members.length, 0);
  // posting it was never what granted control: now they may not edit, delete or read it
  const edit = await call(api.listings, { method: 'PATCH', uid: U.member, query: { id: TEAM }, body: { title: 'nope' } });
  assert.equal(edit.c, 403);
  const del = await call(api.listings, { method: 'DELETE', uid: U.member, query: { id: TEAM } });
  assert.equal(del.c, 403);
  // and it is gone from their own dashboard, while the company still sees it
  const mine = await call(api.my, { uid: U.member, query: { what: 'listings' } });
  assert.deepEqual(mine.body.listings.map(l => l.id), [], 'the ex-member no longer sees the company listing');
  const company = await call(api.my, { uid: U.company, query: { what: 'company' } });
  assert.deepEqual(company.body.listings.map(l => l.id), [TEAM], 'the company still owns it');
  // the holder keeps control of it
  const holder = await call(api.listings, { method: 'PATCH', uid: U.company, query: { id: TEAM }, body: { title: 'held' } });
  assert.equal(holder.c, 200);
});

test('a company listing nobody can manage is not readable by a stranger, and a personal listing is unaffected', async () => {
  const tables = base();
  tables.listings[1].status = 'pending_payment'; // not live, so only its managers may read it
  const db = fake(tables); const api = routes(db);
  const TEAM = '22222222-2222-4222-8222-222222222222';
  const stranger = await call(api.listings, { uid: U.stranger, query: { id: TEAM } });
  assert.equal(stranger.c, 404, 'a non-active company listing is invisible to a stranger');
  const holder = await call(api.listings, { uid: U.company, query: { id: TEAM } });
  assert.equal(holder.c, 200);
  // a personal listing still belongs to the person who posted it, whatever company they later joined or left
  const personal = await call(api.listings, { method: 'PATCH', uid: U.owner, query: { id: '11111111-1111-4111-8111-111111111111' }, body: { title: 'still mine' } });
  assert.equal(personal.c, 200);
});

/* ---------- breaker: forged fields and rival companies ---------- */
test('a forged body cannot move a listing to another owner, poster or company', async () => {
  const tables = base();
  const db = fake(tables); const api = routes(db);
  const SOLO = '11111111-1111-4111-8111-111111111111';
  const r = await call(api.listings, {
    method: 'PATCH', uid: U.owner, query: { id: SOLO },
    body: { title: 'renamed', owner_uid: U.stranger, posted_by: U.stranger, company_uid: U.other, status: 'active', verified: true }
  });
  assert.equal(r.c, 200);
  const row = db.tables.listings.find(l => l.id === SOLO);
  assert.equal(row.title, 'renamed', 'the field that is allowed does change');
  assert.equal(row.owner_uid, U.owner, 'owner_uid in the body is ignored');
  assert.equal(row.posted_by, U.owner, 'posted_by in the body is ignored');
  assert.equal(row.company_uid, null, 'a personal listing cannot be moved into a company through the body');
  assert.notEqual(row.verified, true, 'verified in the body is ignored');
});

test('a company cannot pull another seller\'s personal listing into itself', async () => {
  const tables = base();
  const db = fake(tables); const api = routes(db);
  const SOLO = '11111111-1111-4111-8111-111111111111';
  const r = await call(api.listings, { method: 'PATCH', uid: U.company, query: { id: SOLO }, body: { company_uid: U.company, title: 'mine now' } });
  assert.equal(r.c, 403);
  const row = db.tables.listings.find(l => l.id === SOLO);
  assert.equal(row.company_uid, null);
  assert.equal(row.title, 'Solo Flat');
});

test('a member of one company cannot touch another company\'s listing', async () => {
  const tables = base();
  const db = fake(tables); const api = routes(db);
  const OTHER = '33333333-3333-4333-8333-333333333333';
  const r = await call(api.listings, { method: 'PATCH', uid: U.member, query: { id: OTHER }, body: { title: 'not mine' } });
  assert.equal(r.c, 403, 'being on a team is not being on every team');
  const del = await call(api.listings, { method: 'DELETE', uid: U.member, query: { id: OTHER } });
  assert.equal(del.c, 403);
});

test('an ex-member cannot hide or revive the company listing either, only the company can', async () => {
  const tables = base();
  tables.company_members.length = 0;
  const db = fake(tables); const api = routes(db);
  const TEAM = '22222222-2222-4222-8222-222222222222';
  const hide = await call(api.listings, { method: 'PATCH', uid: U.member, query: { id: TEAM }, body: { status: 'hidden' } });
  assert.equal(hide.c, 403);
  const revive = await call(api.listings, { method: 'PATCH', uid: U.member, query: { id: TEAM }, body: { status: 'active' } });
  assert.equal(revive.c, 403);
  const row = db.tables.listings.find(l => l.id === TEAM);
  assert.equal(row.status, 'active', 'the row is untouched');
});

/* ---------- a company name belongs to one company ---------- */
test('a second company may not take a name another company already has, whatever the case or spacing', async () => {
  const tables = base();
  const db = fake(tables); const api = routes(db);
  const dup = await call(api.my, { method: 'POST', uid: U.stranger, body: { action: 'role', account_role: 'company', company_name: '  nile   REALTY ' } });
  assert.equal(dup.c, 409, 'a name differing only in case and spacing is the same name');
  assert.equal(db.tables.profiles.find(p => p.pi_uid === U.stranger).account_role, 'buyer', 'the role did not change');
  const fresh = await call(api.my, { method: 'POST', uid: U.stranger, body: { action: 'role', account_role: 'company', company_name: 'Delta Homes' } });
  assert.equal(fresh.c, 200);
  assert.equal(fresh.body.profile.company_name, 'Delta Homes');
});

test('a company renaming itself onto another company name is refused, and keeping its own name is not', async () => {
  const tables = base();
  const db = fake(tables); const api = routes(db);
  const steal = await call(api.my, { method: 'POST', uid: U.company, body: { action: 'role', account_role: 'company', company_name: 'OTHER CO' } });
  assert.equal(steal.c, 409);
  assert.equal(db.tables.profiles.find(p => p.pi_uid === U.company).company_name, 'Nile Realty', 'the stored name is untouched');
  const same = await call(api.my, { method: 'POST', uid: U.company, body: { action: 'role', account_role: 'company', company_name: 'nile  realty' } });
  assert.equal(same.c, 200, 're-saving its own name, in another case, is not a conflict with itself');
  assert.equal(same.body.profile.company_name, 'nile  realty'.replace(/\s+/g, ' ').trim());
});

test('when the unique index rejects the name, the person sees 409 and not a server error', async () => {
  const tables = base();
  const db = fake(tables); const api = routes(db);
  const realRest = db.rest;
  db.rest = async (method, table, opts) => {
    if (method === 'PATCH' && table === 'profiles') throw Object.assign(new Error('database rejected the request'), { status: 400, code: '23505' });
    return realRest(method, table, opts);
  };
  const r = await call(api.my, { method: 'POST', uid: U.stranger, body: { action: 'role', account_role: 'company', company_name: 'Brand New Co' } });
  assert.equal(r.c, 409, 'the index losing the race still reads as a taken name');
});

test('a person on two teams always resolves to the same company, by an explicit order', async () => {
  const tables = base();
  tables.company_members.push({ company_uid: U.other, member_uid: U.member, role: 'member', created_at: '2026-12-06T00:00:00Z' });
  const db = fake(tables); const api = routes(db);
  const r = await call(api.listings, {
    method: 'POST', uid: U.member,
    body: { title: 'Two Teams Flat', city: 'Cairo', type: 'apt', price_pi: 15 }
  });
  assert.equal(r.c, 201);
  const call_ = db.calls.filter(c => c.table === 'company_members' && c.method === 'GET' && c.query.includes('member_uid=eq.')).pop();
  assert.match(call_.query, /order=created_at\.asc,company_uid\.asc/, 'the membership read is ordered, never whatever the database returns');
  assert.match(call_.query, /limit=1/);
});

/* ---------- the badge never survives a change that would make it a lie ---------- */
const verifiedCompany = (tables, uid, name = 'Nile Realty') => {
  const p = tables.profiles.find(x => x.pi_uid === uid);
  Object.assign(p, { account_role: 'company', company_name: name, company_verified: true, company_verified_at: '2026-12-10T00:00:00Z', company_verified_by: 'owner', company_verified_note: 'documents reviewed' });
  return p;
};

test('renaming a verified company clears the badge and writes the audit row', async () => {
  const tables = base();
  const p = verifiedCompany(tables, U.company);
  const db = fake(tables); const api = routes(db);
  const r = await call(api.my, { method: 'POST', uid: U.company, body: { action: 'role', account_role: 'company', company_name: 'Nile Realty Group' } });
  assert.equal(r.c, 200);
  assert.equal(p.company_name, 'Nile Realty Group');
  assert.equal(p.company_verified, false, 'the badge is gone');
  assert.equal(p.company_verified_at, null);
  assert.equal(p.company_verified_by, null);
  assert.equal(p.company_verified_note, null);
  const log = db.tables.admin_audit || [];
  assert.equal(log.length, 1, 'the reset is on the record');
  assert.equal(log[0].action, 'company-verify-reset');
  assert.match(log[0].note, /renamed/);
});

test('renaming an unverified company changes nothing but the name', async () => {
  const tables = base();
  const p = tables.profiles.find(x => x.pi_uid === U.company);
  p.account_role = 'company'; p.company_name = 'Nile Realty';
  const db = fake(tables); const api = routes(db);
  const r = await call(api.my, { method: 'POST', uid: U.company, body: { action: 'role', account_role: 'company', company_name: 'Nile Homes' } });
  assert.equal(r.c, 200);
  assert.equal(p.company_name, 'Nile Homes');
  assert.equal((db.tables.admin_audit || []).length, 0, 'nothing to record: there was no badge');
});

test('leaving the company role clears a badge that was granted', async () => {
  const tables = base();
  tables.profiles.push({ pi_uid: 'u-lone', username: 'lone', account_role: 'company', company_name: 'Lone Co' });
  const p = verifiedCompany(tables, 'u-lone', 'Lone Co');
  const db = fake(tables); const api = routes(db);
  const r = await call(api.my, { method: 'POST', uid: 'u-lone', body: { action: 'role', account_role: 'seller' } });
  assert.equal(r.c, 200);
  assert.equal(p.account_role, 'seller');
  assert.equal(p.company_verified, false);
  assert.equal(p.company_verified_at, null);
  const log = db.tables.admin_audit || [];
  assert.equal(log.length, 1);
  assert.match(log[0].note, /left the company role/);
});

test('team changes never touch the badge', async () => {
  const tables = base();
  const p = verifiedCompany(tables, U.company);
  const db = fake(tables); const api = routes(db);
  const add = await call(api.my, { method: 'POST', uid: U.company, body: { action: 'team-add', username: 'stranger' } });
  assert.equal(add.c, 200);
  const rm = await call(api.my, { method: 'POST', uid: U.company, body: { action: 'team-remove', uid: U.member } });
  assert.equal(rm.c, 200);
  assert.equal(p.company_verified, true, 'a team is not a claim about the company name or its documents');
  assert.equal(p.company_verified_by, 'owner');
});

test('no field named company_verified or verified in a body is ever copied into the write', async () => {
  const tables = base();
  const p = tables.profiles.find(x => x.pi_uid === U.stranger);
  const db = fake(tables); const api = routes(db);
  const r = await call(api.my, {
    method: 'POST', uid: U.stranger,
    body: {
      action: 'role', account_role: 'company', company_name: 'Fresh Co',
      company_verified: true, company_verified_at: '2026-12-14T00:00:00Z', company_verified_by: 'me', company_verified_note: 'trust me', verified: true
    }
  });
  assert.equal(r.c, 200);
  assert.equal(p.company_verified, undefined, 'the badge is not a field a person can send');
  assert.equal(p.company_verified_by, undefined);
  assert.equal(p.verified, undefined);
  assert.equal(p.account_role, 'company');
});

// Close every window this file opened once its tests are done, so no page timer outlives the run.
test.after(closeDoms);
