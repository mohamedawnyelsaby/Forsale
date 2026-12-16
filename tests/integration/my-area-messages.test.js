const test = require('node:test');
const assert = require('node:assert');
const { sql, reset, invoke } = require('./my-area-lib');
const my = require('../../api/my');

const LID = '11111111-1111-4111-8111-111111111111';
const RID = '22222222-2222-4222-8222-222222222222';

async function seed(n = 3) {
  await reset();
  await sql(`insert into profiles (pi_uid, username, account_role) values
    ('buyer','buyer','buyer'), ('seller','seller','seller'), ('stranger','stranger','buyer')`);
  await sql(`insert into listings (id, owner_uid, posted_by, title, city, type, price_pi, beds, baths, area, status)
            values ($1,'seller','seller','Nile Flat','Cairo','apt',100,2,1,90,'reserved')`, [LID]);
  await sql(`insert into payments (pi_payment_id, uid, kind, amount, status) values ('pay1','buyer','reservation',5,'completed')`);
  await sql(`insert into reservations (id, listing_id, buyer_uid, payment_id, status, expires_at)
            values ($1,$2,'buyer','pay1','paid', now() + interval '7 days')`, [RID, LID]);
  for (let i = 1; i <= n; i++) {
    await sql(`insert into messages (reservation_id, sender_uid, body, created_at)
              values ($1,$2,$3, now() + ($4 || ' seconds')::interval)`, [RID, i % 2 ? 'buyer' : 'seller', 'm' + i, String(i)]);
  }
}

test('a long thread still shows its newest message', async () => {
  await seed(250);
  const r = await invoke(my, { method: 'GET', as: 'buyer', query: { what: 'messages', reservation_id: RID } });
  const bodies = r.body.messages.map(m => m.body);
  console.log('   messages returned:', bodies.length, 'first:', bodies[0], 'last:', bodies[bodies.length - 1]);
  assert.ok(bodies.includes('m250'), 'the newest message is missing from a 250-message thread');
});

test('someone outside the reservation cannot read the thread', async () => {
  await seed(3);
  const r = await invoke(my, { method: 'GET', as: 'stranger', query: { what: 'messages', reservation_id: RID } });
  console.log('   stranger ->', r.status, JSON.stringify(r.body));
  assert.strictEqual(r.status, 403);
});

test('someone outside the reservation sees no thread in their list', async () => {
  await seed(3);
  const r = await invoke(my, { method: 'GET', as: 'stranger', query: { what: 'threads' } });
  assert.deepStrictEqual(r.body.threads, []);
});

test('the buyer and the seller both see the thread, with the right unread count', async () => {
  await seed(3);
  const buyer = await invoke(my, { method: 'GET', as: 'buyer', query: { what: 'threads' } });
  const seller = await invoke(my, { method: 'GET', as: 'seller', query: { what: 'threads' } });
  console.log('   buyer:', JSON.stringify(buyer.body.threads[0]), '\n   seller:', JSON.stringify(seller.body.threads[0]));
  assert.strictEqual(buyer.body.threads.length, 1);
  assert.strictEqual(buyer.body.threads[0].unread, 1);   // m2 from the seller
  assert.strictEqual(seller.body.threads[0].unread, 2);  // m1 and m3 from the buyer
});

test('a stranger cannot post into a thread they are not part of', async () => {
  await seed(3);
  const r = await invoke(my, { method: 'POST', as: 'stranger', body: { action: 'message-send', reservation_id: RID, body: 'hello' } });
  console.log('   stranger send ->', r.status, JSON.stringify(r.body));
  assert.strictEqual(r.status, 403);
});
