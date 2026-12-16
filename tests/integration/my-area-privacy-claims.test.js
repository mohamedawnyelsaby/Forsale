// Every promise the privacy page makes that this area is responsible for, checked against what the code does.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { sql, reset, invoke } = require('./my-area-lib');

const PAGE = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'privacy.html'), 'utf8');

test('"We do not store your IP address" holds for the rate limiter', async () => {
  await reset();
  process.env.GEMINI_API_KEY = 'k';
  process.env.GEMINI_MODEL = 'gemini-2.5-flash';
  process.env.AI_PROVIDERS = 'gemini';
  global.fetch = async (u, o) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: String((o && o.body) || '').includes('Extract') ? '{}' : 'ok' }] } }] }) });
  const ai = require('../../api/ai');
  await invoke(ai, { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.9' }, body: { q: 'a flat in cairo', lang: 'en' } });

  const rows = await sql(`select key from rate_hits order by key`);
  console.log('   rate_hits keys after one question:', rows.map(r => r.key));
  const ipish = rows.map(r => r.key).filter(k => /\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/.test(k));
  assert.deepStrictEqual(ipish, [], 'the address is written to the database: ' + JSON.stringify(ipish));
});

test('the page says what happens to a question asked to Marwan', async () => {
  // "This page describes what the service actually does". A question is sent to a model provider outside Forsale.
  const saysWhere = /(gemini|groq|anthropic|model provider|third[- ]party (ai|model|provider)|ai provider)/i.test(PAGE);
  console.log('   page mentions where the question is processed:', saysWhere);
  assert.ok(saysWhere, 'the privacy page never says that a question to Marwan leaves Forsale for a model provider');
});

test('both languages describe multiple providers, cache reuse and what the limiter stores', () => {
  for (const [title, parts] of [
    ['Questions to Marwan', ['one or more AI providers', 'Google Gemini', 'Groq', 'Anthropic', 'draft listing', 'reuse answers']],
    ['الأسئلة إلى مروان', ['مزوّد أو أكثر', 'Google Gemini', 'Groq', 'Anthropic', 'مسودة إعلان', 'يعيد فورسيل استخدام']]
  ]) {
    const paragraph = PAGE.split(`<h2>${title}</h2>`)[1]?.split('</p>')[0] || '';
    for (const term of parts) assert.ok(paragraph.includes(term), `${title}: missing ${term}`);
  }
  assert.match(PAGE, /stores a hash derived from the request's IP address/);
  assert.match(PAGE, /قيمة تجزئة مشتقّة من عنوان IP للطلب/);
  assert.doesNotMatch(PAGE, /We do not store your IP address|لا نخزّن عنوان IP/);
});
