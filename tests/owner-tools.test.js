// The owner's tools: granting the admin role, the mainnet placeholder gate, and the Telegram alert sink.
//
// These are the scripts a person runs by hand at the moment they matter, so the tests are about the refusals: no
// --yes, no such profile, a demo account, a placeholder in a live page. A tool that does the wrong thing quietly is
// worse than one that does nothing.
const test = require('node:test')
const statusWrite = require('./helpers/status-write.js');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { run } = require('../scripts/make-admin.js');
const { scan } = require('../scripts/check-mainnet.js');

function fakeDb(profiles) {
  const calls = [];
  return {
    calls,
    configured: () => true,
    rest: async (method, table, { query = '', body } = {}) => {
      calls.push({ method, table, query, body });
      if (table === 'profiles' && method === 'GET') {
        const m = /(pi_uid|username)=eq\.([^&]+)/.exec(query);
        if (!m) return [];
        return profiles.filter(p => String(p[m[1]]) === decodeURIComponent(m[2]));
      }
      if (table === 'profiles' && method === 'PATCH') return [{ ok: true }];
      if (table === 'admin_audit' && method === 'POST') return [{ id: 'a1' }];
      return [];
    }
  };
}

test('make-admin grants the role, prints before and after, and writes the audit row', async () => {
  const db = fakeDb([{ pi_uid: 'u-1', username: 'sally', role: null }]);
  const r = await run({ action: 'grant', who: 'sally', db });
  assert.equal(r.code, 0);
  assert.match(r.out.join('\n'), /sally \(u-1\): role \(none\) -> admin/);
  const patch = db.calls.find(c => c.method === 'PATCH');
  assert.equal(patch.body.role, 'admin');
  const audit = db.calls.find(c => c.table === 'admin_audit');
  assert.equal(audit.body.action, 'admin-grant');
  assert.equal(audit.body.target, 'u-1');
});

test('make-admin finds the account by pi_uid as well as by username', async () => {
  const db = fakeDb([{ pi_uid: 'u-2', username: 'omar', role: null }]);
  const r = await run({ action: 'grant', who: 'u-2', db });
  assert.equal(r.code, 0);
  assert.match(r.out.join('\n'), /omar/);
});

test('make-admin refuses a profile that does not exist, and changes nothing', async () => {
  const db = fakeDb([]);
  const r = await run({ action: 'grant', who: 'nobody', db });
  assert.equal(r.code, 1);
  assert.match(r.out.join('\n'), /has to sign in to the app once/);
  assert.equal(db.calls.some(c => c.method === 'PATCH'), false);
  assert.equal(db.calls.some(c => c.table === 'admin_audit'), false);
});

test('make-admin refuses a demo account', async () => {
  const db = fakeDb([{ pi_uid: 'demo_seller', username: 'demo', role: null }]);
  const r = await run({ action: 'grant', who: 'demo', db });
  assert.equal(r.code, 1);
  assert.match(r.out.join('\n'), /demo account/);
  assert.equal(db.calls.some(c => c.method === 'PATCH'), false);
});

test('make-admin is a no-op when the role is already what was asked for', async () => {
  const db = fakeDb([{ pi_uid: 'u-3', username: 'kate', role: 'admin' }]);
  const r = await run({ action: 'grant', who: 'kate', db });
  assert.equal(r.code, 0);
  assert.match(r.out.join('\n'), /already admin, nothing changed/);
  assert.equal(db.calls.some(c => c.table === 'admin_audit'), false, 'no audit row for a change that did not happen');
});

test('make-admin revokes, and a bad action is refused with the usage line', async () => {
  const db = fakeDb([{ pi_uid: 'u-4', username: 'lee', role: 'admin' }]);
  const r = await run({ action: 'revoke', who: 'lee', db });
  assert.equal(r.code, 0);
  assert.equal(db.calls.find(c => c.method === 'PATCH').body.role, null);
  assert.equal(db.calls.find(c => c.table === 'admin_audit').body.action, 'admin-revoke');

  const bad = await run({ action: 'promote', who: 'lee', db });
  assert.equal(bad.code, 2);
  assert.match(bad.out.join('\n'), /usage:/);
});

test('the mainnet gate finds a live placeholder and ignores one mentioned in backticks', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mainnet-'));
  fs.mkdirSync(path.join(root, 'public'));
  fs.mkdirSync(path.join(root, 'docs'));
  fs.writeFileSync(path.join(root, 'public', 'terms.html'), '<p>governed by [[GOVERNING_LAW]]</p>\n');
  fs.writeFileSync(path.join(root, 'docs', 'MAINNET.md'), 'Replace `[[GOVERNING_LAW]]` before launch.\n');
  fs.writeFileSync(path.join(root, 'README.md'), '# nothing here\n');
  const hits = scan(root);
  assert.equal(hits.length, 1, 'only the live one counts');
  assert.equal(hits[0].file, path.join('public', 'terms.html'));
  assert.equal(hits[0].placeholder, '[[GOVERNING_LAW]]');
  assert.equal(hits[0].line, 1);

  fs.writeFileSync(path.join(root, 'public', 'terms.html'), '<p>governed by the law of Egypt</p>\n');
  assert.deepEqual(scan(root), [], 'a clean tree reports nothing');
  fs.rmSync(root, { recursive: true, force: true });
});

test('the telegram sink sends counts only, and its token never reaches a log or an error', async () => {
  const { alertTelegram } = require('../api/_jobs.js');
  const token = 'BOT-TOKEN-abcdefghijklmnopqrstuvwxyz0123456789';
  process.env.ALERT_TELEGRAM_BOT_TOKEN = token;
  process.env.ALERT_TELEGRAM_CHAT_ID = '424242';

  const sent = [];
  const fakeFetch = async (url, opts) => { sent.push({ url, opts }); return { ok: true, status: 200 }; };
  const out = await alertTelegram({ unapplied: 2, refund_due: 1, oldest_minutes: 90 }, fakeFetch);
  assert.deepEqual(out, { ok: true, status: 200 });
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /api\.telegram\.org\/bot.*\/sendMessage/);
  const body = JSON.parse(sent[0].opts.body);
  assert.equal(body.chat_id, '424242');
  assert.match(body.text, /2 payment\(s\) unapplied/);
  assert.match(body.text, /1 awaiting a refund/);
  assert.match(body.text, /oldest 90 min/);
  assert.equal(/u-|txid|@/.test(body.text), false, 'counts only, no identifiers');

  // a failure returns a fixed sentence: e.message could carry the URL, and the URL carries the token
  const logs = [];
  const realError = console.error;
  console.error = (...a) => { logs.push(a.join(' ')); };
  const failed = await alertTelegram({ unapplied: 1, refund_due: 0 }, async () => { throw new Error('connect failed to ' + token); });
  console.error = realError;
  assert.deepEqual(failed, { ok: false, error: 'telegram unreachable' });
  assert.equal(JSON.stringify(failed).includes(token), false);
  assert.equal(logs.join('\n').includes(token), false);

  delete process.env.ALERT_TELEGRAM_BOT_TOKEN; delete process.env.ALERT_TELEGRAM_CHAT_ID;
  assert.equal(await alertTelegram({ unapplied: 1, refund_due: 0 }, fakeFetch), null, 'unset means no-op');
});
