# Forsale
Global real-estate marketplace for Pi Network. Static front-end in `public/`, Vercel serverless functions in `api/`, AI advisor "Marwan".

## Structure
- `public/index.html` the whole app (HTML + CSS + JS, Arabic/English, light/dark). `privacy.html`, `terms.html` are drafts to complete.
- `api/pi/approve|complete|cancel.js` Pi payment server callbacks (amounts are validated against `api/_data.js`).
- `api/ai.js` Marwan with automatic failover: Gemini (free) -> Groq (free) -> Anthropic (paid, optional).
- `api/config.js` public settings (reservation fee, prices, `sandbox` flag). `api/health.js` shows which keys are set (`?test=1` runs a live provider test).
- `scripts/prefill-i18n.js` writes the English text into the static HTML (SEO / no-JS). Run `npm run prefill` after editing texts.
- `tests/` automated checks. Run `npm install && npm test`.

## Deploy on Vercel
1. Import this repo (`vercel.json` serves `public/` and runs `api/*`).
2. Environment Variables: `PI_API_KEY`, and at least two of `GEMINI_API_KEY`, `GROQ_API_KEY`, `ANTHROPIC_API_KEY`.
   Optional: `RESERVATION_PI` (default 5), `AI_PROVIDERS`, `GEMINI_MODEL`, `GROQ_MODEL`, `HEALTH_KEY`, `PI_SANDBOX`.
3. Pi Developer Portal: set the app URL, put the Validation Key in `public/validation-key.txt`.
4. Test in the Pi sandbox. For mainnet: register a new mainnet app, set `PI_SANDBOX=false`, and redeploy.

## Payments and prices
- **Every price and payment is in Pi** (reservation fee, listing fee). No fiat currency or other token is used or shown.
- Sellers set their own Pi price. Sample listings live in `api/_data.js` (the page reads prices from `/api/config`).
- Before a mainnet launch, re-check the current Pi App Studio / Mainnet listing checklist.

## Known limits
Listings are sample data (no database yet), photos are illustrations, offers/contact are placeholders, privacy/terms need the owner's details.

## Content-Security-Policy

`vercel.json` sends a strict `Content-Security-Policy-Report-Only` alongside the older connect-src-only header. It
reports, it does not block, so nothing can break while the policy is proven. **TODO: after a week of clean
Report-Only logs, rename it to `Content-Security-Policy` to enforce it** (and keep `frame-ancestors` permissive
enough for Pi Browser, which embeds the app).
