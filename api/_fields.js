// The columns a listing is read with, in one place, so the public list and the dashboards cannot drift apart.
// lat/lng arrive with the T10 migration; a database without them still serves listings through SAFE, which does
// not name them, so deploying this code before the migration changes nothing a visitor can see.
//
// The company join carries the badge. The badge columns arrive with a migration, and a database that does not
// have them yet must still serve listings: every read falls back to the same query without them, so deploying
// this code before the migration changes nothing a visitor can see.
const FULL = 'id,owner_uid,posted_by,company_uid,title,city,type,price_pi,beds,baths,area,description,amenities,photos,status,created_at,lat,lng,owner:profiles(username),company:profiles(company_name,company_verified,company_verified_at)';
const SAFE = 'id,owner_uid,posted_by,company_uid,title,city,type,price_pi,beds,baths,area,description,amenities,photos,status,created_at,owner:profiles(username),company:profiles(company_name)';

const log = require('./_log');

const missing = e => e && (e.code === '42703' || e.code === '42P01' || e.status === 400);

// The fallback used to be silent: a database without the geo or badge migration still answered 200, and the only
// way to notice was to wonder why a map pin or a badge never appeared. One structured warning per process, with the
// feature and the columns that were dropped from the query, and never a row of data.
let warnedFallback = false;

// base is the query without select=, e.g. `status=eq.active&order=created_at.desc&limit=60`
async function rows(db, base) {
  try { return await db.rest('GET', 'listings', { query: `${base}&select=${FULL}` }); }
  catch (e) {
    if (!missing(e)) throw e;
    if (!warnedFallback) {
      warnedFallback = true;
      log.warn('schema_fallback', {
        feature: 'listings',
        dropped: 'lat,lng,company_verified,company_verified_at',
        code: e.code || e.status || ''
      });
    }
    return db.rest('GET', 'listings', { query: `${base}&select=${SAFE}` });
  }
}

// The public shape of a company, or null. Never the person who granted the badge, never the note: those are the
// owner's records, not a listing's credentials.
const companyOf = r => (r && r.company && r.company.company_name)
  ? { name: r.company.company_name, verified: Boolean(r.company.company_verified), verified_at: r.company.company_verified ? String(r.company.company_verified_at || '').slice(0, 10) : null }
  : null;

module.exports = { FULL, SAFE, rows, companyOf };
