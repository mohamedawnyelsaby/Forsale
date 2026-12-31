# The CSP decision: report-only on purpose, and what would have to be true to enforce it

**ملخص بالعربية:** سياسة الأمان تُرسَل «للإبلاغ فقط» بقرار مكتوب هنا، لا لأن أحداً نسي أن يشغّلها. المفروض فعلاً اليوم
توجيهان فقط، `connect-src` و`img-src`، وما عداهما يُبلَّغ عنه ولا يُمنع. والسبب أن الصفحة ملف واحد فيه السكربت
والستايل بالداخل، فلا يمكن إزالة `'unsafe-inline'`، وأن أي خطأ في `frame-ancestors` يوقف التطبيق داخل Pi Browser،
وهو المتصفح الوحيد الذي بُني له ولا يمكن اختباره من هنا. تاريخ المراجعة: 18 يناير 2027.

Last updated: 21 December 2026, at commit `831d10a`.

`docs/MAINNET.md` section F asks for one of two things: promote the report-only policy to enforcing, or write down the
decision to keep it report-only with the reason and a review date. `docs/SETUP-AR.md` line 58 already says the policy
is report-only and where its reports go, but that is the state and not the decision: nothing in the repository gave a
reason or a review date. So F could not close, and a reader could reasonably think enforcing had simply been
forgotten. It was not.

## What is sent today

Measured on 21 December 2026 at `831d10a`, in `vercel.json` and on the live site: a plain GET of
`https://forsale-homes.vercel.app/` returned both values byte for byte. Two policy headers on every path:

```
Content-Security-Policy: connect-src 'self' https://socialchain.app; img-src 'self' data: blob: https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech https://tile.openstreetmap.org
```

```
Content-Security-Policy-Report-Only: default-src 'self'; script-src 'self' https://sdk.minepi.com; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob: https://*.neon.tech https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech https://tile.openstreetmap.org; connect-src 'self' https://socialchain.app https://api.minepi.com; frame-ancestors 'self' https://socialchain.app https://*.minepi.com; base-uri 'self'; form-action 'self'; object-src 'none'; report-uri /api/config?csp=1; report-to default
```

`Reporting-Endpoints: default="/api/config?csp=1"` points at the collector, and `tests/csp-report.test.js` holds the
contract that the policy is still report-only. The headers beside these two are enforcing and are not part of this
decision: HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`.

## What the enforcing header covers, exactly

Two directives:

- `connect-src 'self' https://socialchain.app`
- `img-src 'self' data: blob:` the Neon storage host, `https://tile.openstreetmap.org`

Everything else in the second header is reported and never blocked: `default-src`, `script-src`, `style-src`,
`font-src`, `frame-ancestors`, `base-uri`, `form-action`, `object-src`.

Both enforced directives are also narrower than the same directives in the report-only policy: the report-only
`connect-src` adds `https://api.minepi.com`, and the report-only `img-src` adds `https://*.neon.tech`. Two enforcing
policies intersect and the narrower one wins, so promotion is not "turn the second header on". It is replacing the
older, narrower header with the wider policy, which is what README already says.

## Why report-only at this stage

1. The page is one file with its script and its styles inside it. Measured at `831d10a`: `public/index.html` is 1,338
   lines, 236,852 characters and 244,853 bytes, carrying one `<style>` block of 29,256 characters and one inline
   `<script>` of 128,964 characters, plus a 264-character bootstrap in the head that sets language and theme before
   paint. `script-src` and `style-src` therefore have to keep `'unsafe-inline'`, or the app does not run. Enforcing
   `script-src` while it still says `'unsafe-inline'` leaves an injected inline script working; what it adds is a
   host allowlist, and the page loads four scripts from anywhere today: `https://sdk.minepi.com/pi-sdk.js`,
   `/beacon.js`, `/admin.js` (injected when the owner console opens) and `/vendor/leaflet/leaflet.js` (injected when
   a map draws) - one external origin and three of its own, all already covered by the policy as written. Enforcing
   it now closes almost nothing that is open.
   Issue 9 has since moved those two blocks out, so the measurement above is the state at `831d10a`, not the current
   page: `public/index.html` is now 78,006 bytes with no `<style>` block and no inline script, and the
   styles are `public/styles.css` (29,465 bytes) and the script is `public/app.js`
   (99,104 bytes) plus `public/i18n.js` (38,998) and `public/samples.js` (4,515).
   That does not change this decision: the page still carries 56 style attributes, so `style-src` still needs
   `'unsafe-inline'`, and the 264-character bootstrap is still inline in the head.
2. What enforcing would actually change is the directives that are not enforced yet, and the one that matters is
   `frame-ancestors`. Pi Browser embeds the app, and it is the only browser the app is built for. A wrong
   `frame-ancestors` does not degrade the page: it stops the app loading in the one client that has users, and
   nothing here can test that, neither CI nor a desktop browser.
3. The reports only started arriving on 14 December 2026. Before commit `fb99fc4` the report-only header named no
   `report-uri`, so browsers discarded every violation and "a clean week of reports" could not be judged because
   there was nothing to judge. There is not yet a week of real Pi Browser sessions in the log.
4. The blunt reason, because it is the true one: the app is unproven, and we did not want to break it. Enforcing a
   policy whose violations have not been read, in a client that cannot be driven from here, would be a change nobody
   could check before it reached the only people using the app.

## What has to be true before it is enforced

