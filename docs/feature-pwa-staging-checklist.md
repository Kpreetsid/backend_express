# feature/pwa staging sign-off (CMMS + Internal)

Run these against the intended staging deployment, not production. Use synthetic
accounts, a controlled test inbox and non-production Redis/MongoDB. Record the
four deployed commit IDs, proxy prefixes and replica count first. Capture only
status, expected outcome and correlation ID; do not record OTPs, cookies or keys.

| Check | Pass condition |
| --- | --- |
| Browser HTTPS login and logout | Secure/HttpOnly session cookies are scoped to the deployed application; refresh stays signed in, logout clears the session, and legitimate CSRF-protected writes work. |
| OTP and 2FA | Delivery reaches the controlled inbox; valid OTP succeeds; normal expiry, resend and recovery work without leaving an authenticated session before verification. |
| Tenant and staff permissions | An assigned staff user can reach only their allowed staging account/actions; unassigned staff is denied. CMMS roles and data scope match the expected menu and API results. |
| Internal support login | The deployed Internal flow opens the intended staging CMMS account as the test user, writes an audit event and consumes its grant. Verify actual MongoDB expiry indexes against schema. |
| Redis configuration and fallback | Named Redis user authenticates through TLS; health/metrics from the allowlisted monitor show Redis connected. An approved isolated restart shows the API continues through MongoDB and recovers without changing cookie or payload encryption behavior. |
| Audit persistence | Test activity appears in MongoDB. If older releases queued records in Redis, reconcile undelivered and pending events before retiring the legacy drain; see README. |
| Processor | Validate a synthetic asset's monitoring/health request against the intended processor, including its real route contract and clear behavior during its unavailability. |
| Multiple API replicas, if used | Encryption sessions continue under the chosen routing strategy, and permission-change notifications reach the relevant clients across instances. Do not treat shared Redis cache as proof. |

Required prerequisites: the staging URL and owner, test users or consent to
provision them, controlled mail delivery, the deployed service topology, and
a monitor authorized to inspect Redis and Mongo health without exposing secrets.
The local CI gate does not deploy or perform these checks.
