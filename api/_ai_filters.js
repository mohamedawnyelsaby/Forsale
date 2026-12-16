// What a model is allowed to turn a question into: a small set of filters, checked one field at a time.
//
// The model is useful for understanding "a two-bedroom flat in Cairo under 300 pi" and useless as a source of
// truth. So it is asked for JSON, and every field of that JSON is then treated as untrusted text: unknown fields are
// dropped, values that are not on the whitelist are dropped rather than coerced, and anything left is handed to
// api/_search.js, which is the only thing that builds SQL. A model that returns nonsense, or that has been talked
// into returning SQL, produces no filters at all and the answer falls back to what Marwan did before.
const { DEMO_UIDS } = require('./_own');

const TYPES = ['apt', 'villa', 'com', 'land'];
const SORTS = ['newest', 'price_asc', 'price_desc'];
const MAX_TEXT = 60;

const text = v => {
  const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return s && s.length <= MAX_TEXT ? s : null;
};
const num = (v, min, max) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

// Every field here is also a field api/_search.js understands. Nothing else is accepted, whatever the model sends.
function validate(raw) {
  const out = {}, dropped = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { filters: out, dropped: ['*'] };
  const city = text(raw.city);
  if (city) out.city = city; else if (raw.city !== undefined && raw.city !== null) dropped.push('city');
  if (TYPES.includes(String(raw.type))) out.type = String(raw.type); else if (raw.type !== undefined) dropped.push('type');
  const min = num(raw.min_price, 0, 1e9), max = num(raw.max_price, 0, 1e9);
  if (min !== null) out.min_price = min; else if (raw.min_price !== undefined) dropped.push('min_price');
  if (max !== null) out.max_price = max; else if (raw.max_price !== undefined) dropped.push('max_price');
  if (min !== null && max !== null && min > max) { delete out.min_price; delete out.max_price; dropped.push('min_price', 'max_price'); }
  const beds = num(raw.beds, 0, 50);
  if (beds !== null && Number.isInteger(beds)) out.beds = beds; else if (raw.beds !== undefined) dropped.push('beds');
  if (raw.available === true || raw.available === 1 || raw.available === '1') out.available = 1;
  else if (raw.available !== undefined && raw.available !== null && raw.available !== false) dropped.push('available');
  if (SORTS.includes(String(raw.sort))) out.sort = String(raw.sort); else if (raw.sort !== undefined) dropped.push('sort');
  for (const k of Object.keys(raw)) {
    if (!['city', 'type', 'min_price', 'max_price', 'beds', 'available', 'sort'].includes(k)) dropped.push(k);
  }
  // a limit the model cannot set: the answer context is bounded by the caller, not by the model
  return { filters: out, dropped: [...new Set(dropped)] };
}

// The prompt asks for one object and nothing else. It is not a security boundary: validate() is.
const INSTRUCTIONS = 'Extract search filters from the user\'s question as strict JSON with only these keys: '
  + 'city (string, a city or country name as written), type (one of "apt","villa","com","land"), '
  + 'min_price and max_price (numbers in Pi), beds (integer), available (true only if the user asks for homes that are '
  + 'not reserved), sort (one of "newest","price_asc","price_desc"). Omit any key the question does not state. '
  + 'Answer with the JSON object only: no prose, no markdown, no code fences. If the question states no filters, answer {}.';

function parseJson(raw) {
  let t = String(raw == null ? '' : raw).trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const i = t.indexOf('{'), j = t.lastIndexOf('}');
  if (i === -1 || j === -1 || j < i) return null;
  try { return JSON.parse(t.slice(i, j + 1)); } catch (e) { return null; }
}

// A provider that hangs is as bad as one that is down, and the chain is walked twice per request (once here, once
// for the answer). This call gets a deadline of its own: the whole point of the filters is that losing them is
// harmless - the answer falls back to the plain context - so the one thing it must never do is spend the request's
// budget waiting. `within` bounds each attempt to what is left of the deadline.
const within = (promise, ms) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Object.assign(new Error('filter budget spent'), { code: 'deadline' })), Math.max(1, ms));
  promise.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
});

// Ask the provider chain for the JSON, then validate whatever came back. A provider that fails is not fatal: the
// caller simply gets no filters and answers as it did before.
async function understand(question, providers, deadline = Date.now() + 8000) {
  const q = String(question || '').slice(0, 500).trim();
  if (!q) return { filters: {}, dropped: [], raw: null };
  let raw = null;
  for (const call of providers) {
    const left = deadline - Date.now();
    if (left <= 0) break;   // out of time: no filters, and the answer is built without them
    try {
      const out = await within(call(`${INSTRUCTIONS}\n\nQuestion: ${q}`), left);
      if (out) { raw = out; break; }
    } catch (e) { /* next provider */ }
  }
  const parsed = parseJson(raw);
  const v = validate(parsed);
  return { ...v, raw: parsed };
}

module.exports = { validate, understand, parseJson, INSTRUCTIONS, TYPES, SORTS, DEMO_UIDS };
