# Final Engineering Report — Docker-Native Web Platform

> ## Integration status — measured complete (2026-12-13)
>
> The API→engine integration wave that an earlier version of this report
> flagged as unfinished is now complete and proven. `apps/api/src/app.ts`
> mounts: `GET /healthz`, `GET /readyz`, `/api/v1/auth/*`,
> `/api/v1/settings`, `/api/v1/sources`, `/api/v1/events` (SSE),
> `/api/v1/search`, `/api/v1/downloads`, `/api/v1/library`, the monitor
> surface (`/monitors`, `/favorites`, `/saved-searches`, `/runs`), and the
> remaining engines (`/analytics/*`, `/automations/*`, `/backup/*`,
> `/network/*`, `/notifications/*`). The server bootstrap starts the inline
> worker (boot recovery first, then claiming) and the scheduler loop, and
> composes the remaining-engine deps from that same worker handle in
> production — so the Docker image serves every mounted route.
>
> Measured proof: `npx tsc -b` clean; full battery **342/342 across 30
> files**. HTTP-level proofs include multi-source search, download streaming
> with completion indexing, confined library scan/thumbnails, monitor
> exactly-once enqueue under the DB-atomic claim, automation run through
> real search/download ports with a durable execution ledger, backup
> integrity/list/export with redacted notification configs, proxy redaction,
> restore-escape refusal (422), and restart recovery — an interrupted claimed
> job requeued and completed with its bytes intact on second boot, and a
> stale running monitor execution failed with its cursor preserved.
>
> **Container verification:** CI run `49076889322` on `3840399b` (real-pages
> seal), `test` + `docker` both `success`.
>
> **Frontend completion (measured 2026-12-13):** every dashboard desk now
> renders real API data — the final twelve placeholder pages were wired to
> their engines (Library with confined thumbnails, Monitors CRUD + run
> history, Favorites, Saved Searches, Automations, Analytics, Network,
> Notifications, Backup), and Sessions/History/Logs compose honestly from
> monitor runs, download jobs, and the live SSE stream. Proven by a
> twelve-desk browser walk (crash-free, honest empty states), a live
> create→delete round-trip on Saved Searches, `tsc -b` clean, and the
> 342/342 battery. The placeholder page component was deleted clean. The amd64
> image builds and the live container passes first-boot/readiness/non-root
> smoke. This fork is Docker-web only: CI builds `linux/amd64` solely — no
> multi-arch step and no native desktop builds. No image publish.


Date: 2026-12-13 · Fork: `YumamaX3/imgbrd-grabber` · Branch: `main` (the spent `feat/docker-native-web-platform` branch was promoted here 2026-12-13 and deleted)

## 1. Overview

Imgbrd-Grabber is transformed from a Qt desktop application into a headless,
Docker-native web platform: a real TypeScript backend, a React dashboard,
durable background processing, and a single-container deployment. No X11, VNC,
noVNC, Electron or remote desktop — the browser is the actual interface.

The upstream desktop tree (`src/`) is retained verbatim as the reference and
future re-sync source; it is not built into the container.

## 2. Upstream version

- Upstream: `Bionus/imgbrd-grabber`, default branch `master`.
- Pinned commit: `c0414fb5` — `feat: add dedicator video extension rotation (#3727)`.
- Tag relationship: `v7.14.0-6-gc0414fb5` (six commits after `v7.14.0`).
- Fork: `YumamaX3/imgbrd-grabber`; remote `upstream` points at Bionus for future sync.
- Platform branch: `main`, promoted from the completed `feat/docker-native-web-platform` working branch (deleted after promotion).
- The 31 bundled TypeScript site models were imported to `sources/bundled/` and
  evaluate unmodified in the new sandbox.

## 3. New architecture

npm workspaces monorepo. One Node process serves the API, the built SPA, and the
inline worker/scheduler (`WORKER_MODE=separate` supported). SQLite + WAL is the
default database; no external broker — the durable job table is the queue.

```
apps/api   Express 5, auth, REST /api/v1, SSE, worker + scheduler bootstrap, esbuild bundle
apps/web   React 19 + Vite + Tailwind v4 + TanStack Query + React Router, 16 pages
packages/  shared, domain, storage, source-compat, source-engine, search-engine,
           download-engine, filename, scheduler, library, metadata, notifications,
           automation, analytics, network, migration
sources/   bundled upstream site definitions
database/  Drizzle SQL migrations
docker/    entrypoint
```

ADRs (approach B — native TS re-host preserving the source contract; vm + host
network boundary; SQLite durability; SSE; single container) are in
`docs/ARCHITECTURE-DECISIONS.md`.

## 4. Technology stack

Node 22 · TypeScript 7 (strict, NodeNext ESM) · Express 5 · Drizzle ORM +
better-sqlite3 · zod 4 · undici · node:vm + esbuild for source models · jsdom
(HTML/XML bridge) · sharp (hashing/thumbnails) · bcryptjs · pino · React 19 ·
Vite 8 · Tailwind 4 · Vitest 5 · Playwright-ready e2e dir · Docker buildx + GHA.

## 5. Original features preserved

Multi-source merged search, the full `ISource`/`IApi` contract and `Grabber.*`
helper surface, per-source search formats and modifiers, blacklists/filters,
source auth/cookies/headers, filename tokens/options/conditionals/JS
expressions, favorites, saved searches, overlap-proof monitors with
incremental cursors, durable download queue with MD5 dedupe, duplicate policies,
metadata/sidecars, and upstream settings migration. See `FEATURE-PARITY.md`.

## 6. New features

