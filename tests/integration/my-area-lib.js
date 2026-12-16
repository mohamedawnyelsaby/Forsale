// My own harness: the real handlers, the real Postgres, no mocks of the data layer.
// The repo's real-database convention: TEST_DATABASE_URL, and a skip (never a silent pass) when it is not set.
const URL = String(process.env.TEST_DATABASE_URL || '').trim();
process.env.DATABASE_URL = URL || process.env.DATABASE_URL;
process.env.SESSION_SECRET = 'harness-secret';
process.env.LOG_LEVEL = 'error';
process.env.PI_API_KEY = 'harness-pi-key';
process.env.SHOW_SAMPLES = 'false';

const { Pool } = require('pg');
const pool = URL ? new Pool({ connectionString: URL, ssl: false }) : null;
const session = require('../../api/_session');

const sql = async (text, values = []) => { if (!pool) throw new Error('TEST_DATABASE_URL is not set'); return (await pool.query(text, values)).rows; };

async function reset() {
  await sql(`truncate table messages, reservation_reads, reservations, payments, listings, reports,
             company_members, photo_hashes, saved_searches, rate_hits, ai_cache, events, admin_audit,
             job_run_log, job_runs, beacon_runs, incidents, profiles restart identity cascade`);
}

const token = uid => session.issue({ uid, username: uid });

function req({ method = 'GET', query = {}, body, headers = {}, url = '/api/x' } = {}) {
  return { method, query, body, headers, url, originalUrl: url };
}

// Runs a real handler and resolves with { status, body }.
function invoke(handler, opts = {}) {
  const r = req(opts);
  const headers = { ...(opts.headers || {}) };
  if (opts.as) headers.authorization = 'Bearer ' + token(opts.as);
  r.headers = headers;
  return new Promise((resolve, reject) => {
    const out = { status: 200, headers: {}, headersSent: false };
    const res = {
      statusCode: 200,
      get headersSent() { return out.headersSent; },
      setHeader(k, v) { out.headers[k.toLowerCase()] = v; },
      status(c) { out.status = c; this.statusCode = c; return this; },
      json(b) { out.headersSent = true; out.body = b; resolve({ status: out.status, body: b }); return this; },
      send(b) { out.headersSent = true; out.body = b; resolve({ status: out.status, body: b }); return this; },
      end() { out.headersSent = true; resolve({ status: out.status, body: out.body }); }
    };
    Promise.resolve(handler(r, res)).then(() => {
      if (!out.headersSent) resolve({ status: out.status, body: out.body });
    }).catch(reject);
  });
}

module.exports = { sql, reset, invoke, token, pool };
