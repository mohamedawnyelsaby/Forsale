// Structured logs: one JSON line per event, for a machine to read and a person to grep.
//
// What this file enforces rather than merely asks for:
// - A token, key, cookie, authorization header, session, Pi transaction id or request body never reaches a
//   line. A field whose name looks like one of those is replaced with "[redacted]" before the line is built,
//   and an opaque string long enough to be a credential is cut out of an error message too.
// - A route is logged without its query string: this app carries keys in query strings (?key=, ?job=).
// - Every request gets an id - Vercel's own when it sends one, a random one otherwise - and the same id is
//   returned in the x-request-id header, so a report of a problem can be matched to the line that describes it.
//
// Optional Sentry: only when SENTRY_DSN is set, and only if @sentry/node is installed. It is not a dependency
// of this project, so the module is loaded defensively and its absence is a no-op, never an error at request
// time. See the README section "Logs and error reporting" for how to switch it on.
const crypto = require('crypto');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const MAX_STRING = 200;

const threshold = () => {
  const raw = String(process.env.LOG_LEVEL || 'info').toLowerCase();
  return LEVELS[raw] || LEVELS.info;
};

// Names that must never carry a value into a log line.
const SENSITIVE = /(token|secret|key|passw|authorization|cookie|session|txid|tx_id|body|dsn|signature|credential)/i;
// A string that looks like a credential: long, unbroken, base64/hex/JWT shaped. Forty characters is the generic
// backstop - it is also the length at which an underscore-joined identifier (an incident subject, a job name) stops
// being a word, so lowering it would redact the app's own vocabulary.
const OPAQUE = /[A-Za-z0-9_\-\.]{40,}/g;

// A credential is usually shorter than that. These are the shapes keys are actually issued at: a provider prefix
// with a short body, a bearer token, a bare hex secret. Each is anchored on something a word does not have - a
// prefix, an auth scheme, or a hex run with no vowels to speak of - so ordinary prose and identifiers survive.
const SECRET_SHAPES = [
  /\b(?:sk|pk|rk)_(?:live|test|prod)_[A-Za-z0-9]{2,}\b/g,   // Stripe-style secret/publishable key
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{8,}\b/g,            // GitHub token
  /\bgithub_pat_[A-Za-z0-9_]{10,}\b/g,                       // GitHub fine-grained token
  /\bxox[abposr]-[A-Za-z0-9-]{8,}\b/g,                       // Slack token
  /\b(?:AKIA|ASIA)[0-9A-Z]{12,}\b/g,                         // AWS access key id
  /\b[0-9a-f]{32,}\b/g                                       // a bare hex secret: a key, a txid, a hash
];
const AUTH_SCHEME = /\b(Bearer)\s+[A-Za-z0-9._~+\/=\-]{8,}/gi;

const scrubString = s => {
  const cut = s.length > MAX_STRING ? s.slice(0, MAX_STRING) + '...' : s;
  let out = cut.replace(AUTH_SCHEME, (m, scheme) => scheme + ' [redacted]');
  for (const shape of SECRET_SHAPES) out = out.replace(shape, '[redacted]');
  return out.replace(OPAQUE, '[redacted]');
};

function clean(value, depth = 0) {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return scrubString(value);
  if (depth > 3) return '[deep]';
  if (Array.isArray(value)) return value.slice(0, 20).map(v => clean(v, depth + 1)).filter(v => v !== undefined);
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE.test(k)) { out[k] = '[redacted]'; continue; }
      const c = clean(v, depth + 1);
      if (c !== undefined) out[k] = c;
    }
    return out;
  }
  return scrubString(String(value));
}

// The line itself. Returned as well as written, so a test can assert on it without capturing stdout.
function emit(level, event, fields) {
  if ((LEVELS[level] || LEVELS.info) < threshold()) return null;
  const line = {
    ts: new Date().toISOString(),
    level,
    event: String(event || 'event').slice(0, 80),
    ...(clean(fields) || {})
  };
  const text = JSON.stringify(line);
  if (level === 'error' || level === 'warn') console.error(text); else console.log(text);
  return line;
}

const debug = (event, fields) => emit('debug', event, fields);
const info = (event, fields) => emit('info', event, fields);
const warn = (event, fields) => emit('warn', event, fields);
const error = (event, fields) => emit('error', event, fields);

// The path only. A query string here can hold a key, and a log line is a file that outlives the request.
const route = req => String((req && (req.url || req.originalUrl)) || '').split('?')[0].slice(0, 120) || '/';

function requestId(req) {
  const headers = (req && req.headers) || {};
  const given = String(headers['x-vercel-id'] || headers['x-request-id'] || '');
  if (given) return given.replace(/[^A-Za-z0-9:_\-]/g, '').slice(0, 60);
  return crypto.randomBytes(8).toString('hex');
}

// One line per finished request: method, route, status, duration, and the error when there was one.
function request({ requestId: id, req, res, ms, status, err }) {
  const code = Number(status || (res && res.statusCode) || 0);
  const fields = {
    requestId: id,
    method: String((req && req.method) || '').slice(0, 10),
    route: route(req),
    status: code,
    ms: Number.isFinite(ms) ? ms : undefined
  };
  if (err) fields.error = { name: String(err.name || 'Error'), message: String(err.message || '') };
  if (code >= 500) return emit('error', 'request', fields);
  if (code >= 400) return emit('warn', 'request', fields);
  return emit('info', 'request', fields);
}

// Lazily built once per instance; null means "not configured", which is the normal case here.
let sentryState;
function sentry() {
  if (sentryState !== undefined) return sentryState;
  sentryState = null;
  if (!process.env.SENTRY_DSN) return null;
  try {
    const S = require('@sentry/node');
    S.init({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.VERCEL_ENV || 'development',
      sendDefaultPii: false,
      maxBreadcrumbs: 0,
      tracesSampleRate: 0,
      // Nothing from the request travels: no headers, no cookies, no body, no query string.
      beforeSend(event) {
        if (event.request) {
          event.request = { method: event.request.method, url: String(event.request.url || '').split('?')[0] };
        }
        if (event.extra) event.extra = clean(event.extra);
        return event;
      }
    });
    sentryState = S;
  } catch (e) {
    emit('warn', 'sentry_unavailable', { reason: String(e.message || e) });
  }
  return sentryState;
}

// Report a server error to Sentry when it is configured. Returns false when it is not, which is the default.
function capture(err, context) {
  const S = sentry();
  if (!S) return false;
  try {
    S.withScope(scope => {
      if (context && context.route) scope.setTag('route', context.route);
      if (context && context.requestId) scope.setTag('requestId', context.requestId);
      if (context && context.paymentId) scope.setTag('paymentId', String(context.paymentId));
      S.captureException(err);
    });
    return true;
  } catch (e) {
    emit('warn', 'sentry_capture_failed', { reason: String(e.message || e) });
    return false;
  }
}

module.exports = { emit, debug, info, warn, error, request, requestId, route, capture, clean, sentry };
