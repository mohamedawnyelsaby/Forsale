const test = require('node:test');
const assert = require('node:assert');
const { sql, reset, invoke } = require('./my-area-lib');
const my = require('../../api/my');

const del = (uid, confirm) => invoke(my, { method: 'POST', as: uid, body: { action: 'delete-account', confirm } });

test('a buyer with nothing outstanding can delete their account', async () => {
  await reset();
  await sql(`insert into profiles (pi_uid, username, account_role) values ('u1','ali','buyer')`);
  const r = await del('u1', 'ali');
  console.log('   ->', r.status, JSON.stringify(r.body));
  assert.strictEqual(r.status, 200, 'deletion answered ' + r.status + ': ' + JSON.stringify(r.body));
  assert.deepStrictEqual(r.body, { ok: true, photos_removed: 0, listings: 0 });
});
