# Email login, support login and token flow

## Current local route map

`src/routes/v1/public.routes.ts` registers the email-link routes from `src/modules/auth/email-login/email-login.routes.ts`. These include `POST /internal/email-login-tokens`, the email-login landing page, inspection/exchange, and authenticated credential management. Resolve API aliases through `src/app.ts`.

On `feature/pwa`, `POST /internal/support-login-tokens` is the compatibility alias for `POST /users/create_external_token` under each API prefix. Both use the same rate limiter, server-to-server key check, actor/tenant checks, and no-store response handling. Callers must send the existing PWA POST payload, including the browser state challenge, and use the matching state proof when exchanging the one-use grant via `POST /users/external_auth`. This restores the path, not legacy GET issuance or the older token format. `POST /users/logout` remains the only logout mutation. Keep support, email-link, and password two-step credentials distinct.

Current email credentials have a seven-day lifetime (EMAIL_LOGIN_TTL_SECONDS) and exchange updates lastUsedAt/useCount; do not assume one-time consumption. The shared establishExternalSession boundary rejects email, legacy and support session creation with 403/TWO_STEP_PASSWORD_LOGIN_REQUIRED when the current account enables two-step authentication. Preserve this account-policy gate and use the password verification flow in that case. Recheck current source before changing lifetime, reuse or session policy.

## Agent workflow

1. Trace issuance -> storage -> delivery -> inspection -> exchange -> session creation -> deep-link -> revocation for one intended recipient/account.
2. Verify signature / strong random credentials, purpose and recipient binding, issued/expiry timestamps, revocation, allowed usage count/reuse policy and rotation. Use the user's explicit lifetime/reuse requirements when supplied; ask only for a missing decision that materially changes the contract. Never infer policy from token format or imported sample prompts.
3. Do not put raw credentials in query strings, access logs, analytics, referrals, issue discussions or email previews. If frontend expects `#token=...`, ensure fragment is stripped from browser history before any network calls; never treat a fragment as protection against malicious scripts.
4. Keep inspection responses minimal; don't disclose whether arbitrary emails/accounts exist. Add rate limiting, auditing of safe metadata and abuse detection.
5. Preserve the actual frontend account-switch confirmation and stale-session handling contract; do not invent a new confirmation requirement. Follow the approved return URL restrictions and preserve tenant isolation on exchange.
6. Test expired, revoked, tampered, already-used, cross-account, wrong recipient, replay, concurrent exchange and invalid redirect cases.
7. Do not silently repurpose access JWTs as long-lived email credentials; use purpose-specific storage and verifier with documented policy.

## Integration boundary

The Angular frontend is a separate repository. Verify consumer path, cookies/CSRF, redirect and contract with the actual frontend branch rather than relying on a sample string or another project.

## Work Order assignment mail

Set `EMAIL_LOGIN_APP_URL` to the Angular app root (including its deployment base path). An explicitly configured app URL enables recipient-specific links for Work Order mail when `EMAIL_LOGIN_ENABLED` is unset; use `EMAIL_LOGIN_ENABLED=false` to opt out, or `true` to opt in using the older `MAIL_LOGIN_URL` fallback. Use HTTPS outside local loopback development. The button exchanges the same seven-day email credential and opens `/work-order/details/:id?source=email` after session initialization. If issuance is unavailable or disabled, the button uses a non-credential password login link with that same return URL. The fallback also appears separately in token-bearing mail. Both routes retain normal role, account, and work-order permissions; two-step policy still requires password login and verification. Previously delivered generic links cannot acquire a new credential or work-order ID.
