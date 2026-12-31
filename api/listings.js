const db = require('./_db');
const log = require('./_log');
const { requireUser, optionalUser, requireActive, isSuspended } = require('./_auth');
const { wrap, httpErr, enc, UUID } = require('./_util');
const { canManage, companyOf, isMember, NOT_DEMO, DEMO_UIDS } = require('./_own');
const F = require('./_fields');
const { publicPoint } = require('./_geo');
const { limit } = require('./_limit');

const TYPES = ['apt', 'villa', 'com', 'land'];
const AMENITIES = ['elev', 'sec', 'park', 'view', 'smart', 'pool', 'sea', 'garden', 'balc', 'ac', 'road', 'util'];
// kept for the modules that still import it; reads go through api/_fields.js
const FIELDS = F.FULL;

// The point on the map, and who gets to see how precise it is.
//
// A public page carries it rounded to three decimals, about 110 metres: enough to show the neighbourhood, too
// coarse to walk to a particular door. The person who posted the listing, and the company that owns it, get the
// value as it was stored, because they are the ones who placed it.
const pointOrNull = v => (v === null || v === undefined || v === '' ? null : Number(v));

const pub = (r, precise) => ({
  id: r.id, title: r.title, city: r.city, type: r.type, price_pi: Number(r.price_pi), beds: r.beds, baths: r.baths,
  area: Number(r.area), description: r.description, amenities: r.amenities || [], photos: r.photos || [], status: r.status,
  seller: (r.owner && r.owner.username) || '', created_at: r.created_at,
  lat: precise ? pointOrNull(r.lat) : publicPoint(r.lat),
  lng: precise ? pointOrNull(r.lng) : publicPoint(r.lng),
  // the company behind a listing, and nothing more about it than its name and its badge
  seller_company: F.companyOf(r)
});

// A photo that was already uploaded by another account is a signal for a human, never a refusal: the listing is
// saved, and needs_review is set for the admin console. The mapping from a photo URL to its hash row is derived here,
// from the object key under our own storage prefix, so nothing the browser sends can hide it.
async function photoFlag(photos, uid) {
  let base;
  try { base = db.publicUrl(''); } catch (e) { return false; }
  const keys = (photos || []).map(u => String(u)).filter(u => u.startsWith(base) && !u.includes('..'))
    .map(u => u.slice(base.length)).filter(Boolean);
  if (!keys.length) return false;
  // the hashes of this account's own photos, then whether any of those images also sits under another account
  const mine = await db.rest('GET', 'photo_hashes', { query: `path=in.(${keys.map(k => enc(k)).join(',')})&owner_uid=eq.${enc(uid)}&select=hash` }).catch(e => { log.warn('read_failed', { where: 'listings', error: String((e && e.message) || e).slice(0, 120) }); return []; });
  const hashes = [...new Set(mine.map(r => String(r.hash)))].filter(h => /^[0-9a-f]{64}$/.test(h));
  if (!hashes.length) return false;
  const other = await db.rest('GET', 'photo_hashes', { query: `hash=in.(${hashes.join(',')})&owner_uid=neq.${enc(uid)}&select=hash&limit=1` }).catch(e => { log.warn('read_failed', { where: 'listings', error: String((e && e.message) || e).slice(0, 120) }); return []; });
  return other.length > 0;
}

