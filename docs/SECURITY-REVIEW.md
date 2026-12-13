# Security Review

Scope: the web platform successor, measured against the code in this repository
at the time of writing. This is an honest review of what is implemented, what is
designed, and where the limits are. It is not a penetration test of a running
production instance; those findings belong to a live deployment.

## Threat model

The application sits at a trust boundary between:

1. **The operator and their browser** — the trusted principal, but subject to
   session theft, CSRF and XSS like any web app.
2. **Upstream imageboards and their source models** — semi-trusted to hostile.
   Site definitions are executable code; responses are untrusted data.
3. **Downloaded files and filenames** — attacker-controlled bytes and strings.
4. **The network** — proxies, redirects, DNS and metadata endpoints are all
   potential confused-deputy paths (SSRF).

Assets: source credentials and cookies, downloaded media, the database, the
host filesystem under the configured roots, and the operator's internal network.

## Controls implemented

### SSRF and network boundary

- `packages/shared/src/ssrf.ts` validates every URL the platform fetches:
  scheme allowlist (http/https), blocked hostnames (`localhost`, cloud metadata
  names), DNS resolution, and classification of loopback/private/link-local/
  unique-local/multicast/reserved ranges for both IPv4 and IPv6 (including
  IPv4-mapped IPv6). Private access is denied unless explicitly allowed
  (`SSRF_ALLOW_PRIVATE`, `SSRF_ALLOW_HOSTS`).
- `packages/source-engine/src/http-client.ts` performs DNS resolution, then
  connects to the **validated address** via an undici `connect.lookup` pin, so a
  rebinding resolver cannot move the socket after the check. Redirects are
  followed manually and **every hop is re-validated**; a redirect from an allowed
  host onto the metadata isle is refused (proven by a test).
- Source models never receive `fetch`, `require`, `process`, `fs`, timers or
  raw sockets. They return request descriptions; the host executes them.

**Residual risk:** the pin covers the initial connection; TLS SNI/Host remain the
original hostname (correct for virtual hosting and certificate validation). A
proxy (`HTTP_PROXY`/`HTTPS_PROXY`/`SOCKS_PROXY`) is an explicit operator choice
and is trusted infrastructure. DNS rebinding with a very short TTL between
validation and the pinned lookup is closed because the lookup result is what
the socket uses.

### Source-code sandbox

- `packages/source-compat/src/sandbox.ts` evaluates models in a fresh `node:vm`
  context with `codeGeneration.strings=false`, no WASM, a synchronous timeout,
  and only the documented `Grabber.*`/`console` surface. The upstream
  `helper.ts` is transpiled and evaluated inside the same realm.
- All 31 bundled models evaluate under this sandbox; an infinite loop is cut off
  by the timeout (proven by a test).

**Honest limit:** `node:vm` is **not** a strong security boundary against a
determined attacker who controls model code and knows vm escape techniques. It
removes every *accidental* capability and centralizes the network boundary, but
it does not make arbitrary untrusted JS safe. The design's stronger isolation
for registry-sourced, non-bundled code is an out-of-process worker with resource
limits; until that is wired, the trust model is: **bundled sources are trusted
upstream code; custom/registry sources carry the same trust as the operator who
installed them**, and the host network policy still applies to their requests.
This is stated plainly rather than dressed as a solved sandbox.

### Path and filename safety

- `packages/shared/src/paths.ts` sanitizes every external path component:
  control characters, illegal Windows characters, separators, trailing
  dots/spaces, Windows reserved names, and byte-length truncation that preserves
  extensions. `resolveInside` refuses `..` and any resolved path outside the
  configured root.
- Downloads stream to `<target>.part`, are hashed while streaming, and are
  atomically renamed only after verification; a failed or cancelled transfer
  never leaves a final file at the destination.

**Residual risk:** symlink/hardlink duplicate policies can create links inside
the library root; the policy layer refuses destructive moves/deletes without an
explicit confirm flag, and link creation that fails (notably on Windows) falls
back to copy rather than silently doing something weaker.

### Authentication and sessions

- First-run setup creates the admin; afterwards the setup endpoint is closed.
- Passwords are hashed with bcrypt (cost 12). Sessions store only a SHA-256 hash
  of a random token; the cookie is httpOnly, SameSite=Lax, and Secure when
  configured or under HTTPS. API tokens are shown once and stored hashed.
- Login is rate-limited by IP and route class; the strict limiter applies to
  authentication. OIDC is optional and only active when configured.
- Credentials and cookies for sources are stored per source/auth/profile and
  encrypted at rest with a key derived from `SESSION_SECRET`; logs redact
  password, token, cookie, authorization and apiKey fields via the pino
  redaction paths.

**Residual risk:** encryption at rest protects against database-file disclosure
without the secret; it does not protect against a compromised running process,
which can decrypt by design. Multi-user RBAC is modeled in the schema
(`users.role`) but the default deployment is single-admin; full multi-user
authorization across every route is a documented extension, not claimed as
complete.

### Download and resource safety

- Global and per-source concurrency caps; bounded retries with exponential
  backoff, full jitter and `Retry-After` handling; max download bytes;
  connection/read timeouts; redirect cap; abort propagation.
- The job queue is durable in SQLite with lease heartbeats; expired leases are
  reclaimed at boot, and `.part` files are recovered or cleaned. No unlimited
  promises, no in-memory-only critical state.

### Content controls

- Source ratings are preserved and normalized to safe/questionable/explicit;
  `CONTENT_VISIBILITY` controls visibility. The platform does not weaken source
  authentication, paywalls or access controls, and does not implement CAPTCHA or
  auth bypass.

## What is NOT yet complete (honest ledger)

- Out-of-process isolation for untrusted registry sources (vm is the current
  boundary; see residual risk above).
- Full automated dependency/container CVE scanning in CI (the workflow builds
  and smoke-tests; scanning is the next gate).
- Multi-user RBAC enforcement on every route (schema and auth primitives exist).
- OIDC end-to-end against a live provider (code path present, not live-verified).
- ExifTool/FFmpeg hardening against malicious media beyond size/timeouts;
  processing runs on copies and failures preserve the original.

## Reporting a vulnerability

Do not open a public issue with exploit details. Report privately to the
maintainer. Include the affected component, a reproduction, and the impact.
