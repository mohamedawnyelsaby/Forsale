// Which optional migrations this database actually has.
//
// Every feature below arrived as a migration that a database may not have yet: the code degrades safely without it,
// which is why the degradation has to be visible somewhere. api/_fields.js logs the fallback it takes, and the
// key-protected /api/health reports this object, so "the badge columns are missing in production" is a fact someone
// can read rather than a mystery.
//
// One query, one round trip, booleans only: no row data, no names of people, nothing that would matter if the answer
// were seen. information_schema is scoped with current_schema() so a search_path change cannot make a present table
// look absent.
const FEATURES = {
  geo: { from: 'information_schema.columns', where: "table_name = 'listings' and column_name = 'lat'" },
  badge: { from: 'information_schema.columns', where: "table_name = 'profiles' and column_name = 'company_verified'" },
  deleted_at: { from: 'information_schema.columns', where: "table_name = 'profiles' and column_name = 'deleted_at'" },
  reservations: { from: 'information_schema.tables', where: "table_name = 'reservations'" },
  messages: { from: 'information_schema.tables', where: "table_name = 'messages'" },
  photo_hashes: { from: 'information_schema.tables', where: "table_name = 'photo_hashes'" },
  ai_cache: { from: 'information_schema.tables', where: "table_name = 'ai_cache'" },
  saved_searches: { from: 'information_schema.tables', where: "table_name = 'saved_searches'" },
  events: { from: 'information_schema.tables', where: "table_name = 'events'" },
  rate_hits: { from: 'information_schema.tables', where: "table_name = 'rate_hits'" },
  job_runs: { from: 'information_schema.tables', where: "table_name = 'job_runs'" },
  // T1 and T2. Both degrade quietly by design (the jobs still run, the beacon still answers), which is exactly why
  // their absence has to be visible here rather than inferred from a missing feature.
  job_run_log: { from: 'information_schema.tables', where: "table_name = 'job_run_log'" },
  incidents: { from: 'information_schema.tables', where: "table_name = 'incidents'" },
  // H5. beacon_runs is the heartbeat: the table that says when a page last asked. Without it in this probe, a dropped
  // table reads as a fact about the world - "no beacon has answered since this database was created" - when the truth
  // is that the record is gone. The beacon still answers without it (recordBeacon swallows its own errors), which is
  // exactly why its absence has to be visible here rather than inferred from a missing feature.
  beacon_runs: { from: 'information_schema.tables', where: "table_name = 'beacon_runs'" },
  // A2U. Without it the console's refund path refuses and says why, which is the safe direction; the probe is what
  // makes the missing migration visible instead of a mystery.
  payment_refunds: { from: 'information_schema.tables', where: "table_name = 'payment_refunds'" }
};

const sql = () => 'select ' + Object.entries(FEATURES)
  .map(([name, f]) => `exists (select 1 from ${f.from} where table_schema = current_schema() and ${f.where}) as "${name}"`)
  .join(', ');

async function probe(db) {
  if (!db || typeof db.raw !== 'function' || (db.configured && !db.configured())) return null;
  const rows = await db.raw(sql());
  const row = (rows && rows[0]) || {};
  const out = {};
  for (const name of Object.keys(FEATURES)) out[name] = row[name] === true;
  return out;
}

module.exports = { probe, sql, FEATURES };