function clean(b, uid, partial) {
  const o = {}, has = k => b[k] !== undefined;
  const str = (k, min, max) => { const v = String(b[k]).replace(/\s+/g, ' ').trim(); if (v.length < min || v.length > max) throw httpErr(400, `${k} must be ${min}-${max} characters`); return v; };
  const num = (k, min, max, int) => { const v = Number(b[k]); if (!Number.isFinite(v) || v < min || v > max || (int && !Number.isInteger(v))) throw httpErr(400, `${k} is invalid`); return v; };
  if (!partial || has('title')) o.title = str('title', 3, 80);
  if (!partial || has('city')) o.city = str('city', 2, 80);
  if (!partial || has('type')) { if (!TYPES.includes(b.type)) throw httpErr(400, 'type is invalid'); o.type = b.type; }
  if (!partial || has('price_pi')) o.price_pi = num('price_pi', 1, 1e9);
  if (has('beds')) o.beds = num('beds', 0, 50, true);
  if (has('baths')) o.baths = num('baths', 0, 50, true);
  if (has('area')) o.area = num('area', 0, 1e7);
  if (has('description')) { const d = String(b.description).trim(); if (d.length > 2000) throw httpErr(400, 'description is too long'); o.description = d; }
  if (has('amenities')) { if (!Array.isArray(b.amenities)) throw httpErr(400, 'amenities is invalid'); o.amenities = [...new Set(b.amenities.map(String).filter(a => AMENITIES.includes(a)))]; }
  // A point is both numbers or neither: half a coordinate is not a place. The database refuses that shape too, so
  // it is refused here first, with a message, instead of surfacing as a constraint violation. Clearing a point is
  // two explicit nulls, not a missing field, so a partial update cannot wipe one by accident.
  if (has('lat') !== has('lng')) throw httpErr(400, 'lat and lng go together');
  if (has('lat')) {
    const empty = v => v === null || v === '';
    if (empty(b.lat) && empty(b.lng)) { o.lat = null; o.lng = null; }
    else {
      const lat = Number(b.lat), lng = Number(b.lng);
      if (empty(b.lat) || empty(b.lng) || !Number.isFinite(lat) || !Number.isFinite(lng)) throw httpErr(400, 'lat and lng must both be numbers');
      if (lat < -90 || lat > 90) throw httpErr(400, 'lat is out of range');
      if (lng < -180 || lng > 180) throw httpErr(400, 'lng is out of range');
      // stored to about 10 cm; the rounding a visitor sees happens on the way out, not here
      o.lat = Math.round(lat * 1e6) / 1e6;
      o.lng = Math.round(lng * 1e6) / 1e6;
    }
  }
  if (has('photos')) {
    if (!Array.isArray(b.photos) || b.photos.length > 10) throw httpErr(400, 'up to 10 photos');
    const prefix = db.publicUrl(uid + '/');
    o.photos = b.photos.map(String);
    if (o.photos.some(u => !u.startsWith(prefix) || u.includes('..') || u.length > 400)) throw httpErr(400, 'photo url is not allowed');
    // A thumbnail is a variant of a photo, never a photo of its own: it may only appear as the -t.jpg sibling of a
    // full image in the same list. That keeps a listing from pointing at a 400px file and calling it the home.
    const full = new Set(o.photos.filter(u => !/-t\.jpg$/.test(u)));
    if (o.photos.some(u => /-t\.jpg$/.test(u) && !full.has(u.replace(/-t\.jpg$/, '.jpg')))) throw httpErr(400, 'a thumbnail must belong to one of its own photos');
  }
  return o;
}

/* The seller's record, said neutrally: the month they joined, and how many reservations on their listings were
   confirmed versus released or expired. Two facts, no verdict: the page never says "good" or "bad", and below three
   resolved reservations the counts are not shown at all, because two is not a record, it is a coincidence.
   One parameterized aggregate, cached for a minute per seller, no uid in the payload and no buyer information in it.
   Demo accounts are excluded in both directions: their fixtures are not evidence about anyone. */
const TRUST_TTL_MS = 60e3;
const TRUST_MIN_RESOLVED = 3;
const trustCache = new Map();
const trustKey = r => (r.company_uid ? 'c:' + r.company_uid : 'u:' + r.owner_uid);

