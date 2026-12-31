// A sign-in that cannot write the profile must still sign the person in, and must not do it silently.
//
// The write was wrapped in a bare .catch(() => {}): if it failed, the session was issued, no profile row existed, and
// nothing anywhere said so. The first symptom would be a dashboard that cannot find the person, or a role that cannot
// be granted, with the wrong thing being investigated. One structured line fixes the silence; the sign-in keeps working.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = 'test-secret-for-login-profile';

function boot({ profileError, profileReadError } = {}) {
  const calls = [];
  const counts = new Map();   // issue 8: the shared rate-limit counter this fake has to answer
  const db = {
    configured: () => true,
    rest: async (method, table, opts = {}) => {
      calls.push({ method, table, body: opts.body });
      if (table === 'profiles' && method === 'GET' && profileReadError) throw profileReadError;
      if (table === 'profiles' && method === 'POST' && profileError) throw profileError;
      return [];
    },
    raw: async (text, values = []) => {
    // Issue 8: the shared rate-limit counter. A fake that answers [] here reads as "no count", and the closed limits
    // then refuse the request - which is how these tests started failing with 429 after the cap became atomic.
    if (/^delete from rate_hits/i.test(String(text))) return [];
    const k = String(values[0]) + '|' + String(values[1]);
    const n = (counts.get(k) || 0) + 1;
    counts.set(k, n);
    return [{ n }];
  }
  };
  const dbPath = require.resolve('../api/_db.js');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db, children: [], paths: [] };
  for (const m of ['../api/login.js', '../api/_limit.js', '../api/_log.js', '../api/_session.js']) delete require.cache[require.resolve(m)];

  // the Pi verification: App Studio does not know this app, Pi's /v2/me answers with the verified identity
  const realFetch = global.fetch;
  global.fetch = async (url) => {
    if (String(url).includes('appstudio')) return { ok: false, status: 404, text: async () => 'no' };
    return { ok: true, status: 200, json: async () => ({ uid: 'u-real-uid', username: 'blackstyle' }) };
  };
  const handler = require('../api/login.js');
  return { handler, calls, restore: () => { global.fetch = realFetch; } };
}

const res = () => ({ c: 200, body: null, status(c) { this.c = c; return this; }, json(j) { this.body = j; return this; }, setHeader() {} });
const req = () => ({ method: 'POST', url: '/api/login', headers: { 'x-forwarded-for': '203.0.113.7' }, body: { accessToken: 'tok-abcdefghijklmnop' } });

function capture() {
  const lines = [];
  const realLog = console.log, realErr = console.error;
  console.log = (...a) => lines.push(a.join(' '));
  console.error = (...a) => lines.push(a.join(' '));
  return { lines, restore: () => { console.log = realLog; console.error = realErr; } };
}
const parsed = lines => lines.map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);

test('a failed profile write is logged once, with the code and nothing about the person', async () => {
  const { handler, restore } = boot({ profileError: Object.assign(new Error('duplicate key value violates unique constraint "profiles_pkey"'), { code: '23505' }) });
  const cap = capture();
  const r = res();
  await handler(req(), r);
  cap.restore(); restore();

  assert.equal(r.c, 200, 'the sign-in still succeeds');
  assert.match(String(r.body.sessionToken), /\S+/, 'a session is still issued');

  const warned = parsed(cap.lines).filter(l => l.event === 'profile_write_failed');
  assert.equal(warned.length, 1, 'exactly one line');
  assert.equal(warned[0].level, 'warn');
  assert.equal(warned[0].code, '23505');
  const line = JSON.stringify(warned[0]);
  assert.equal(/u-real-uid|blackstyle|duplicate key/.test(line), false, 'no uid, no username, no message in the line');
});

test('a successful sign-in logs nothing about the profile', async () => {
  const { handler, restore } = boot();
  const cap = capture();
  const r = res();
  await handler(req(), r);
  cap.restore(); restore();
  assert.equal(r.c, 200);
  assert.equal(parsed(cap.lines).filter(l => l.event === 'profile_write_failed').length, 0);
});

test('a profile read that fails does not put a deleted account back', async () => {
  // api/login.js:122 answered null when the profiles read itself failed, and the upsert at :129 ran anyway: a
  // database blip during sign-in could restore the username of an account that had been deleted.
  const { handler, calls, restore } = boot({ profileReadError: new Error('the database is not answering') });
  const cap = capture();
  const r = res();
  await handler(req(), r);
  cap.restore(); restore();

  assert.equal(r.c, 200, 'the sign-in still succeeds: a profile write is not worth refusing entry over');
  assert.match(String(r.body.sessionToken), /\S+/);
  assert.equal(calls.filter(c => c.table === 'profiles' && c.method === 'POST').length, 0,
    'and nothing was written on a read we could not make');
  const warned = parsed(cap.lines).filter(l => l.event === 'profile_read_failed');
  assert.equal(warned.length, 1, 'the failed read is one line, not silence');
  assert.equal(/u-real-uid|blackstyle|database is not answering/.test(JSON.stringify(warned[0])), false, 'and it names nobody');
});
