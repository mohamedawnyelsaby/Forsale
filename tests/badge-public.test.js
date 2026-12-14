// What the public may know about a company: its name and its badge. Never who granted it, never the note.
const test = require('node:test');
const assert = require('node:assert');
const { translate, EMBEDS } = require('../api/_pg.js');

const CO = { company_name: 'Nile Realty', company_verified: true, company_verified_at: '2026-12-14T09:30:00.000Z', company_verified_by: 'owner-uid', company_verified_note: 'file 12' };
const PERSONAL = { company_name: null };

test('the translator knows the company join and builds it as a subselect', () => {
  assert.ok(EMBEDS['listings.company']);
  const q = translate('GET', 'listings', { query: 'select=id,company:profiles(company_name,company_verified,company_verified_at)' });
  assert.match(q.text, /json_build_object\('company_name', e\."company_name"/);
  assert.match(q.text, /e\."pi_uid" = t\."company_uid"/);
  assert.equal(q.values.length, 0, 'nothing in that query is a value');
});

test('the translator refuses an embed it does not know', () => {
  assert.throws(() => translate('GET', 'listings', { query: 'select=id,secret:profiles(password)' }), /embed "secret"/);
});

const { companyOf, rows } = require('../api/_fields.js');

test('a company listing publishes its name and badge, with the date only', () => {
  const c = companyOf({ company: CO });
  assert.deepEqual(c, { name: 'Nile Realty', verified: true, verified_at: '2026-12-14' });
  assert.equal(JSON.stringify(c).includes('owner-uid'), false, 'who granted it is never public');
  assert.equal(JSON.stringify(c).includes('file 12'), false, 'the note is never public');
});

test('an unverified company is published as unverified, with no date', () => {
  assert.deepEqual(companyOf({ company: { ...CO, company_verified: false, company_verified_at: null } }), { name: 'Nile Realty', verified: false, verified_at: null });
});

test('a personal listing has no company at all', () => {
  assert.equal(companyOf({ company: PERSONAL }), null);
  assert.equal(companyOf({ company: null }), null);
  assert.equal(companyOf({}), null);
});

test('before the badge migration, listings still read: the query falls back without the badge columns', async () => {
  const seen = [];
  const db = { rest: async (m, t, { query }) => {
    seen.push(query);
    if (query.includes('company_verified')) throw Object.assign(new Error('database rejected the request'), { status: 400, code: '42703' });
    return [{ id: 'x', company: { company_name: 'Nile Realty' } }];
  } };
  const out = await rows(db, 'status=eq.active&limit=1');
  assert.equal(out.length, 1);
  assert.equal(seen.length, 2, 'one attempt, then the safe one');
  assert.match(seen[1], /company:profiles\(company_name\)/);
  assert.equal(companyOf(out[0]).verified, false, 'without the columns nobody is shown as verified');
});

test('a real database error is not swallowed by the fallback', async () => {
  const db = { rest: async () => { throw Object.assign(new Error('database error'), { status: 502 }); } };
  await assert.rejects(() => rows(db, 'status=eq.active'), /database error/);
});
