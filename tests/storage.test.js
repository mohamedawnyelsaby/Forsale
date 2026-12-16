// Object storage: the URL and key construction, the configuration contract, and the signing that cannot be
// checked without a bucket. What this proves is that the pieces are built and deterministic; that Neon accepts
// the signature needs real credentials, and that is stated in the report rather than pretended here.
const test = require('node:test'), assert = require('node:assert/strict');
const { signRequest, signingKey, canonicalUri, stamps, uriEncode } = require('../api/_s3');

const STORAGE_ENV = ['OBJECT_STORAGE_URL', 'OBJECT_STORAGE_BUCKET', 'OBJECT_STORAGE_REGION', 'OBJECT_STORAGE_ACCESS_KEY_ID', 'OBJECT_STORAGE_SECRET_ACCESS_KEY'];
const fresh = () => { for (const k of STORAGE_ENV) delete process.env[k]; delete require.cache[require.resolve('../api/_db.js')]; return require('../api/_db.js'); };

function withStorage(extra = {}) {
  const db = fresh();                      // clears the storage env first
  Object.assign(process.env, {
    OBJECT_STORAGE_URL: 'https://br-example-abc.neon.tech/',
    OBJECT_STORAGE_ACCESS_KEY_ID: 'AKIATESTKEY',
    OBJECT_STORAGE_SECRET_ACCESS_KEY: 'test-secret',
    ...extra
  });
  return db;
}

test('configuration is explicit about what is missing', async () => {
  const db = fresh();
  assert.deepEqual(db.storageConfig().missing, ['OBJECT_STORAGE_URL', 'OBJECT_STORAGE_ACCESS_KEY_ID', 'OBJECT_STORAGE_SECRET_ACCESS_KEY']);
  assert.throws(() => db.publicUrl('u1/a.jpg'), /object storage is not configured/);
  await assert.rejects(() => db.upload('u1/a.jpg', Buffer.from('x'), 'image/jpeg'), /object storage is not configured/);
  await assert.rejects(() => db.bucketExists(), /object storage is not configured/);
  for (const k of STORAGE_ENV) delete process.env[k];
});

test('publicUrl: endpoint trailing slash trimmed, bucket defaulted, key cleaned', () => {
  const db = withStorage();
  assert.equal(db.publicUrl('u1/a.jpg'), 'https://br-example-abc.neon.tech/listing-photos/u1/a.jpg');
  assert.equal(db.publicUrl('/u1/a.jpg'), 'https://br-example-abc.neon.tech/listing-photos/u1/a.jpg');
  assert.equal(db.publicUrl('u1/a.jpg'), db.publicUrl('/u1/a.jpg'));
  const custom = withStorage({ OBJECT_STORAGE_BUCKET: 'forsale-photos' });
  assert.equal(custom.publicUrl('u1/a.jpg'), 'https://br-example-abc.neon.tech/forsale-photos/u1/a.jpg');
  for (const k of STORAGE_ENV) delete process.env[k];
});

test('object keys cannot escape the bucket', () => {
  const db = withStorage();
  assert.equal(db.objectKey('/u1/a.jpg'), 'u1/a.jpg');
  for (const bad of ['', '/', '../other/a.jpg', 'u1/../../x.jpg', 'u1/a b.jpg', 'a'.repeat(401)]) {
    assert.throws(() => db.objectKey(bad), /invalid object path/, JSON.stringify(bad));
  }
  for (const k of STORAGE_ENV) delete process.env[k];
});

test('stamps and uri encoding follow the AWS rules', () => {
  assert.deepEqual(stamps(new Date('2026-12-13T23:00:05.123Z')), { amz: '20261213T230005Z', date: '20261213' });
  assert.equal(uriEncode("a b!*'()~"), 'a%20b%21%2A%27%28%29~');
  assert.equal(canonicalUri('/listing-photos/u1/a b.jpg'), '/listing-photos/u1/a%20b.jpg');
});

