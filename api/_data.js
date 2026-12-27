// Server-side source of truth. Keep listings in sync with public/index.html until a database replaces both.
// Forsale never uses fiat: prices and ALL payments are in Pi. Sellers set their own Pi price.
const LISTINGS = [
  { id: 1, title: 'Skyline Penthouse', city: 'New York, USA', type: 'apartment', price_pi: 650, beds: 4, area: 310 },
  { id: 2, title: 'Oceanfront Villa', city: 'Dubai, UAE', type: 'villa', price_pi: 480, beds: 6, area: 620 },
  { id: 3, title: 'Nile View Residence', city: 'Cairo, Egypt', type: 'apartment', price_pi: 120, beds: 3, area: 180 },
  { id: 4, title: 'Modern Loft', city: 'Berlin, Germany', type: 'apartment', price_pi: 250, beds: 2, area: 105 },
  { id: 5, title: 'City Centre Office Floor', city: 'London, UK', type: 'commercial', price_pi: 720, beds: 0, area: 540 },
  { id: 6, title: 'Bosphorus Land Plot', city: 'Istanbul, Turkiye', type: 'land', price_pi: 90, beds: 0, area: 1200 }
];
const LISTING_FEE = 1; // Pi
// Code settings. A value that changes behaviour for every user is changed here and deployed, never through an
// environment variable, so the change is reviewed with the code and nothing in a dashboard can move it silently.
const SETTINGS = {
  // New paid reservations. Closed by default: this file as it stands does not take new reservations, which is the
  // state the owner asked for on 28 December 2026 and the state the terms describe.
  //
  // While it is false the server refuses a new reservation in api/pi/approve.js before Pi's approve call and before
  // any ledger row, the page offers no reservation and no fee, and the terms say so. Nothing already paid is touched:
  // completing, releasing, expiring and refunding an existing reservation all keep working, and the conversation on
  // it stays open.
  //
  // Setting this back to true reopens reservations, and that is a behaviour change for every user: update the
  // reservations paragraph in public/terms.html and the closed note in public/index.html in the same change, so the
  // words and the code cannot disagree.
  reservations_open: false
};
// Editable in Vercel -> Environment Variables (RESERVATION_PI)
// Preview fixtures only. SHOW_SAMPLES has no effect on production.
const samplesEnabled = () => process.env.VERCEL_ENV === 'preview' && process.env.SHOW_SAMPLES !== 'false';
const prices = () => Object.fromEntries(LISTINGS.map(l => [l.id, l.price_pi]));
const cfg = () => ({
  prices: prices(), // the ONLY place sample prices are edited; the page reads them from /api/config
  reserve_pi: Number(process.env.RESERVATION_PI) > 0 ? Number(process.env.RESERVATION_PI) : 5,
  listing_fee_pi: LISTING_FEE,
  reservations_open: SETTINGS.reservations_open !== false
});
module.exports = { LISTINGS, LISTING_FEE, cfg, samplesEnabled, SETTINGS };
