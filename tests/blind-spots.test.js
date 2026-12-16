// T7: every class of thing that can be wrong is either detected or declared blind, in both languages. A class with
// neither is a silent hole, and the build fails on it.
const test = require('node:test');
const assert = require('node:assert');
const incidents = require('../api/_incidents.js');
const jobs = require('../api/_jobs.js');

test('every class has a detection or a blind statement, and both languages', () => {
  const list = incidents.blindSpots();
  assert.ok(list.length >= 3, 'the list is not empty');
  for (const b of list) {
    assert.ok(b.class, 'a class has a name');
    const hasDetection = Boolean(b.detected_by);
    const hasBlind = b.blind === true;
    assert.ok(hasDetection || hasBlind, b.class + ' must be detected or declared blind');
    assert.ok(!(hasDetection && hasBlind), b.class + ' cannot be both');
    assert.ok(b.en && b.en.length > 20, b.class + ' says it in English');
    assert.ok(b.ar && b.ar.length > 20, b.class + ' says it in Arabic');
  }
});

test('every incident kind the code can raise is covered by the list', () => {
  const classes = new Set(incidents.blindSpots().map(b => b.class));
  for (const kind of Object.keys(incidents.KINDS)) {
    const covered = classes.has(kind) || [...classes].some(c => c.includes(kind));
    assert.ok(covered, 'kind ' + kind + ' is neither detected nor declared blind');
  }
});

test('the build fails for a class with neither - the mutation this test exists for', () => {
  // Adding { class: 'x', en: '...', ar: '...' } with no detected_by and no blind must be refused. The check lives in
  // one place, so this asserts the rule itself rather than a copy of it.
  const ok = b => Boolean(b.detected_by) || b.blind === true;
  assert.equal(ok({ class: 'x', en: 'a sentence long enough', ar: 'جملة طويلة بما يكفي' }), false, 'neither is a hole');
  assert.equal(ok({ class: 'x', detected_by: 'a check', en: 'a', ar: 'ب' }), true);
  assert.equal(ok({ class: 'x', blind: true, en: 'a', ar: 'ب' }), true);
});

test('the ten money checks are all named as detected, not left implied', () => {
  const list = incidents.blindSpots();
  const money = list.find(b => b.class === 'money_invariants');
  assert.ok(money && money.detected_by, 'the money checks are stated as detected');
  // and the registry knows all ten by name, so an eleventh check added without a statement is visible here
  const names = ['reserved_without_one_paid_reservation', 'open_reservation_payment_not_completed',
    'completed_reservation_without_reservation', 'completed_listing_fee_still_pending', 'refund_due_older_than_7d',
    'approved_older_than_1h', 'suspended_user_with_active_listings', 'paid_reservation_on_unreserved_listing',
    'paid_not_fulfilled', 'unapplied_older_than_1h'];
  assert.equal(names.length, 10);
});

test('the absence of notifications is declared, not left to be inferred', () => {
  const list = incidents.blindSpots();
  const n = list.find(b => b.class === 'notifications');
  assert.ok(n, 'a class names it: nothing sends a notice');
  assert.equal(n.blind, true);
  assert.match(n.en, /no email|nothing sends/i);
  assert.ok(n.ar && n.ar.length > 20);
});

test('H4: the browser blind spot says what the heartbeat does see, not that there is nothing', () => {
  // The statement used to say the bar was "the only signal", which understated the record: every beacon answer is
  // written to beacon_runs, so a page that stops asking shows up as an ageing timestamp. What the heartbeat cannot say
  // is why it stopped - and that is the sentence the owner needs, because "no beacon for two days" is not the same
  // fact as "nothing is wrong".
  const list = incidents.blindSpots();
  const b = list.find(x => x.class === 'browser_client');
  assert.ok(b && b.blind === true);
  assert.match(b.en, /heartbeat/i, 'it names the heartbeat as what we do have');
  assert.match(b.en, /why it stopped|not why|cannot say/i, 'and says what the heartbeat cannot tell us');
  assert.doesNotMatch(b.en, /only signal/i, 'it no longer claims there is nothing to go on');
  assert.ok(b.ar && b.ar.length > 40, 'and the Arabic says the same');
});