test('the signing key is a deterministic HMAC chain', () => {
  const a = signingKey('secret', '20261213', 'aws-eu-central-1');
  const b = signingKey('secret', '20261213', 'aws-eu-central-1');
  assert.deepEqual(a, b);
  assert.equal(a.length, 32);
  assert.notDeepEqual(a, signingKey('secret', '20261214', 'aws-eu-central-1'));
  assert.notDeepEqual(a, signingKey('other', '20261213', 'aws-eu-central-1'));
});

test('signRequest produces the AWS4-HMAC-SHA256 header shape and signs every header it sends', () => {
  const now = new Date('2026-12-13T23:00:05.123Z');
  const s = signRequest({
    method: 'PUT', url: 'https://br-example-abc.neon.tech/listing-photos/u1/a.jpg', body: Buffer.from('hello'),
    headers: { 'content-type': 'image/jpeg' }, region: 'aws-eu-central-1', accessKeyId: 'AKIATESTKEY', secretAccessKey: 'test-secret', now
  });
  assert.match(s.authorization, /^AWS4-HMAC-SHA256 Credential=AKIATESTKEY\/20261213\/aws-eu-central-1\/s3\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/);
  assert.equal(s['x-amz-date'], '20261213T230005Z');
  assert.equal(s['x-amz-content-sha256'], require('crypto').createHash('sha256').update('hello').digest('hex'));
  for (const h of ['content-type', 'host', 'x-amz-content-sha256', 'x-amz-date']) assert.ok(s.authorization.includes(h), `signed headers include ${h}`);
  // canonical request: method, uri, empty query, headers, signed list, payload hash
  assert.equal(s.canonicalRequest.split('\n')[0], 'PUT');
  assert.equal(s.canonicalRequest.split('\n')[1], '/listing-photos/u1/a.jpg');
  assert.equal(s.canonicalRequest.split('\n')[2], '');
  assert.equal(s.stringToSign.split('\n')[0], 'AWS4-HMAC-SHA256');
  assert.equal(s.stringToSign.split('\n')[2], '20261213/aws-eu-central-1/s3/aws4_request');
});

test('signing is stable for the same request and changes with the body or the time', () => {
  const base = { method: 'PUT', url: 'https://e.test/b/k.jpg', region: 'aws-eu-central-1', accessKeyId: 'AK', secretAccessKey: 'sk', now: new Date('2026-12-13T23:00:05.123Z') };
  const one = signRequest({ ...base, body: Buffer.from('one') });
  const two = signRequest({ ...base, body: Buffer.from('one') });
  const three = signRequest({ ...base, body: Buffer.from('two') });
  assert.equal(one.signature, two.signature);
  assert.notEqual(one.signature, three.signature);
  const later = signRequest({ ...base, body: Buffer.from('one'), now: new Date('2026-12-13T23:00:06.123Z') });
  assert.notEqual(one.signature, later.signature);
});

test('the bucket root is a URL, so the three callers that asked for it get an answer', () => {
  // publicUrl('') means "the prefix every object lives under": og:image, the duplicate-photo flag and account deletion's
  // photo sweep all ask for it. objectKey refused an empty key, each caller caught the refusal, and each degraded in
  // silence - no og:image ever, needs_review never set, photos left in the bucket after a deletion that reported
  // success. The root is answered here; a real key still goes through objectKey.
  const db = withStorage();
  assert.equal(db.publicUrl(''), 'https://br-example-abc.neon.tech/listing-photos/');
  assert.equal(db.publicUrl(null), 'https://br-example-abc.neon.tech/listing-photos/');
  assert.equal(db.publicUrl('/'), 'https://br-example-abc.neon.tech/listing-photos/');
  assert.equal(db.publicUrl('u1/a.jpg'), 'https://br-example-abc.neon.tech/listing-photos/u1/a.jpg');
  assert.equal(db.publicUrl('/u1/a.jpg'), 'https://br-example-abc.neon.tech/listing-photos/u1/a.jpg');
  // and a real key keeps its guarantees
  assert.throws(() => db.publicUrl('u1/../secret'), /invalid object path/);
  assert.throws(() => db.publicUrl('u1/a b.jpg'), /invalid object path/);
});