Durable leased job queue with restart recovery and `.part` atomic writes;
SSRF-pinned HTTP with per-hop redirect validation; source health and
diagnostics; proxy/no-proxy and per-domain rate limiting; perceptual hashing
and a library index with thumbnails; automation workflows (no shell/eval);
notification channels (webhook/Telegram/Discord/ntfy/Gotify); indexed analytics
with daily rollups; online backup/restore; encrypted credentials at rest;
first-run setup, sessions and API tokens; a responsive 16-page dashboard with
command palette, theming and SSE updates.

## 7. Features still planned / honest limits

- **Out-of-process isolation for untrusted registry sources.** `node:vm` removes
  accidental capabilities and the host enforces the network boundary, but it is
  not a strong sandbox against determined arbitrary code. Bundled sources are
  trusted upstream code; registry/third-party sources currently carry the
  installer's trust. Worker-thread/process isolation is the next hardening step.
- **Multi-user RBAC enforcement on every route** — schema and auth primitives
  exist; default deployment is single-admin.
- **Live OIDC verification** against a real provider (code path present).
- **Docker-web only.** This fork ships a single `linux/amd64` container image;
  there is no multi-arch build and no native desktop packaging. The
  Dockerfile, entrypoint and CI build/smoke job are the verification path; the
  runtime artifact itself was proven directly with Node.
- Some advanced UI pages are honest empty states wired to the documented API
  rather than fully interactive forms.

## 8. Database

24 tables (users, sessions, api_tokens, settings, sources, registries,
credentials, search sessions/history/saved searches, images/tags, download
profiles, jobs/attempts, library_files, favorites, monitors/executions,
automations/executions, notifications, system_events, audit_log,
source_health, stats_daily). WAL, foreign keys, busy timeout, indexes, and
transactional forward migrations recorded in `_migrations`.

## 9. Security

SSRF guard (scheme/host/DNS/private-range, IPv4-mapped IPv6, pinned connect
address, revalidated redirects); path-traversal and Windows-reserved-name
sanitization; atomic verified file writes; bcrypt cost 12; hashed session and
API tokens; httpOnly SameSite cookies; rate-limited login; security headers;
AES-256-GCM credential encryption; log redaction; content-rating visibility.
Full threat model and residual risk: `docs/SECURITY-REVIEW.md`.

## 10. Deployment

```bash
docker compose up -d --build   # http://localhost:8787
```

Non-root `node` user, tini, healthcheck on `/readyz`, volumes
`/config /downloads /cache`, tmpfs processing, no-new-privileges + cap_drop ALL,
resource limits. Env reference: `docs/CONFIGURATION.md`, `docs/DOCKER.md`.

## 11–12. Environment and volumes

See `.env.example` and `docs/CONFIGURATION.md`. State: `/config` (db, secret,
credentials), `/downloads` (library), `/cache` (thumbnails), `/tmp/processing`.

## 13. Test results (this host, measured)

- `npx vitest run` — **342 passed / 30 files**, 0 failures.
- `npx tsc -b` — exit 0 across all packages and both apps.
- `npm run build -w @grabber/web` — success (CSS 33.28 kB, JS 371.38 kB; gz 7.25/114 kB).
- `node apps/api/build.mjs` — esbuild CJS bundle `apps/api/dist/server.cjs` (2.2 MB).
- **Artifact boot proof:** the bundled `server.cjs` was started with Node 25;
  `GET /healthz` and `/readyz` → 200, `GET /api/v1/sources` → 32 sources,
  `GET /api/v1/auth/status` → first-run setup JSON. Migrations applied to a
  temp data dir. This caught and fixed three real packaging defects: missing
  `apps/api/package.json`, the ESM/CJS entry guard, and `import.meta.url`
  resolution in the CJS bundle.
- **HTTP integration proofs (API suite, 28 tests):** auth/session/token
  lifecycle, multi-source search over a loopback fixture source, download
  streaming to disk with completion indexing, lease-loss refusal, confined
  library scan + thumbnails, monitor exactly-once enqueue under the
  DB-atomic claim, automation run (saved-search resolution, durable ledger,
  library-backed fingerprint predicates), auth-off vs admin-gated
  remaining-engine writes, backup integrity/list/export, redacted proxy
  state, restore-escape refusal, and restart recovery across a real second
  boot on the same data dir.

## 14. CI/CD

`.github/workflows/ci.yml` (the fork's only workflow): install, `tsc -b`, full
vitest, web build, Docker `linux/amd64` build + container smoke (readiness,
non-root uid, health). No multi-arch step and no native desktop builds.
SBOM/provenance and image publish are documented next steps, not yet enabled.

## 15. Known limitations

See §7. Additionally: exiftool is optional (ffmpeg is in the runtime image);
the Qt desktop tree is reference-only; the upstream telemetry endpoint is not
used; source-model JS helper coverage tracks the bundled corpus and may need
new helpers for future upstream models.

## 16. Upgrade and backup

`docs/UPGRADING.md`, `docs/BACKUP-RESTORE.md`. Online SQLite backup/restore,
config export/import, and a non-destructive importer for upstream
`settings.ini` configurations with preview and natural-key dedupe.

## 17. Repository structure

`apps/{api,web}`, `packages/*` (16 packages), `sources/bundled`,
`database/migrations`, `docker`, `tests`, `docs`, `Dockerfile`, `compose.yaml`,
`.env.example`, `CHANGELOG.md`.

## 18. Significant trade-offs

Native TS re-host over extracting the Qt core (one language/runtime, but the C++
host semantics must be reproduced and are pinned by tests); durable SQLite queue
over an external broker (simple single-node recovery, horizontal scale needs
Postgres); vm + host network over full process isolation (compatibility and
simplicity now, stronger isolation owed for untrusted registries); SSE over
WebSockets (sufficient one-way real-time, proxy-friendly).
