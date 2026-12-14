// Shareable listing pages: the real index.html, with one listing's own title and preview in the head.
//
// A link pasted into a chat has to render a card, and that card is read by a scraper that runs no JavaScript. So the
// server sends the same page the app serves, with the listing's title, description and first photo injected into the
// head. Nothing here is a second page: the client reads location.pathname on load and opens the listing it names.
//
// Two rules decide everything below:
//   1. Only a listing a visitor could actually open carries any listing data. Anything else (hidden, deleted, sold,
//      demo-owned, unknown) is the plain app shell with the site's own generic preview, so a link to a home that is
//      no longer public cannot advertise it and cannot point at an image that is about to stop existing.
//   2. Every injected value is escaped for an attribute and clipped, and the image is only used when it lives on our
//      own storage host. A listing title is text a user typed; it never becomes markup.
const fs = require('fs');
const path = require('path');
const db = require('./_db');
const { DEMO_UIDS } = require('./_own');

const SITE = "Forsale — The world's homes, in Pi";
const TYPE_WORD = { apt: 'Apartment', villa: 'Villa', com: 'Commercial', land: 'Land' };
const TITLE_MAX = 70, DESC_MAX = 200, ALT_MAX = 100;

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clip = (s, n) => {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
};
const price = n => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

// The page itself, read once per instance. Vercel ships it with this function (vercel.json includeFiles); locally it
// is the file in public/. If it is missing the function has nothing honest to send, so it throws and the caller
// answers with a redirect to the site rather than an empty page.
let shellCache = null;
function shell() {
  if (shellCache) return shellCache;
  const candidates = [
    path.join(process.cwd(), 'public', 'index.html'),
    path.join(__dirname, '..', 'public', 'index.html')
  ];
  for (const p of candidates) {
    try { shellCache = fs.readFileSync(p, 'utf8'); return shellCache; } catch (e) { /* try the next */ }
  }
  throw Object.assign(new Error('index.html not found'), { status: 500 });
}

// The origin the page is being served from, so og:url and og:image are absolute even when the request arrives on a
// preview host or behind the proxy.
function originOf(req) {
  const h = (req && req.headers) || {};
  const proto = String(h['x-forwarded-proto'] || 'https').split(',')[0].trim() || 'https';
  const host = String(h['x-forwarded-host'] || h.host || '').split(',')[0].trim();
  return host ? `${proto}://${host}` : 'https://forsale-homes.vercel.app';
}

// The storage prefix our own uploads live under. Unconfigured storage means no image, never a guessed one.
function storageBase() {
  try { return db.publicUrl(''); } catch (e) { return null; }
}

const isPublic = r => Boolean(r) && r.status === 'active' && !DEMO_UIDS.includes(String(r.owner_uid));

// The first photo, and only if it is one of ours and a plain http(s) URL. A listing can hold any string in `photos`
// only up to the API's own check, but a page that trusted it would put a stranger's URL in our card.
function imageOf(r, base) {
  const p = Array.isArray(r.photos) ? String(r.photos[0] || '') : '';
  if (!p || !base || !p.startsWith(base)) return null;
  if (!/^https?:\/\/[^\s"'<>]+$/.test(p)) return null;
  return p;
}

function metaFor(r, origin) {
  const title = clip(`${clip(r.title, 60)} · ${clip(r.city, 30)}`, TITLE_MAX);
  const description = clip(r.description, DESC_MAX)
    || clip(`${TYPE_WORD[r.type] || 'Property'} · ${r.city} · ${price(r.price_pi)} π`, DESC_MAX);
  const url = `${origin}/listing/${encodeURIComponent(String(r.id))}`;
  const image = imageOf(r, storageBase());
  return { title, description, url, image, alt: clip(r.title, ALT_MAX) };
}

// Replace the site's generic preview with one listing's. The generic tags are removed rather than duplicated: two
// og:title tags is how a scraper picks the wrong one.
function inject(html, meta) {
  if (!meta) return html;
  const tags = [
    `<meta name="description" content="${esc(meta.description)}">`,
    `<meta property="og:title" content="${esc(meta.title)}">`,
    `<meta property="og:description" content="${esc(meta.description)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:url" content="${esc(meta.url)}">`,
    meta.image ? `<meta property="og:image" content="${esc(meta.image)}">` : '',
    meta.image ? `<meta property="og:image:alt" content="${esc(meta.alt)}">` : '',
    `<meta name="twitter:card" content="${meta.image ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${esc(meta.title)}">`,
    `<meta name="twitter:description" content="${esc(meta.description)}">`,
    meta.image ? `<meta name="twitter:image" content="${esc(meta.image)}">` : ''
  ].filter(Boolean).join('\n');

  let out = String(html);
  // drop what we are about to replace
  out = out.replace(/<title>[\s\S]*?<\/title>\s*/i, '')
    .replace(/<meta\s+name="description"[^>]*>\s*/i, '')
    .replace(/<meta\s+property="og:(title|description|type|url|image|image:alt)"[^>]*>\s*/gi, '')
    .replace(/<meta\s+name="twitter:(card|title|description|image)"[^>]*>\s*/gi, '');
  const head = `<title>${esc(meta.title)}</title>\n${tags}\n`;
  return out.replace(/<\/head>/i, `${head}</head>`);
}

// The whole page for a request: one listing's preview when it is public, the plain shell otherwise.
function page(req, row) {
  return inject(shell(), isPublic(row) ? metaFor(row, originOf(req)) : null);
}

module.exports = { page, inject, metaFor, isPublic, shell, esc, clip, originOf, SITE };