The four conditions in README's "When it may be enforced", which is where they are maintained:

1. No `csp_violation` line whose `blocked` host is one the app legitimately loads.
2. No report with `directive` `script-src` or `default-src` from the app's own pages, which would mean inline code
   the policy would break.
3. `frame-ancestors` still allows `socialchain.app` and `*.minepi.com`, because Pi Browser embeds the app.
4. The rollback costs one deployment, and the enforcing policy keeps the same allowlist as the report-only one, not a
   shorter one.

All of that over about a week of real sessions in Pi Browser, not a single desktop browser. Then, and not before:
rename the report-only header, and take the older connect-src-only header out of the way in the same change.

## Stage 1, done: the page no longer needs 'unsafe-inline' for scripts (31 December 2026)

What changed, in the order it landed:

1. The three font families are served from `/fonts` (`public/fonts.css`, 13 woff2 files). The page's external requests
   went from `fonts.googleapis.com`, `fonts.gstatic.com` and `sdk.minepi.com` to `sdk.minepi.com` only.
2. The two inline `<script>` blocks became `public/boot.js` (the language/theme bootstrap) and `public/app.js` (the
   page). index.html went from 248 KB to 107 KB with the same four script tags in the same order.
3. The inline event handlers went: seven `onclick` in the markup and seven in the page's own templates are now one
   delegated click listener, and the four inline `onerror` attributes are one capture-phase `error` listener.

So `script-src` no longer carries `'unsafe-inline'` **in the report-only policy above** - the policy now describes the
page as it is. `style-src` still carries it: the page has 56 style attributes and this stage is about scripts. That is
the next piece of work, and it is not claimed here.

How it is proved, and what that proof is worth:

- `tests/browser/harness.js` serves that exact policy on every response and records every `securitypolicyviolation`.
  Six flows (search, open a listing, the sell path, the language toggle, the theme toggle, the Arabic page) and four
  screens (English/Arabic x light/dark) report **zero violations and zero console errors**. Before the handler step the
  same harness reported `script-src-attr inline` on the listing page, which is how the buy button was found.
- Screenshots were compared pixel by pixel before and after the script move: 0 differing pixels of 329,160 per screen
  in the stable runs. The one region that varies between runs of the *unchanged* page is the microphone emoji in the
  search card, drawn by a different fallback font between loads.
- CI on the branch: `npm test` and `real-postgres` green at `2f0e495` (run 52881195909) and `606361e` (run 52882715997).

**Not proved here, and not to be inferred from the above:** Pi Browser, the map tiles, and the Pi SDK handshake. The
harness serves the page and a stand-in API; it cannot embed the app in Pi Browser or load the real tiles. A week of
real report-only sessions in Pi Browser is still the evidence the conditions below ask for, and the owner's phone check
is still the gate before enforcement.

## Stage 2, built: enforcement behind an environment flag

`middleware.js` sets the header from `CSP_ENFORCE`. Unset, empty, or anything that is not `1`, `true`, `on` or `yes`
means **report-only**, which is the state the project is in today. Set it to one of those words and the same policy is
sent as `Content-Security-Policy`, with the report-only header still beside it so violations keep arriving while it is
enforced. Turning it off is unsetting a variable: no deployment, no code change.

Why a middleware rather than renaming the header in `vercel.json`: the static header cannot read the environment, so
renaming it would make the kill switch a deployment - and the failure it guards against is a page breaking on a phone
in the owner's hand. The "no new function" rule protects the twelve-function Hobby budget, which is about `api/`;
middleware sits outside it, and this is the project's only middleware (`tests/csp-middleware.test.js` asserts that).

What is proved, and what is not:

- Proved: the two policies cannot drift from the header the project sends today (the report-only string is compared to
  `vercel.json` character for character); enforcement keeps every directive the page needs - the Pi SDK, `frame-ancestors`
  for Pi Browser, `api.minepi.com` for payments, the map tiles - and adds no `'unsafe-inline'` to `script-src`; the flag
  defaults to off. The browser harness reads the policy out of `middleware.js` and serves it: with `CSP_ENFORCE` unset
  it serves `Content-Security-Policy-Report-Only`, with `CSP_ENFORCE=1` it serves `Content-Security-Policy`, and in both
  states six flows and four screens pass with zero violations and zero console errors.
- **Not proved: the middleware itself has never run.** It executes in Vercel's edge runtime, and nothing in this
  environment can execute that. It is syntax-checked and read by tests, not run. The first real proof of it is a
  deployment to a preview, and the first real proof of enforcement is the owner's phone check in Pi Browser.

## Review date

**18 January 2027.** At that review one of two things is written into this file: the promotion, with its date and the
deployment, or the decision to keep it report-only with the reason and a new date. The conditions are about sessions
in Pi Browser, not about calendar time, so if fewer than seven days of them exist by then, the review keeps
report-only and re-dates rather than promoting on an empty log. The owner makes that call; engineering brings the log.

## What this file is not

- Not a claim that the app is protected. What is enforced is enforced; the rest is a description with a reporting
  channel, and a report nobody reads is worth nothing, which is why the reading is in README.
- Not a change to any header. This commit touched documents and one test. `tests/csp-report.test.js` still asserts
  that the policy is report-only, and it should keep asserting that until this file records the promotion.
- Not the tick in `docs/MAINNET.md` section F. The decision is written down here; the line is signed by the owner.
