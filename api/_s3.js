// AWS Signature Version 4 for S3-style object storage (Neon Object Storage), with no SDK dependency.
//
// Pure functions: the signing key, the canonical request and the Authorization header are all derived from
// their inputs, so the construction can be unit-tested without a bucket. Whether a given service accepts the
// signature can only be proven against the real endpoint, which needs credentials.
const crypto = require('crypto');

const sha256hex = data => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

// AWS wants every byte outside A-Z a-z 0-9 - _ . ~ percent-encoded, which is stricter than encodeURIComponent.
const uriEncode = str => encodeURIComponent(str).replace(/[!*'()]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

// 2026-12-13T23:00:00.000Z -> { amz: 20261213T230000Z, date: 20261213 }
function stamps(date = new Date()) {
  const amz = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return { amz, date: amz.slice(0, 8) };
}

function canonicalUri(pathname) {
  const p = String(pathname || '/');
  return p.split('/').map((seg, i) => (i === 0 ? seg : uriEncode(seg))).join('/') || '/';
}

function signingKey(secretAccessKey, date, region, service = 's3') {
  return hmac(hmac(hmac(hmac('AWS4' + secretAccessKey, date), region), service), 'aws4_request');
}

// Signs a request and returns the headers to send with it. `headers` are the ones you also want on the wire
// (content-type, and x-amz-content-sha256 is added here). Any x-amz-* header you pass is signed too.
function signRequest({ method, url, body = '', headers = {}, region, service = 's3', accessKeyId, secretAccessKey, now = new Date() }) {
  const u = new URL(url);
  const { amz, date } = stamps(now);
  const payload = body === undefined || body === null ? '' : body;
  const payloadHash = sha256hex(payload);

  const all = {
    host: u.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amz,
    ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [String(k).toLowerCase(), String(v)]))
  };
  const names = Object.keys(all).sort();
  const canonicalHeaders = names.map(n => `${n}:${String(all[n]).trim()}\n`).join('');
  const signedHeaders = names.join(';');
  const query = [...u.searchParams.entries()]
    .map(([k, v]) => [uriEncode(k), uriEncode(v)])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');

  const canonicalRequest = [method.toUpperCase(), canonicalUri(u.pathname), query, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${date}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amz, scope, sha256hex(canonicalRequest)].join('\n');
  const signature = crypto.createHmac('sha256', signingKey(secretAccessKey, date, region, service)).update(stringToSign).digest('hex');

  return {
    ...all,
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    canonicalRequest,
    stringToSign,
    signature
  };
}

module.exports = { signRequest, signingKey, canonicalUri, stamps, uriEncode, sha256hex };
