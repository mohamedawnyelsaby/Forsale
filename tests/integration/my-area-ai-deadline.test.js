// The filter call runs before the answer, and it walks the whole provider chain. What does it cost when the
// providers are slow? api/ai.js is deployed with maxDuration 30.
const test = require('node:test');
const assert = require('node:assert');
const { reset } = require('./my-area-lib');

process.env.GEMINI_API_KEY = 'k'; process.env.GROQ_API_KEY = 'k'; process.env.ANTHROPIC_API_KEY = 'k';
process.env.AI_PROVIDERS = 'gemini,groq,anthropic';

// A provider that never answers in time: real fetch with AbortSignal.timeout rejects with a TimeoutError.
global.fetch = (url, opts) => new Promise((_, reject) => {
  const s = opts && opts.signal;
  const fire = () => reject(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }));
  if (s) s.addEventListener('abort', fire);
});

const ai = require('../../api/ai');
const { understand } = require('../../api/_ai_filters');

test('the filter call alone stays inside the function budget', async () => {
  // AbortSignal.timeout's timer is unref'd, so the loop would empty while we wait for it
  const keep = setInterval(() => {}, 1000);
  await reset();
  const fns = ['gemini', 'groq', 'anthropic'].map(n => ai.PROVIDERS[n][1]);
  const t0 = Date.now();
  await understand('a two bedroom flat in cairo under 300 pi', fns);
  const ms = Date.now() - t0;
  clearInterval(keep);
  console.log('   understand() with three slow providers took', ms, 'ms; api/ai.js is deployed with maxDuration 30s');
  assert.ok(ms < 30000, `the filter call spent ${ms} ms before the answer was even asked for`);
});

