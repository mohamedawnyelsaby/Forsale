# Mainnet checklist

Source: Pi's "Mainnet Listing Requirements" and PiNet docs (check the current versions before applying; they change).

**You (account owner) must do:**
- [ ] Complete developer identity verification (KYC) in the Pi app.
- [ ] Choose a production domain that does **not** start with "pi" and is **not** the testnet domain (a URL can be verified for one app only).
- [ ] Create a second Vercel project from this repo for mainnet, with its own env vars: `PI_API_KEY` (mainnet app key), `PI_SANDBOX=false`, `PI_VALIDATION_KEY` (mainnet validation key), `SUPABASE_*`, AI keys, `SHOW_SAMPLES=false`, `CONTACT_EMAIL`.
  Use a separate Supabase project (or at least separate tables) so test data never mixes with real data.
- [ ] Register the Mainnet app in the Developer Portal, verify the domain, set the PiNet subdomain if you want one.
- [ ] Fill the remaining placeholders in `public/terms.html` (governing law) and confirm the "proposed" sections with a lawyer.
- [ ] Decide who receives reservation/listing fees and how you handle refund requests (the code never refunds automatically).

**Already in the code:** Pi authentication only, Pi-only prices and payments, no external redirects, minimal data collection, server-side payment verification, no fiat shown, privacy/terms pages.

**Not built yet (do before or soon after launch):** seller identity verification workflow, reporting/moderation tools, messaging between buyer and seller, map, alerts, automatic refunds/payouts (needs Pi App-to-User payments).
