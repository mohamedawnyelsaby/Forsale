// Issue 4: the refund deadline is documented, and the app measures the same line the document states.
//
// The finding was that money owed after an expiry can stay unpaid: nothing in the app forces a refund and nothing in
// the docs said when one is due, so a `refund_due` row could sit for a month without anybody calling it late. The app
// already counted the age; what was missing was the number, written down, and a test holding the two together.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const runbook = fs.readFileSync(path.join(root, 'docs/RUNBOOK.md'), 'utf8');
const jobs = fs.readFileSync(path.join(root, 'api/_jobs.js'), 'utf8');
const reservations = fs.readFileSync(path.join(root, 'api/_my_reservations.js'), 'utf8');

test('the runbook states the deadline in days, and names the check that enforces visibility of it', () => {
  assert.match(runbook, /A `refund_due` row is paid within 7 days/, 'the deadline is stated once, in days');
  assert.match(runbook, /refund_due_older_than_7d/, 'and the reader is told which check fires when it is missed');
});

test('the app measures the same line the document states', () => {
  assert.match(jobs, /refund_due_older_than_7d/, 'the invariant exists');
  assert.match(jobs, /status = 'refund_due' and coalesce\(status_at, created_at\) < \$1/, 'and it counts by the age of the debt');
  assert.match(jobs, /const weekAgo/, 'the 7 days are one named value, not a number buried in a query');
});

test('the buyer can see the state without asking', () => {
  assert.match(reservations, /refund_pending/, 'owed money is visible on the buyer\'s own page');
  assert.match(reservations, /refund_sent_at/, 'and so is the day it went back');
});

test('nothing in the app sends a refund by itself', () => {
  // The gate for issue 4. A refund is only ever sent by an admin action or by hand; if a job ever calls the a2u path,
  // this fails and the owner is asked before that changes.
  const jobCalls = /require\('\.\/_a2u'\)|refundTo|sendRefund/.test(jobs);
  assert.equal(jobCalls, false, 'no job sends a refund: that needs the owner\'s decision');
});
