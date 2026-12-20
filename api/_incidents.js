// Incidents: one row per thing that is wrong, with the transitions the review asked for.
//
//   raise      -> open (a repeat bumps raised_count, and a resolved row reopens at once: if the check is failing now,
//                 the incident is open now. rearm_after is kept for notification, not for the state the console reads)
//   acknowledge-> acknowledged. A human has seen it. It is still wrong, and it is still red.
//   resolve    -> resolved. Only ever called because the underlying check passed, never because someone clicked.
//
// Every transition is one statement, so two callers cannot interleave into a state neither of them meant. Nothing here
// repairs money or changes a listing: an incident is a record, not an action.
const log = require('./_log');
const { CONFIG } = require('./_beacon_config');

const STATES = ['open', 'acknowledged', 'resolved'];
const why = e => String((e && e.message) || e).slice(0, 120);
const crypto = require('crypto');

// The subject is the identity of an incident: it is how the same problem is found again, and it is half of the unique
// key. So it is required, and it is never silently cut - two different subjects that share their first two hundred
// characters would otherwise become one row and one of them would be invisible.
//
// Up to 200 characters it is stored whole. Longer than that, the row carries a readable head plus a hash of the whole
// string: still unique, still deterministic, and short enough for the unique index to hold.
const SUBJECT_MAX = 200;
function subjectKey(v) {
  const raw = String(v == null ? '' : v).trim();
  if (!raw) throw new TypeError('an incident needs a subject');
  if (raw.length <= SUBJECT_MAX) return raw;
  return raw.slice(0, SUBJECT_MAX - 17) + '#' + crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

// Every kind of incident this code can raise, and what a human does about it. A registry rather than a string in five
// places: a console that lists kinds from here cannot show one nobody knows how to fix, and a new kind is one line.
const KINDS = {
  job: 'a job has not finished a cron run when it should have',
  invariant: 'a money invariant does not hold',
  paid_not_fulfilled: 'a payment recorded as paid that bought nothing'
};
const clean = v => String(v == null ? '' : v).slice(0, 200);

// Raise, or bump. `now` is passed in so a test can move the clock without waiting for it.
async function raise(db, { kind, subject = '', note = null, now = new Date() } = {}) {
  const at = now instanceof Date ? now.toISOString() : String(now);
  const rows = await db.raw(
    `insert into incidents (kind, subject, state, first_raised_at, last_raised_at, raised_count, note)
     values ($1, $2, 'open', $3, $3, 1, $4)
     on conflict (kind, subject) do update set
       -- A check that is failing NOW is open, whatever the row said a minute ago. The re-arm window is not a rule about
       -- what is true; it is a rule about how often a person hears about it, and it belongs to raised_count and to
       -- notification, not to the state the console reads. Reopening only after the window left the bar red with an
       -- empty incident list, and the console then blamed the beacon itself.
       raised_count    = incidents.raised_count + 1,
       last_raised_at  = excluded.last_raised_at,
       note            = coalesce(excluded.note, incidents.note),
       -- reopen at once, with no re-arm delay: the check is failing now, so the incident is open now.
       state           = case when incidents.state = 'resolved' then 'open' else incidents.state end,
       resolved_at     = case when incidents.state = 'resolved' then null else incidents.resolved_at end,
       -- an acknowledgement is a human saying they have seen it. It survives a repeat; only a resolve clears it.
       acknowledged_at = case when incidents.state = 'resolved' then null else incidents.acknowledged_at end,
       acknowledged_by = case when incidents.state = 'resolved' then null else incidents.acknowledged_by end
     returning *`,
    [clean(kind), subjectKey(subject), at, note == null ? null : clean(note)]
  );
  return (Array.isArray(rows) && rows[0]) || null;
}

// A human has seen it. That is all it means: the state is still wrong and the bar is still red.
async function acknowledge(db, { kind, subject = '', by = null, now = new Date() } = {}) {
  const at = now instanceof Date ? now.toISOString() : String(now);
  // The quiet window is written onto the row, not kept in the code: "when does this speak again" has to be readable
  // from the incident itself, or the only way to know is to read the source, and a test cannot fail for the right
  // reason. A repeat raise still reopens/bumps the row - the window governs notification, not truth.
  const quietUntil = new Date(new Date(at).getTime() + CONFIG.rearm_ms).toISOString();
  const rows = await db.raw(
    // Any unresolved state, not only 'open': the second acknowledgement of the same report - the one that says "yes,
    // and again" - matched nothing and wrote nothing, so the console showed an acknowledged row nobody could re-ack.
    `update incidents set state = 'acknowledged', acknowledged_at = $3, acknowledged_by = $4, rearm_after = $5
      where kind = $1 and subject = $2 and state <> 'resolved'
      returning *`,
    [clean(kind), subjectKey(subject), at, by == null ? null : clean(by), quietUntil]
  );
  return (Array.isArray(rows) && rows[0]) || null;
}

// The check passed. This is the only path to 'resolved', and it is the caller's job to have actually checked.
async function resolve(db, { kind, subject = '', now = new Date() } = {}) {
  const at = now instanceof Date ? now.toISOString() : String(now);
  const rearm = new Date(new Date(at).getTime() + CONFIG.rearm_ms).toISOString();
  const rows = await db.raw(
    `update incidents set state = 'resolved', resolved_at = $3, rearm_after = $4
      where kind = $1 and subject = $2 and state <> 'resolved'
      returning *`,
    [clean(kind), subjectKey(subject), at, rearm]
  );
  // Nothing matched: there is no incident for this subject, or it is already resolved. Either way this is not an
  // error and there is nothing to report - and no second statement to find out. The follow-up select here ran twelve
  // times on every healthy beacon call, every one of them matching nothing.
  return (Array.isArray(rows) && rows[0]) || null;
}

// Everything that is still wrong. A resolved incident is history, not a problem.
// The flag matters: a list cut at the limit with no word about it reads as "that is all of them".
async function openIncidents(db, { limit = 100 } = {}) {
  const n = Math.max(1, Math.min(500, Number(limit) || 100));
  const rows = await db.raw(
    `select kind, subject, state, first_raised_at, last_raised_at, raised_count, note, acknowledged_at, acknowledged_by, rearm_after
       from incidents where state <> 'resolved' order by last_raised_at desc limit ${n + 1}`
  );
  const all = (Array.isArray(rows) ? rows : []).map(r => ({
    kind: r.kind, subject: r.subject, state: r.state, raised_count: Number(r.raised_count) || 0,
    first_raised_at: r.first_raised_at, last_raised_at: r.last_raised_at,
    note: r.note || null, acknowledged_at: r.acknowledged_at || null, acknowledged_by: r.acknowledged_by || null,
    rearm_after: r.rearm_after || null
  }));
  return { items: all.slice(0, n), truncated: all.length > n };
}

// Bring the table in line with what the checks just found. This is the wiring: a failing check raises, a passing check
// resolves, and 'unknown' does nothing at all - we did not ask, so we cannot say it is better.
//
// It never throws. An incidents table that does not exist yet must not turn the beacon red (the check itself is what
// says red) and must not turn it green either; the failure is logged and counted.
async function sync(db, { staleness = null, invariants = null, now = new Date() } = {}) {
  const out = { raised: [], resolved: [], failed: 0 };
  const doRaise = async (kind, subject, note) => {
    try { await raise(db, { kind, subject, note, now }); out.raised.push(kind + ':' + subject); }
    catch (e) { out.failed++; log.warn('incident_raise_failed', { kind, subject, error: why(e) }); }
  };
  const doResolve = async (kind, subject) => {
    try { await resolve(db, { kind, subject, now }); out.resolved.push(kind + ':' + subject); }
    catch (e) { out.failed++; log.warn('incident_resolve_failed', { kind, subject, error: why(e) }); }
  };
  if (staleness && staleness.available !== false && staleness.jobs) {
    for (const name of Object.keys(staleness.jobs)) {
      const st = staleness.jobs[name] && staleness.jobs[name].state;
      // 'never' is raised too: a job that has never run is the most likely real failure there is - a cron that was
      // never configured - and it is not a quiet state. 'grace' stays quiet: the cron is running, this job's turn has
      // not come, and the grace window already separates "too new to know" from "never ran".
      // 'future' is raised by name too: a run dated ahead is a broken clock or a bad write, and it must be a named
      // incident rather than a red bar with an empty list.
      if (st === 'failed' || st === 'overdue' || st === 'never' || st === 'future') await doRaise('job', name, st);
      else if (st === 'ok') await doResolve('job', name);
    }
  }
  if (invariants && typeof invariants === 'object') {
    if (invariants.unavailable > 0) {
      // An invariant we could not check is not a passing one, so nothing is resolved on its behalf.
      await doRaise('invariant', 'unavailable', (invariants.unavailable_checks || []).slice(0, 10).join(','));
    } else {
      // And when every check runs again, that incident closes: an incident no repair can close is how the owner learns
      // to stop reading the list.
      await doResolve('invariant', 'unavailable');
    }
    if (invariants.unavailable === 0 && invariants.checks) {
      for (const name of Object.keys(invariants.checks)) {
        const c = invariants.checks[name];
        if (!c || c.count == null) continue;
        if (Number(c.count) > 0) await doRaise('invariant', name, 'count=' + Number(c.count));
        else await doResolve('invariant', name);
      }
    }
  }
  return out;
}

// T7. Every class of thing that can be wrong is either detected by a check or declared blind, in both languages, and
// the console renders the list. A class with neither is a silent hole: the owner reads an empty incident list and
// concludes nothing is wrong, when the truth is that nothing is watching.
//
// `detected_by` names the check that would catch it. `blind` says plainly what this system cannot see. One of the two
// must be present for every class, and the test fails the build when a class has neither.
const BLIND_SPOTS = [
  { class: 'money_invariants', detected_by: 'the ten money checks', en: 'Checked every beacon call and every daily run.', ar: 'تُفحص مع كل نداء بيكون وكل تشغيل يومي.' },
  { class: 'job_heartbeats', detected_by: 'job_run_log staleness', en: 'A job that has not run when it should is an incident.', ar: 'المهمة التي لم تعمل في وقتها تُصبح بلاغًا.' },
  { class: 'paid_not_fulfilled', detected_by: 'the daily scan', en: 'A payment that bought nothing is recorded and never repaired.', ar: 'الدفع الذي لم يشترِ شيئًا يُسجَّل ولا يُصلَح تلقائيًا.' },
  {
    class: 'inside_pi',
    blind: true,
    en: 'What happens inside Pi after we hand over a payment is not visible here. We see Pi\'s record when we ask for it, and nothing between our requests.',
    ar: 'ما يحدث داخل Pi بعد تسليم الدفع غير مرئي من هنا. نرى سجل Pi عند السؤال فقط، ولا نرى ما بين الطلبات.'
  },
  {
    class: 'browser_client',
    blind: true,
    en: 'A page that never loads, or a browser that blocks our script, cannot report on itself. What we do have is the heartbeat: every answer is recorded, so the console shows how long ago any page last asked, and an empty incident list is shown with that age rather than as a fact about now. What the heartbeat cannot say is why it stopped - a page that failed to load and an owner who has not opened the app for two days look identical from here.',
    ar: 'الصفحة التي لا تُحمَّل، أو المتصفح الذي يمنع سكربتنا، لا يستطيع الإبلاغ عن نفسه. ما لدينا هو النبض: كل إجابة تُسجَّل، فتعرض اللوحة كم مضى على آخر سؤال من أي صفحة، وتُعرض قائمة البلاغات الفارغة مع هذا العمر لا كحقيقة عن اللحظة. وما لا يستطيع النبض قوله هو السبب: صفحة فشل تحميلها ومالك لم يفتح التطبيق يومين يبدوان من هنا بالشكل نفسه.'
  },
  {
    class: 'notifications',
    blind: true,
    en: 'Nothing sends a notice. There is no email, no push, no bot and no pager: the bar and the console are the only signals, so an incident is seen when the owner next opens the app and not before.',
    ar: 'لا شيء يرسل تنبيهًا: لا بريد ولا إشعار ولا بوت ولا جهاز تنبيه. الشريط واللوحة هما الإشارتان الوحيدتان، فيُرى البلاغ عند فتح المالك للتطبيق في المرة التالية وليس قبلها.'
  },
  {
    class: 'legal_pages',
    blind: true,
    en: 'privacy.html and terms.html carry no bar and no check: there is no session there to authorise one.',
    ar: 'صفحتا الخصوصية والشروط بلا شريط وبلا فحص: لا توجد جلسة هناك تُصرّح بذلك.'
  }
];

function blindSpots() { return BLIND_SPOTS.map(b => ({ ...b })); }

module.exports = { raise, acknowledge, resolve, openIncidents, sync, subjectKey, blindSpots, BLIND_SPOTS, STATES, KINDS };
