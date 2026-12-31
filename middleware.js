/* Issue 6, stage 2: the Content-Security-Policy, enforced behind a flag.
 *
 * Vercel's static headers in vercel.json cannot read the environment, so a policy that is only enforceable by editing
 * vercel.json is a policy whose kill switch is a deployment - and the failure it guards against is a page breaking on
 * a phone in the owner's hand. This middleware sets the header from CSP_ENFORCE instead: unset, empty, 0 or anything
 * that is not one of the words below means report-only, which is the state the project is in today.
 *
 * It is the project's only middleware. Vercel Hobby allows one, and the twelve-function budget is about api/, which
 * this does not touch.
 *
 * The two policies are written out here rather than imported: this file runs in the edge runtime and the rest of the
 * repository is CommonJS. tests/csp-middleware.test.js holds them to vercel.json, so the report-only one cannot drift
 * from the header the project actually sends today.
 */
export const config = { matcher: '/(.*)' };

const REPORT_ONLY = "default-src 'self'; script-src 'self' https://sdk.minepi.com; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob: https://*.neon.tech https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech https://tile.openstreetmap.org; connect-src 'self' https://socialchain.app https://api.minepi.com; frame-ancestors 'self' https://socialchain.app https://*.minepi.com; base-uri 'self'; form-action 'self'; object-src 'none'; report-uri /api/config?csp=1; report-to default";

const ENFORCING = "default-src 'self'; script-src 'self' https://sdk.minepi.com; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob: https://*.neon.tech https://br-dry-rice-bhsprww1.storage.c-10.eu-central-1.aws.neon.tech https://tile.openstreetmap.org; connect-src 'self' https://socialchain.app https://api.minepi.com; frame-ancestors 'self' https://socialchain.app https://*.minepi.com; base-uri 'self'; form-action 'self'; object-src 'none'; report-uri /api/config?csp=1; report-to default";

// One word turns it on. Anything else - including unset - leaves it report-only, because a policy that enforces itself
// when a variable is misspelled is a policy nobody can reason about.
const ON = /^(1|true|on|yes)$/i;

export default function middleware() {
  const enforce = ON.test(String(process.env.CSP_ENFORCE || '').trim());
  const headers = new Headers({ 'x-middleware-next': '1' });
  headers.set('Content-Security-Policy-Report-Only', REPORT_ONLY);
  if (enforce) headers.set('Content-Security-Policy', ENFORCING);
  return new Response(null, { headers });
}
