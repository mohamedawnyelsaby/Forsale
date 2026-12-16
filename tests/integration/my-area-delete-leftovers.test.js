// What a completed deletion leaves behind, table by table.
const test = require('node:test');
const assert = require('node:assert');
const { sql, reset, invoke } = require('./my-area-lib');
const my = require('../../api/my');

const LID = '33333333-3333-4333-8333-333333333333';
const RID = '44444444-4444-4444-8444-444444444444';

async function seed() {
  await reset();
  await sql(`insert into profiles (pi_uid, username, account_role, company_name) values
    ('co','nile','company','Nile Realty'), ('mate','mate','seller',null), ('buyer','buyer','buyer',null)`);
  await sql(`insert into company_members (company_uid, member_uid, role) values ('co','mate','member')`);
  await sql(`insert into listings (id, owner_uid, posted_by, company_uid, title, city, type, price_pi, beds, baths, area, status, description)
            values ($1,'co','co','co','Nile Flat','Cairo','apt',100,2,1,90,'active','call me on 0100 000 0000')`, [LID]);
  await sql(`insert into payments (pi_payment_id, uid, kind, amount, status) values ('pay1','buyer','reservation',5,'completed')`);
  await sql(`insert into reservations (id, listing_id, buyer_uid, payment_id, status, resolved_at)
            values ($1,$2,'buyer','pay1','cancelled', now() - interval '40 days')`, [RID, LID]);
  await sql(`insert into messages (reservation_id, sender_uid, body) values ($1,'co','hello buyer')`, [RID]);
  await sql(`insert into reservation_reads (reservation_id, uid) values ($1,'co')`, [RID]);
  await sql(`insert into saved_searches (uid, filters) values ('co', '{"city":"Cairo","max_price":300}'::jsonb)`);
}

test('deleting the account removes everything keyed to the person', async () => {
  await seed();
  const r = await invoke(my, { method: 'POST', as: 'co', body: { action: 'delete-account', confirm: 'nile' } });
  console.log('   delete ->', r.status, JSON.stringify(r.body));
  assert.strictEqual(r.status, 200, 'the deletion did not complete: ' + JSON.stringify(r.body));

  const left = {
    saved_searches: await sql(`select uid, filters from saved_searches where uid = 'co'`),
    team_rows_of_the_company: await sql(`select company_uid, member_uid from company_members where company_uid = 'co'`),
    read_marks: await sql(`select uid from reservation_reads where uid = 'co'`),
    listing_text: await sql(`select title, description, city from listings where owner_uid = 'co'`),
    messages: await sql(`select body from messages where sender_uid = 'co'`)
  };
  console.log('   left behind:', JSON.stringify(left, null, 1));
  assert.deepStrictEqual(left.saved_searches, [], 'the person\'s saved searches survive the deletion');
  assert.deepStrictEqual(left.team_rows_of_the_company, [], 'the team rows of their company survive the deletion');
  assert.deepStrictEqual(left.read_marks, [], 'their read marks survive the deletion');
});