async function sellerTrust(db, row) {
  const key = trustKey(row);
  const hit = trustCache.get(key);
  if (hit && Date.now() - hit.at < TRUST_TTL_MS) return hit.value;
  const column = row.company_uid ? 'company_uid' : 'owner_uid';
  const uid = String(row.company_uid || row.owner_uid || '');
  if (!uid) return null;
  const [counts, profile] = await Promise.all([
    db.raw(
      `select count(*) filter (where r.status in ('confirmed','cancelled','expired'))::int as resolved,
              count(*) filter (where r.status = 'confirmed')::int as confirmed,
              count(*) filter (where r.status in ('cancelled','expired'))::int as released
         from reservations r
         join listings l on l.id = r.listing_id
        where l.${column} = $1
          and l.owner_uid <> all($2::text[])
          and r.buyer_uid <> all($2::text[])`,
      [uid, DEMO_UIDS]
    ).catch(e => { log.warn('read_failed', { where: 'listings', error: String((e && e.message) || e).slice(0, 120) }); return []; }),
    db.rest('GET', 'profiles', { query: `pi_uid=eq.${enc(uid)}&select=created_at` }).catch(e => { log.warn('read_failed', { where: 'listings', error: String((e && e.message) || e).slice(0, 120) }); return []; })
  ]);
  const c = (counts && counts[0]) || {};
  const resolved = Number(c.resolved) || 0;
  const since = profile && profile[0] && profile[0].created_at ? String(profile[0].created_at).slice(0, 7) : null;
  const value = {
    member_since: since,
    confirmed: resolved >= TRUST_MIN_RESOLVED ? Number(c.confirmed) || 0 : null,
    released: resolved >= TRUST_MIN_RESOLVED ? Number(c.released) || 0 : null
  };
  trustCache.set(key, { at: Date.now(), value });
  if (trustCache.size > 500) trustCache.clear();   // a bound, not a leak
  return value;
}

const TRANSITIONS = { hidden: ['active', 'hidden'], active: ['hidden', 'active'], sold: ['active', 'hidden'], deleted: ['pending_payment', 'active', 'hidden', 'sold', 'flagged'] };

/* Issue 2. A home that someone is paying for is no longer only the seller's to change.

   PATCH accepted every field whatever the listing's state, so a seller could raise the price, rewrite the
   description, move the pin or swap the photos after the buyer had paid, and the buyer's terms were whatever the
   listing said when they next looked. The five groups below are the terms the money is for; they are frozen from
   the moment a claim exists (held, paid or confirmed) and while the home is reserved or sold.

   The other fields are not frozen: a title, a bed count or an amenity is not what the reservation was bought
   against, and blocking them would make an ordinary correction impossible during the seven days a home is held.
   Every one of them is still in terms_snapshot on the reservation (api/_hold.js), so any later change is a diff a
   human can read rather than a dispute about what the page used to say. */
const TERMS_LOCKED = { price_pi: 'price', description: 'description', city: 'location', lat: 'location', lng: 'location', area: 'size', photos: 'photos' };
const CLAIMED = ['held', 'paid', 'confirmed'];

/* Issue 3. A status change used to be a read followed by a write with nothing holding the two together: the status was
   read at the top of this branch, then written at the bottom, and anything that happened in between was overwritten.
   A reservation landing in that gap was the expensive case - the home was marked hidden or deleted while a buyer's
   payment was in flight, and the reservation then pointed at a home that was no longer for sale.

   One statement closes it. The row moves only if its status is still the one that was read AND no live claim exists,
   because a held home keeps its 'active' status on purpose (the hold is the claim, not the status), so a status guard
   alone would let a hide through while someone is paying. No row back means the world moved: 409, and the seller is
   told to reload rather than being told their change was saved. */
const COLUMN = /^[a-z_]+$/;
async function statusWrite(db, id, expected, patch) {
  const keys = Object.keys(patch).filter(k => COLUMN.test(k));
  if (!keys.length) return null;
  const sets = keys.map((k, i) => `"${k}" = $${i + 3}`).join(', ');
  const rows = await db.raw(
    `update listings set ${sets}
      where id = $1 and status = $2
        and not exists (select 1 from reservations where listing_id = $1 and status in ('held','paid','confirmed'))
      returning id`,
    [id, expected, ...keys.map(k => patch[k])]
  );
  return rows && rows[0] ? rows[0] : null;
}
const CONFLICT = 'this listing changed while you were editing it - it is no longer in the state you saw, or someone is buying it - so nothing was saved: reload and try again';

