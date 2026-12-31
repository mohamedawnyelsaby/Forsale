# Dependency exposure: four high-severity advisories under `pi-backend`

**Status: documented exposure. This is not a fix, and nothing in this file should be read as one.** It records what
`npm audit` reports, whether the vulnerable code is reachable, what an attacker would need, what is already limiting the
risk, the options, and the sign-off the owner has to give.

Measured on 31 December 2026 at `e029a31`, with `npm audit --json` (run locally, output below the summary).

## What the audit says

```
"vulnerabilities": { "info": 0, "low": 0, "moderate": 0, "high": 4, "critical": 0, "total": 4 }
axios        high   (23 advisories, incl. SSRF, prototype-pollution gadgets, NO_PROXY bypass, header injection)  fix=false
pi-backend   high   via stellar-sdk                                                                              fix=false
stellar-sdk  high   via axios and toml                                                                           fix=false
toml         high   (uncontrolled recursion, prototype pollution, quadratic-complexity DoS)                       fix=false
```

`fixAvailable` is `false` on all four: npm has no upgrade path for this tree.

## The chain, and where it enters the app

```
forsale
└── pi-backend@0.1.3            (the only direct dependency in the chain)
    ├── axios@1.22.0            (23 high advisories)
    └── stellar-sdk@10.4.1
        ├── axios@0.25.0        (a second, older copy)
        └── toml@2.3.6          (5 high advisories)
```

One file in the repository touches any of it: `api/_a2u.js`, the app-to-user refund path, which does
`require('pi-backend')` lazily inside the function that sends a refund. Nothing else imports axios, stellar-sdk or toml,
directly or indirectly, and no other route loads the SDK.

## What an attacker would need

Every advisory in this tree is a client-side request or parsing flaw: SSRF via a crafted URL or `NO_PROXY` value,
prototype pollution through `merge`/`mergeConfig`, header injection through polluted options, and TOML parsing
complexity. None of them is a remote-code-execution or an authentication bypass on its own.

In this codebase the inputs to that SDK are the destination address, the amount and the memo, all read from the payment
ledger and validated before the call (`PAYER_ADDRESS` shape, amount from the row, memo built by the server). No axios
config, URL, header or TOML document is built from request data. So the practical requirement is one of:

1. control of the destination address or amount that reaches the SDK - which the server validates and takes from the
   ledger, not from the caller; or
2. a prototype-pollution primitive elsewhere in the same process that these libraries then read - there is no such
   primitive in this code today, because no route merges an object a caller controls; or
3. a future change that passes user input into an axios config or a TOML document. That is the real risk this note is
   guarding: the exposure is dormant, not absent.

## What already limits it

- The refund path is admin-only and audited (`admin_audit` is append-only).
- `api/_a2u.js` refuses to run unless the deployment is a Pi sandbox (`PI_SANDBOX=false` means mainnet, and it refuses
  there), so the SDK is not reachable on the live mainnet deployment at all.
- The SDK is loaded lazily: a request that never refunds never loads axios, stellar-sdk or toml.

## Options, and why none of them is taken here

1. **Upgrade.** There is no newer `pi-backend`: 0.1.3 is the latest published version (checked with
   `npm view pi-backend versions`). Upgrading axios directly does not remove the advisories under `stellar-sdk`'s own
   copy, and `overrides` would be an untested substitution inside a payment SDK.
2. **Replace `pi-backend` with a direct HTTPS call to Pi's app-to-user endpoint.** This removes axios, stellar-sdk and
   toml from the tree entirely and is the only option that actually closes the advisories. It rewrites the refund path,
   and it cannot be proved here: it needs a Pi sandbox deployment and real refunds. It is the recommended next step, not
   a change to make blind.
3. **An `overrides` block pinning axios to a patched version.** Rejected without proof of compatibility in the Pi
   sandbox: the SDK's signing and request code is exactly what a payment path cannot afford to guess at.
4. **Accept and sign off.** The owner accepts a dormant high-severity exposure on a testnet-gated, admin-only path until
   option 2 is done.

## The sign-off this needs

> I have read this note. I accept that `pi-backend@0.1.3` carries four high-severity advisories with no upgrade path,
> that the only reachable path is the testnet-gated admin refund flow, and that the recommended closure is to replace
> `pi-backend` with a direct call to Pi's endpoint, which needs sandbox testing before it can land.
>
> Signed: ____________________  Date: ____________

## Not run

- No Pi sandbox deployment, no real refund, and therefore no execution of the vulnerable code path with real inputs.
- No `npm audit fix` and no override: both would change a payment path without the sandbox proof this note says is
  required first.
