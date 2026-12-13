// Local preview: the page with fixture data instead of a database, so the three dashboards can be looked at
// (and screenshotted) without Neon, Pi, or a signed-in browser. Development only; nothing here is deployed:
// scripts/ is not served by Vercel.
//
//   node scripts/preview.js [port]        then open http://127.0.0.1:4321/?role=company&theme=dark&lang=ar
//
// role=buyer|seller|company  theme=light|dark  lang=en|ar  picker=1 (force the first-entry role dialog)
const http = require('http'), fs = require('fs'), path = require('path');

const PORT = Number(process.argv[2]) || 4321;
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8')
  .replace(/<script src="https:\/\/sdk[^>]*><\/script>/, ''); // no Pi SDK in the preview

const L = (id, title, city, type, price, beds, baths, area, status, extra = {}) => ({
  id, title, city, type, price_pi: price, beds, baths, area, description: '', amenities: ['elev', 'park', 'view'],
  photos: [], status, verified: false, seller: 'nile', created_at: '2026-12-0' + (Number(id.slice(-1)) + 1) + 'T10:00:00Z', ...extra
});
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
  C = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3', D = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4';

const sellerListings = [
  L(A, 'Nile View Residence', 'Cairo, Egypt', 'apt', 120, 3, 2, 180, 'active', { verified: true, reservations: [{ id: 'r1', buyer: 'omar', created_at: '2026-12-10T09:12:00Z' }, { id: 'r2', buyer: 'kate', created_at: '2026-12-11T16:40:00Z' }] }),
  L(B, 'Palm Villa, New Cairo', 'Cairo, Egypt', 'villa', 480, 5, 4, 420, 'active', { reservations: [{ id: 'r3', buyer: 'hassan', created_at: '2026-12-12T11:05:00Z' }] }),
  L(C, 'Alexandria Corniche Flat', 'Alexandria, Egypt', 'apt', 95, 2, 1, 110, 'pending_payment'),
  L(D, 'Sheikh Zayed Office Floor', 'Giza, Egypt', 'com', 720, 0, 2, 340, 'sold')
];
const buyerReservations = [
  { id: 'r9', status: 'paid', created_at: '2026-12-11T16:40:00Z', listing: { id: B, title: 'Palm Villa, New Cairo', city: 'Cairo, Egypt', price_pi: 480, photos: [] } },
  { id: 'r8', status: 'paid', created_at: '2026-12-08T10:20:00Z', listing: { id: A, title: 'Nile View Residence', city: 'Cairo, Egypt', price_pi: 120, photos: [] } }
];
const companyData = {
  company: { uid: 'u1', name: 'Nile Realty', verified: false, holder: 'nile' },
  members: [
    { uid: 'u2', username: 'omar', role: 'member', joined: '2026-12-05T09:00:00Z', posted: 2 },
    { uid: 'u3', username: 'kate', role: 'member', joined: '2026-12-07T12:00:00Z', posted: 1 }
  ],
  listings: [
    L(A, 'Nile View Residence', 'Cairo, Egypt', 'apt', 120, 3, 2, 180, 'active', { verified: true, posted_by: 'u2', posted_by_name: 'omar', reservations: [{ id: 'r1', buyer: 'kate', created_at: '2026-12-10T09:12:00Z' }] }),
    L(B, 'Palm Villa, New Cairo', 'Cairo, Egypt', 'villa', 480, 5, 4, 420, 'active', { posted_by: 'u3', posted_by_name: 'kate', reservations: [{ id: 'r3', buyer: 'hassan', created_at: '2026-12-12T11:05:00Z' }] }),
    L(C, 'Alexandria Corniche Flat', 'Alexandria, Egypt', 'apt', 95, 2, 1, 110, 'pending_payment', { posted_by: 'u2', posted_by_name: 'omar' })
  ],
  requests: [
    { id: 'r1', listing_id: A, listing: 'Nile View Residence', buyer: 'kate', created_at: '2026-12-10T09:12:00Z', status: 'paid' },
    { id: 'r3', listing_id: B, listing: 'Palm Villa, New Cairo', buyer: 'hassan', created_at: '2026-12-12T11:05:00Z', status: 'paid' }
  ],
  counts: { listings: 3, active: 2, pending_payment: 1, sold: 0, requests: 2, team: 2 }
};

const profileFor = role => ({
  buyer: { uid: 'u1', username: 'nile', role: 'buyer', account_role: 'buyer', company_name: null, company_verified: false, verified: false },
  seller: { uid: 'u1', username: 'nile', role: 'seller', account_role: 'seller', company_name: null, company_verified: false, verified: false },
  company: { uid: 'u1', username: 'nile', role: 'company', account_role: 'company', company_name: 'Nile Realty', company_verified: false, verified: false },
  none: { uid: 'u1', username: 'nile', role: null, account_role: null, company_name: null, company_verified: false, verified: false }
}[role] || null);

const json = (res, body, code = 200) => {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const cookie = req.headers.cookie || '';
  const pick = (k, d) => (new RegExp('(?:^|; )' + k + '=([^;]*)').exec(cookie) || [])[1] || d;
  const role = decodeURIComponent(pick('pr', 'seller'));

  if (url.pathname === '/api/login') return json(res, { sessionToken: 'preview-session-0123456789', user: { uid: 'u1', username: 'nile' } });
  if (url.pathname === '/api/config') return json(res, { db: true, show_samples: false, reserve_pi: 5, listing_fee_pi: 1, sandbox: true, prices: {} });
  if (url.pathname === '/api/me') return json(res, { profile: profileFor(role), company: role === 'company' ? { uid: 'u1', name: 'Nile Realty', verified: false, members: 2, listings: 3 } : null, memberships: [] });
  if (url.pathname === '/api/listings') return json(res, { listings: sellerListings.filter(l => l.status === 'active') });
  if (url.pathname === '/api/my') return json(res, url.searchParams.get('what') === 'reservations' ? { reservations: buyerReservations } : { listings: role === 'seller' ? sellerListings : [] });
  if (url.pathname === '/api/company') return json(res, companyData);
  if (url.pathname === '/api/ai') return json(res, { text: 'Preview.' });
  if (url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }

  // the page, with the theme, language and signed-in state already in place
  const want = url.searchParams.get('role') || 'seller'; // the prelude has to set the cookie from the URL, not read it
  const theme = url.searchParams.get('theme') === 'dark' ? 'dark' : 'light';
  const lang = url.searchParams.get('lang') === 'ar' ? 'ar' : 'en';
  const emoji = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Color+Emoji&display=swap">' +
    '<style>body,nav,.logo,[dir=rtl] body{font-family:Inter,system-ui,sans-serif,"Noto Color Emoji"}</style>'; // screenshot aid: the app is unchanged
  const pre = `<script>try{localStorage.setItem('fs-theme2','${theme}');localStorage.setItem('fs-lang','${lang}');localStorage.setItem('fs-auth','1');` +
    `localStorage.setItem('fs-fav',JSON.stringify(['${B}','${A}']));document.cookie='pr=${encodeURIComponent(want)}; path=/';}catch(e){}` +
    `window.Pi={init:function(){return Promise.resolve()},authenticate:function(){return Promise.resolve({accessToken:'preview-access-token'})},createPayment:function(){}};</script>`;
  const body = html.replace('<meta charset="utf-8">', '<meta charset="utf-8">' + pre).replace('</head>', emoji + '</head>');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(body);
}).listen(PORT, '127.0.0.1', () => console.log('preview on http://127.0.0.1:' + PORT));
