// The real-PostgreSQL tests share this file.
//
// They run only when TEST_DATABASE_URL is set, and they never touch anything else: the app's own modules are pointed
// at that one URL, and every test starts from an empty schema. CI provides a postgres:16 service container; a
// developer can provide any disposable database. There is no default and no fallback to DATABASE_URL, so a machine
// configured for production cannot accidentally run these against it.
const fs = require('fs');
const path = require('path');

const url = () => String(process.env.TEST_DATABASE_URL || '').trim();

// The message a skipped test prints. It names what is missing and where to get it, so "skipped" never reads as "passed".
//
// Except in CI, where a skip is not a skip: a CI run that never touches a database prints the same green as one that
// tested every money path, and that is the failure nobody sees. So the environment decides, not the absence of a URL -
// an environment that says CI and has no URL gets an error, loudly, at load.
function skipReason(env = process.env) {
  if (String(env.TEST_DATABASE_URL || '').trim()) return false;
  const ci = String(env.CI || '').toLowerCase() === 'true'
    || String(env.GITHUB_ACTIONS || '').toLowerCase() === 'true'
    || String(env.CONTINUOUS_INTEGRATION || '').toLowerCase() === 'true';
  if (ci) {
    throw new Error('TEST_DATABASE_URL is not set, but this environment looks like CI (CI/GITHUB_ACTIONS). '
      + 'A skipped real-database suite is not a passing one: point TEST_DATABASE_URL at the postgres:16 service container.');
  }
  return 'TEST_DATABASE_URL is not set: the real-database tests are skipped (they need PostgreSQL 16; CI runs them against a postgres:16 service container)';
}
const SKIP = skipReason();

const schemaPath = path.join(__dirname, '..', '..', 'db', 'schema.sql');
const schemaSql = () => fs.readFileSync(schemaPath, 'utf8');

// A connection of our own, for the schema work and the reads a test wants to check independently of the app's code.
async function client() {
  if (!url()) throw new Error('TEST_DATABASE_URL is not set');
  const { Client } = require('pg');
  const c = new Client({ connectionString: url() });
  await c.connect();
  return c;
}

// Point the app at the test database and hand back its modules. The modules are cleared first: api/_db.js builds its
// pool once from DATABASE_URL, so a module left in the cache would still be pointing at whatever loaded it before.
// A rejected write is the hardest thing to diagnose from CI, where the only evidence is a log line: the app reports a
// sanitised "database rejected the request" plus the Postgres code, and nothing about what was sent. Every call the
// tests make through this wrapper names the table, the columns in the body and the code, so one CI run says what went
// wrong instead of three. It changes nothing about the call itself.
function explain(db) {
  return {
    ...db,
    rest: async (method, table, opts = {}) => {
      try {
        return await db.rest(method, table, opts);
      } catch (e) {
        const body = opts && opts.body;
        const columns = Array.isArray(body) ? 'array' : (body && typeof body === 'object' ? Object.keys(body).join(',') : '');
        throw new Error(`[integration] ${method} ${table} rejected (code ${e.code || 'none'}, status ${e.status || 'none'})`
          + (columns ? ` body columns [${columns}]` : '')
          + (opts && opts.query ? ` query "${opts.query}"` : '')
          + `: ${e.message}`);
      }
    }
  };
}

function app() {
  process.env.DATABASE_URL = url();
  for (const key of Object.keys(require.cache)) if (/\/api\/[^/]+\.js$/.test(key)) delete require.cache[key];
  const db = explain(require('../../api/_db.js'));
  return {
    db,
    pay: require('../../api/_pay.js'),
    jobs: require('../../api/_jobs.js'),
    reservations: require('../../api/_my_reservations.js'),
    admin: require('../../api/_my_admin.js'),
    search: require('../../api/_search.js'),
    own: require('../../api/_own.js')
  };
}

// The whole file in one statement, exactly as scripts/db-migrate.js sends it: dollar-quoted blocks are parsed by the
// server, not by something that splits on semicolons.
async function applySchema(c) {
  await c.query(schemaSql());
}

// Start from nothing, then apply. The schema is applied with `create table if not exists`, so on an existing database a
// schema edit is invisible: a dropped constraint or a changed column survives and the test proves nothing. Every test
// that must see the CURRENT schema starts here. It is also what lets a schema mutation actually fail.
async function rebuild(c) {
  await c.query('drop schema public cascade; create schema public;');
  await applySchema(c);
}

// Everything the schema is made of, in a shape two runs can be compared by. Ordered, so the comparison is exact.
async function catalog(c) {
  const q = async (text) => (await c.query(text)).rows;
  return {
    tables: await q(`select table_name from information_schema.tables
                      where table_schema = current_schema() and table_type = 'BASE TABLE' order by 1`),
    columns: await q(`select table_name, column_name, data_type, is_nullable, column_default
                       from information_schema.columns where table_schema = current_schema()
                       order by table_name, column_name`),
    constraints: await q(`select conrelid::regclass::text as tbl, conname, contype, pg_get_constraintdef(oid) as def
                           from pg_constraint where connamespace = current_schema()::regnamespace
                           order by 1, 2`),
    indexes: await q(`select tablename, indexname, indexdef from pg_indexes
                       where schemaname = current_schema() order by 1, 2`)
  };
}

// An empty database for the next test. Truncated by name from the catalog rather than a hard-coded list, so a table
// added later is emptied too instead of silently carrying rows into the next test.
async function reset(c) {
  const { rows } = await c.query(`select table_name from information_schema.tables
                                   where table_schema = current_schema() and table_type = 'BASE TABLE'`);
  const names = rows.map(r => `"${r.table_name}"`).join(', ');
  if (names) await c.query(`truncate ${names} restart identity cascade`);
}

const iso = (ms = 0) => new Date(Date.now() + ms).toISOString();

// A profile, a listing and a payment, written through the app's own data layer so the translator is exercised too.
async function profile(db, uid, extra = {}) {
  // role and account_role are stated rather than left to defaults: the constraint is explicit about what a profile
  // may be, and a test that relies on a default is testing the default, not the profile.
  await db.rest('POST', 'profiles', {
    body: { pi_uid: uid, username: uid, role: 'user', account_role: 'buyer', ...extra },
    prefer: 'resolution=ignore-duplicates'
  });
  return uid;
}

async function listing(db, id, owner, status = 'active', extra = {}) {
  await db.rest('POST', 'listings', {
    // type has no default and is not null: a listing without it is refused by the schema (23502), which is exactly
    // what the instrumented wrapper reported on the first CI runs.
    body: { id, owner_uid: owner, title: 'A flat in ' + id, city: 'Cairo', type: 'apt', price_pi: 100, status, photos: [], ...extra },
    prefer: 'resolution=ignore-duplicates'
  });
  return id;
}

async function payment(db, id, uid, kind, listingRef, status = 'approved', extra = {}) {
  await db.rest('POST', 'payments', {
    body: { pi_payment_id: id, uid, kind, listing_ref: listingRef, amount: 1, status, ...extra },
    prefer: 'resolution=ignore-duplicates'
  });
  return id;
}

const UUID = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

module.exports = { url, skipReason, SKIP, client, app, applySchema, rebuild, catalog, reset, schemaSql, iso, profile, listing, payment, UUID };
