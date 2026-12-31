const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../api/config');

function publicConfig() {
  let result;
  config({ method: 'GET', headers: {}, query: {} }, { setHeader() {}, json(v) { result = v; } });
  return result;
}

test('production never enables fixtures, even with a stale flag; previews can opt in', () => {
  process.env.VERCEL_ENV = 'production';
  process.env.SHOW_SAMPLES = 'true';
  assert.equal(publicConfig().show_samples, false);
  assert.deepEqual(publicConfig().prices, {});
  process.env.VERCEL_ENV = 'preview';
  assert.equal(publicConfig().show_samples, true);
  assert.ok(Object.keys(publicConfig().prices).length);
  process.env.SHOW_SAMPLES = 'false';
  assert.equal(publicConfig().show_samples, false);
});

test('Marwan receives no sample listing data in production', async t => {
  process.env.VERCEL_ENV = 'production';
  process.env.SHOW_SAMPLES = 'true';
  process.env.AI_PROVIDERS = 'anthropic';
  process.env.ANTHROPIC_API_KEY = 'fixture';
  const messages = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(new URL(url).hostname, 'api.anthropic.com');
    messages.push(JSON.parse(options.body).messages[0].content);
    return { json: async () => ({ content: [{ text: 'No homes are listed yet.' }] }) };
  });
  // Issue 8: the AI cost caps fail closed, so this test needs a database that answers the shared counter. It has
  // nothing to do with sample listings; without it the endpoint answers 429 before it ever builds a prompt.
  const dbPath = require.resolve('../api/_db.js');
  const counts = new Map();
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, children: [], paths: [], exports: {
    configured: () => true,
    rest: async () => [],
    raw: async (text, values = []) => {
      const k = String(values[0]) + '|' + String(values[1]);
      const n = (counts.get(k) || 0) + 1;
      counts.set(k, n);
      return [{ n }];
    }
  } };
  // _limit.js captured the real (unconfigured) db when api/config.js loaded it, so it is dropped too.
  delete require.cache[require.resolve('../api/_limit')];
  delete require.cache[require.resolve('../api/ai')];
  const ai = require('../api/ai');
  let answer;
  await ai({ method:'POST', headers:{}, body:{ q:'What homes are available?' } }, { status() { return this; }, json(v) { answer=v; } });
  assert.match(answer.text, /No homes/);
  const prompt = messages.find(v => v.includes('All listings:'));
  assert.match(prompt, /All listings: \[\]/);
  assert.doesNotMatch(prompt, /Skyline Penthouse|Nile View Residence/);
});
