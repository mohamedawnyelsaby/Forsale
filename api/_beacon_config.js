// Every constant the beacon and its staleness rules use, in one place.
//
// PROPOSAL, NOT MEASURED. These are guesses made before the owner's app has run long enough to show what normal looks
// like. When it has, the numbers here are replaced with measurements and the label changes - not before. Nothing else
// in the beacon may hard-code a threshold: a constant in two places is a constant that disagrees with itself.
//
// No external service, no new dependency: this file is arithmetic over rows the app already writes.
const HOUR = 3600e3;

const CONFIG = {
  // The manifest's version. The client refuses a beacon whose schema_version it does not know: an old page must not
  // read a new server's answer as complete.
  schema_version: 1,

  // When the beacon runs. The MVP has no interval: page load, a visibility change, and an explicit user action. Any
  // staleness the owner accepts therefore comes from how often he opens the app, not from a timer.
  poll: { on_load: true, on_visibility: true, on_user_action: true, interval_ms: 0 },

  // How often each job is expected to run, and what it is called in a message. The cron is daily on Vercel's Hobby
  // plan, so every job here is daily; the field exists so a job with a different schedule does not have to lie.
  jobs: {
    expire: { every_ms: 24 * HOUR, label: 'reservation expiry' },
    reconcile: { every_ms: 24 * HOUR, label: 'payment reconciler' },
    invariants: { every_ms: 24 * HOUR, label: 'money invariants' },
    alert: { every_ms: 24 * HOUR, label: 'alert' }
  },

  // A job is overdue once this multiple of its schedule has passed since its last CLEAN CRON run. 1.5 gives the
  // platform's own lateness room without hiding a missed day.
  overdue_factor: 1.5,

  // Grace covers a job whose turn has not come yet, in the window after the FIRST CRON RUN. It is measured from the
  // first row with source = 'cron', never from a lazy run (a page load writes those) and never from "the job has not
  // run yet": a job with no cron row at all reads 'never', which is an alarm, not grace. The window expires with the
  // clock, so it cannot hide a job that died later.
  grace_ms: 48 * HOUR,

  // How long an acknowledgement stands before the console says it has lapsed. Nothing sends a notice in this app -
  // the bar and the console are the only signals - so this is a label on the row, not a promise of a message, and it
  // never changes what is true: a failing check is open and red whatever the window says.
  rearm_ms: 6 * HOUR,

  // The staleness the owner accepts as a result of the MVP's poll policy: if he does not open the app, the bar says
  // nothing at all - it is red until a beacon answers, so the failure mode is visible, not silent.
  accepted_staleness: 'the bar is red until a beacon answers; nothing is refreshed while the app is closed'
};

module.exports = { CONFIG, HOUR };