module.exports = wrap(async (req, res) => {
  if (!db.configured()) return res.status(503).json({ error: 'database not configured', configured: false });
  const id = req.query && req.query.id;

  if (req.method === 'GET') {
    // /listing/<uuid> (vercel.json rewrites it here): the real page, with this listing's own preview in the head so a
    // shared link renders a card. A listing a visitor could not open gets the plain shell with the site's generic
    // preview, so a stale link advertises nothing and points at no image.
    if (String((req.query && req.query.format) || '') === 'html') {
      const { page } = require('./_og');
      let row = null;
      if (id && UUID.test(String(id))) row = (await F.rows(db, `id=eq.${id}`))[0] || null;
      // a suspended seller's listing is not advertised, even as a preview card: the same rule as the list below
      if (row && String(row.status) === 'active' && await isSuspended(row.owner_uid)) row = null;
      const html = page(req, row);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
      return res.status(200).send(html);
    }
    if (id) {
      if (!UUID.test(id)) throw httpErr(400, 'invalid id');
      const r = (await F.rows(db, `id=eq.${id}`))[0];
      if (!r) throw httpErr(404, 'not found');
      // A listing that is not live, or one a demo account owns, is visible only to whoever may manage it: the
      // poster, or its company's team. A visitor gets the same 404 either way, so a fixture can never be opened.
      // One lookup answers both questions: whether this viewer may see a listing that is not live, and whether they
      // are entitled to the exact point rather than the rounded one.
      const u = await optionalUser(req);
      const member = u && r.company_uid ? await isMember(db, r.company_uid, u.uid) : false;
      const mine = canManage(u, r, member);
      if ((r.status !== 'active' || DEMO_UIDS.includes(String(r.owner_uid))) && !mine) throw httpErr(404, 'not found');
      // defense in depth: even if a suspended seller's listing still says 'active', it is not on offer
      if (r.status === 'active' && !mine && await isSuspended(r.owner_uid)) throw httpErr(404, 'not found');
      const trust = await sellerTrust(db, r).catch(e => { log.warn('read_failed', { where: 'listings', error: String((e && e.message) || e).slice(0, 120) }); return null; });
      return res.json({ ...pub(r, mine), seller_trust: trust });
    }
    // Search, filters and keyset pagination live in api/_search.js: a search needs row-value comparisons and a
    // generated tsvector, which the translator cannot express, so that module is one of the two allowed users of
    // db.raw. A reserved home is still worth seeing (it carries a badge), and ?available=1 narrows the list.
    const page = await require('./_search').search(req.query || {});
    res.setHeader('Cache-Control', 'public, s-maxage=20, stale-while-revalidate=60');
    // map passes (row, index, array): `map(pub)` handed every row's index to pub's `precise` argument, so row 0 was
    // rounded for the public and every row after it went out with the seller's exact door, on a cached public endpoint.
    return res.json({ listings: page.listings.map(r => pub(r)), next: page.next });
  }

  const user = await requireUser(req);
  // A suspended account can still read everything it could read before, and can still see why; it cannot publish.
  if (req.method === 'POST' || req.method === 'PATCH' || req.method === 'DELETE') requireActive(user);

  if (req.method === 'POST') {
    const o = clean(req.body || {}, user.uid, false);
    /* Issue 8. The daily cap used to be a count followed by an insert, so twenty-one requests arriving together all
       read the same count and all inserted. It is now the shared atomic counter (api/_limit.js, one row per key per
       window bumped by an upsert), and it fails closed: a database that cannot answer refuses the listing rather than
       letting an unlimited number through. The counter is taken after clean() has validated the body, so a rejected
       body costs nothing, and it is taken before the insert, so a failed insert costs one of the day's twenty - the
       safe direction for a cap. */
    if (!(await limit('listing-day:' + user.uid, 20, 86400, { failClosed: true }))) throw httpErr(429, 'daily listing limit reached');
    // The count stays as a backstop for a counter that was reset (a fresh rate_hits table, or listings posted before
    // this change). The counter is what holds under concurrency; the count is what holds after a reset.
    const since = new Date(Date.now() - 864e5).toISOString();
    const recent = await db.rest('GET', 'listings', { query: `owner_uid=eq.${enc(user.uid)}&created_at=gte.${enc(since)}&select=id` });
    if (recent.length >= 20) throw httpErr(429, 'daily listing limit reached');
    await db.rest('POST', 'profiles', { body: { pi_uid: user.uid, username: user.username }, prefer: 'resolution=merge-duplicates' });
    // a company account, or a member posting on its behalf, puts the listing under the company; everyone else
    // keeps it personal. posted_by always records the person, so a company dashboard can say who posted what.
    const company_uid = await companyOf(db, user.uid).catch(e => { log.warn('read_failed', { where: 'listings', error: String((e && e.message) || e).slice(0, 120) }); return null; });
    const body = { ...o, owner_uid: user.uid, posted_by: user.uid, company_uid, status: 'pending_payment' };
    if (o.photos && o.photos.length && await photoFlag(o.photos, user.uid)) body.needs_review = true;
    const row = (await db.rest('POST', 'listings', { body, prefer: 'return=representation' }))[0];
    // insert ... returning * carries no profiles or company embed, so the shape a create answered with had an empty
    // seller and a null company while the read path had both. Answer through the same read; fall back to the row.
    const shaped = await F.rows(db, `id=eq.${row.id}`).then(r => r[0]).catch(() => null);
    return res.status(201).json(pub(shaped || row, true));
  }

  if (req.method === 'PATCH' || req.method === 'DELETE') {
    if (!UUID.test(String(id))) throw httpErr(400, 'invalid id');
    const cur = (await db.rest('GET', 'listings', { query: `id=eq.${id}&select=id,owner_uid,company_uid,status` }))[0];
    if (!cur) throw httpErr(404, 'not found');
    // the poster, or a member of the company that owns it. Nothing in the browser can widen this.
    const member = cur.company_uid ? await isMember(db, cur.company_uid, user.uid) : false;
    if (!canManage(user, cur, member)) throw httpErr(403, 'not your listing');
    const b = req.method === 'DELETE' ? { status: 'deleted' } : (req.body || {});
    const o = clean(b, user.uid, true);
    if (b.status !== undefined) {
      if (!TRANSITIONS[b.status] || !TRANSITIONS[b.status].includes(cur.status)) throw httpErr(400, 'status change not allowed');
      o.status = b.status;
    }
    // A home whose sale is confirmed is not advertised again. Re-listing it offers the same home twice while the buyer
    // holds a confirmed reservation on it; undoing a sale is a decision on the reservation, not on the listing.
    if (o.status === 'active') {
      const confirmed = await db.rest('GET', 'reservations', { query: `listing_id=eq.${id}&status=eq.confirmed&select=id&limit=1` });
      if (confirmed && confirmed.length) throw httpErr(409, 'this home has a confirmed reservation: release it before re-listing');
    }
    // Issue 2: the terms of a home someone is paying for are frozen. One read decides it, and only when a protected
    // field is actually in the request, so an ordinary edit of a claimed listing costs nothing extra.
    if (req.method === 'PATCH') {
      const touched = [...new Set(Object.keys(TERMS_LOCKED).filter(k => o[k] !== undefined).map(k => TERMS_LOCKED[k]))];
      if (touched.length) {
        const claim = ['reserved', 'sold'].includes(String(cur.status))
          || (await db.rest('GET', 'reservations', { query: `listing_id=eq.${id}&status=in.(${CLAIMED.join(',')})&select=id&limit=1` })).length > 0;
        if (claim) throw httpErr(409, `this home is being bought, so its ${touched.join(', ')} cannot change until that reservation ends`);
      }
    }
    if (!Object.keys(o).length) throw httpErr(400, 'nothing to update');
    if (o.photos && o.photos.length && await photoFlag(o.photos, user.uid)) o.needs_review = true;
    o.updated_at = new Date().toISOString();
    // Issue 3: a status change is conditional on the status that was read and on there being no live claim. A field
    // edit is conditional on the status alone: the terms are already frozen by the check above, and a plain edit of a
    // claimed listing is allowed on purpose.
    let row;
    if (o.status !== undefined) {
      row = await statusWrite(db, id, String(cur.status), o);
    } else {
      row = (await db.rest('PATCH', 'listings', { query: `id=eq.${id}&status=eq.${enc(cur.status)}`, body: o, prefer: 'return=representation' }))[0];
    }
    if (!row) throw httpErr(409, CONFLICT);
    const shaped = await F.rows(db, `id=eq.${id}`).then(r => r[0]).catch(() => null);
    return res.json(pub(shaped || row, true));
  }
  throw httpErr(405, 'method not allowed');
});
module.exports.pub = pub;
module.exports.clean = clean;
