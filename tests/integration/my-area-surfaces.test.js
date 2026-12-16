// The account, company and alert surfaces, exercised end to end: nothing here is a finding unless it fails.
const test = require('node:test');
const assert = require('node:assert');
const { sql, reset, invoke } = require('./my-area-lib');
const my = require('../../api/my');

test('role, team, alerts, export and company answer sanely', async () => {
  await reset();
  await sql(`insert into profiles (pi_uid, username) values ('boss','boss'), ('mate','mate'), ('b2','b2')`);
  const post = b => invoke(my, { method: 'POST', as: 'boss', body: b });
  const get = q => invoke(my, { method: 'GET', as: 'boss', query: q });

  console.log('   me            ', (await get({ what: 'me' })).body.profile);
  assert.strictEqual((await post({ action: 'role', account_role: 'company', company_name: 'Nile Realty' })).status, 200);
  await sql(`insert into profiles (pi_uid, username) values ('rival','rival')`);
  const rival = await invoke(my, { method: 'POST', as: 'rival', body: { action: 'role', account_role: 'company', company_name: 'Nile  REALTY' } });
  console.log('   a second company with the same name (case and spacing) ->', rival.status, JSON.stringify(rival.body));
  assert.strictEqual(rival.status, 409, 'a duplicate name is refused');
  const t = await post({ action: 'team-add', username: 'mate' });
  assert.strictEqual(t.status, 200);
  console.log('   team          ', t.body.members);
  assert.strictEqual((await post({ action: 'team-add', username: 'boss' })).status, 400, 'you cannot add yourself');
  assert.strictEqual((await post({ action: 'role', account_role: 'buyer' })).status, 400, 'a company with a team cannot leave the role');
  assert.strictEqual((await post({ action: 'team-remove', uid: 'mate' })).status, 200);

  const save = await post({ action: 'search-save', filters: { city: 'Cairo', max_price: 300 } });
  assert.strictEqual(save.status, 200); assert.strictEqual(save.body.saved, true);
  const again = await post({ action: 'search-save', filters: { max_price: 300, city: 'Cairo' } });
  assert.strictEqual(again.body.saved, false, 'the same search twice is one search');
  assert.strictEqual((await post({ action: 'search-save', filters: { nonsense: 1 } })).status, 400);
  const al = await get({ what: 'alerts' });
  console.log('   alerts        ', al.body.alerts.length, 'saved, total', al.body.total);
  assert.strictEqual((await post({ action: 'search-seen', id: save.body.id })).status, 200);
  assert.strictEqual((await post({ action: 'search-delete', id: save.body.id })).status, 200);
  assert.strictEqual((await post({ action: 'search-delete', id: save.body.id })).status, 404, 'a second delete is a 404, not a lie');

  const ex = await get({ what: 'export' });
  console.log('   export        ', Object.keys(ex.body).join(','), 'complete:', ex.body.complete);
  assert.strictEqual(ex.status, 200); assert.strictEqual(ex.body.complete, true);
  const co = await get({ what: 'company' });
  assert.strictEqual(co.body.company.name, 'Nile Realty');
});

test('a member of another company cannot manage this one', async () => {
  await reset();
  await sql(`insert into profiles (pi_uid, username, account_role, company_name) values
    ('a','a','company','A Co'), ('b','b','company','B Co'), ('m','m','seller',null)`);
  await sql(`insert into company_members (company_uid, member_uid) values ('b','m')`);
  const r = await invoke(my, { method: 'POST', as: 'm', body: { action: 'team-add', username: 'b' } });
  console.log('   a member of B adding to B ->', r.status, JSON.stringify(r.body));
  assert.strictEqual(r.status, 403);
});
