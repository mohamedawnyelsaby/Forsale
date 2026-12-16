// The AI cost ceilings: what the "per account" counter is actually counting.
const test = require('node:test');
const assert = require('node:assert');
const { sql, reset, invoke } = require('./my-area-lib');

process.env.GEMINI_API_KEY = 'harness-gemini-key';
process.env.GEMINI_MODEL = 'gemini-2.5-flash';
process.env.AI_PROVIDERS = 'gemini';

global.fetch = async (url, opts) => {
  const body = String((opts && opts.body) || '');
  const text = body.includes('Extract search filters') ? '{"city":"Cairo"}' : 'A flat in Cairo.';
  return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) };
};

const ai = require('../../api/ai');
const ask = (n, uid, as) => invoke(ai, {
  method: 'POST', as,
  headers: { 'x-forwarded-for': `198.51.100.${n}`, 'content-type': 'application/json' },
  body: { q: 'question number ' + n, uid, lang: 'en' }
});

test('one signed-in account cannot dodge the daily ceiling by sending a different uid each time', async () => {
  await reset();
  const codes = [];
  for (let i = 1; i <= 35; i++) codes.push((await ask(i, 'chosen-by-the-caller-' + i, 'alice')).status);
  const ok = codes.filter(c => c === 200).length;
  console.log('   35 questions from one session, a fresh body uid and a fresh address each time ->', ok, 'answered');
  assert.ok(ok <= 30, `the account ceiling should stop a caller at 30 a day; ${ok} of 35 were answered`);
});

test('a caller with no session is counted by address, and 35 addresses is 35 callers', async () => {
  await reset();
  const codes = [];
  for (let i = 1; i <= 35; i++) codes.push((await ask(i, undefined, undefined)).status);
  console.log('   no session, 35 addresses ->', codes.filter(c => c === 200).length, 'answered');
  assert.strictEqual(codes.filter(c => c === 200).length, 35);
});

test('the account counter is keyed on the session uid, not on anything in the body', async () => {
  await reset();
  await ask(1, 'a-uid-i-invented', 'alice');
  const rows = await sql(`select key from rate_hits where key like 'ai-day:%'`);
  console.log('   the daily counters after one signed-in question:', rows.map(r => r.key));
  assert.deepStrictEqual(rows.map(r => r.key), ['ai-day:u:alice']);
});
