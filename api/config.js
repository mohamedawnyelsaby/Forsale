const { cfg, samplesEnabled } = require('./_data');
const db = require('./_db');
const log = require('./_log');
const { limit } = require('./_limit');
const { ipKey } = require('./_util');

// Public settings, and the place CSP reports land.
//
// The site sends Content-Security-Policy-Report-Only (see vercel.json), which only means anything if the reports
// arrive somewhere. Before this, the header had no report-uri, so a whole week of violations could be thrown away
// without a trace and "one clean week" could not be judged. GET is untouched: same body, same cache headers.
//
// POST ?csp=1 accepts a report and answers 204 whatever happens, because a browser must never see an error from a
// reporting endpoint. Nothing is stored and nothing is echoed: the only trace is one structured log line per report.
const MAX_BODY = 8 * 1024;
const REPORT_TYPES = /^(application\/csp-report|application\/reports\+json|application\/json)(\s*;|$)/i;

// A blocked URI is reduced to its origin and path: the query string of a third-party URL is not ours to keep, and a
// full URL with a token in it must never reach a log line. A document URI is reduced to the path, because the
// origin is always ours and the query string can carry a key.
function reduceBlocked(value) {
  const s = String(value || '').trim();
  if (!s) return '';
  if (/^(self|inline|eval|data|blob|filesystem|about|chrome-extension)$/i.test(s)) return s.toLowerCase();
  try { const u = new URL(s); return u.origin + u.pathname; } catch (e) { return s.split('?')[0].slice(0, 120); }
}
function reduceDocument(value) {
  const s = String(value || '').trim();
  if (!s) return '';
  try { return new URL(s).pathname.slice(0, 120) || '/'; } catch (e) { return s.split('?')[0].slice(0, 120); }
}

// Vercel parses a JSON body for application/json; a csp-report may arrive as either shape, and may arrive unparsed.
function parse(text) {
  try { return JSON.parse(text); } catch (e) { return null; }
}
function readBody(req) {
  return new Promise(resolve => {
    let settled = false;
    const finish = v => { if (!settled) { settled = true; resolve(v); } };
    if (req.body !== undefined && req.body !== null) {
      if (typeof req.body === 'object') return finish(req.body);
      // a platform that hands us an already-parsed body has not applied our limit, so the size is checked here too
      if (typeof req.body === 'string') return finish(Buffer.byteLength(req.body, 'utf8') > MAX_BODY ? null : parse(req.body));
      return finish(null);
    }
    if (typeof req.on !== 'function') return finish(null);
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY) { finish(null); try { req.destroy(); } catch (e) { /* already gone */ } return; }
      chunks.push(chunk);
    });
    req.on('end', () => finish(parse(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', () => finish(null));
    // a client that opens the request and never sends the body must not hold the function open
    const t = setTimeout(() => finish(null), 2000);
    if (t && typeof t.unref === 'function') t.unref();
  });
}

// Both shapes carry the same three facts under different names.
function factsOf(body) {
  if (!body) return null;
  const one = body['csp-report'] || (Array.isArray(body) ? body[0] && body[0].body : null) || body.body || body;
  if (!one || typeof one !== 'object') return null;
  return {
    directive: String(one['effective-directive'] || one.effectiveDirective || one['violated-directive'] || one.violatedDirective || '').slice(0, 60),
    blocked: reduceBlocked(one['blocked-uri'] || one.blockedURL || one.blockedUri || ''),
    document: reduceDocument(one['document-uri'] || one.documentURL || one.documentUri || '')
  };
}

async function report(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const type = String((req.headers || {})['content-type'] || '');
  if (!REPORT_TYPES.test(type)) return res.status(204).end();
  const ip = String(((req.headers || {})['x-forwarded-for'] || '')).split(',')[0].trim() || 'unknown';
  // Browsers retry and a broken page can report in a loop. Over the limit the report is dropped, not answered with
  // an error: the caller is a browser, and a 429 there would be noise, not information.
  // The ceiling comes first, before the body: a caller that is over it costs one counter bump, not an 8 KB read.
  // The body is still read (and bounded twice: by size in readBody, and by a two second timer for a client that
  // opens the request and goes away) for every report that is actually looked at.
  const allowed = await limit('csp:' + ipKey(ip), 60, 600).catch(() => true);
  if (!allowed) return res.status(204).end();
  const body = await readBody(req);
  const facts = factsOf(body);
  if (facts && (facts.directive || facts.blocked)) {
    log.info('csp_violation', { directive: facts.directive, blocked: facts.blocked, document: facts.document });
  }
  return res.status(204).end();
}

// Public settings. Sample fixtures are preview-only, regardless of the production SHOW_SAMPLES value.
module.exports = (req, res) => {
  const method = String((req.method || 'GET')).toUpperCase();
  const csp = String(((req.query || {}).csp) || '') === '1';
  if (csp && method === 'POST') return report(req, res);
  res.setHeader('Cache-Control', 'public, max-age=60');
  const show_samples = samplesEnabled();
  const settings = cfg();
  res.json({ ...settings, prices: show_samples ? settings.prices : {}, sandbox: process.env.PI_SANDBOX !== 'false', db: db.configured(), show_samples, contact_email: process.env.CONTACT_EMAIL || '', demo: process.env.VERCEL_ENV === 'preview' });
};
