const test = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');
const R = h.UUID;
test('P5 an admin money action that cannot be audited does not change the money', { skip: h.SKIP }, async () => {
  const c = await h.client(); await h.rebuild(c);
  const { db, admin } = h.app();
  const mock = await require('../helpers/pi-mock').start({
    key: 'p5-key', payments: [{ identifier: 'p5-pay', user_uid: 'p5-buyer', amount: 1, status: { developer_approved: true, developer_completed: true }, transaction: { txid: 'tx-p5' } }]
  });
  process.env.PI_API_KEY = 'p5-key'; process.env.PI_API_BASE = mock.url;
  for (const k of Object.keys(require.cache)) if (/\/api\/[^/]+\.js$/.test(k)) delete require.cache[k];
  const db2 = require('../../api/_db.js');
  const admin2 = require('../../api/_my_admin.js');
  try {
    await h.profile(db2, 'p5-admin', { role: 'admin' });
    await h.profile(db2, 'p5-buyer');
    await h.listing(db2, R(5), 'p5-buyer', 'pending_payment');
    await h.payment(db2, 'p5-pay', 'p5-buyer', 'listing_fee', R(5), 'unapplied');
    await c.query(`create or replace function p5_no_audit() returns trigger language plpgsql as $f$ begin raise exception 'audit down'; end $f$;
                   create trigger p5_no_audit before insert on admin_audit for each row execute function p5_no_audit();`);
    let threw = null;
    try { await admin2.paymentRetry(db2, { uid: 'p5-admin', role: 'admin' }, { pi_payment_id: 'p5-pay', note: 'retry the stuck one' }); }
    catch (e) { threw = e.message; }
    const p = (await db2.rest('GET', 'payments', { query: 'pi_payment_id=eq.p5-pay&select=status' }))[0];
    const l = (await db2.rest('GET', 'listings', { query: `id=eq.${R(5)}&select=status` }))[0];
    console.log('P5 threw:', threw, '| payment:', p.status, '| listing:', l.status);
    assert.ok(threw, 'the action reported the audit failure');
    assert.equal(p.status, 'unapplied', 'and the money was left exactly as it was');
  } finally { await mock.close(); await c.end(); }
});
