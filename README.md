# Imgbrd-Grabber Web

A Docker-native, headless, web-based imageboard and booru management platform —
a modern successor to [Bionus/imgbrd-grabber](https://github.com/Bionus/imgbrd-grabber).

The original desktop application's power — multi-source search, the TypeScript
site-definition corpus, advanced filename templates, favorites, monitors,
duplicate detection — is preserved and re-homed behind a real backend, a real
web dashboard, durable background jobs, and a single-container deployment.

**No desktop environment. No X11. No VNC. No remote desktop.** The browser is the
actual interface.

> **Status:** complete on `main` — the Docker-native web platform is built,
> integrated, and CI-green. Forked from upstream at `c0414fb5`
> (`v7.14.0-6-gc0414fb5`); upstream `master` is still at that pin (zero drift
> measured 2026-12-13). The feature table below reports only what is
> implemented, tested, and browser-proven on this branch.

## What works today

Measured from the code and test suite on this branch:

| Area | State |
|---|---|
| Upstream site corpus | 31 bundled TypeScript models evaluate in the sandbox; host-executed HTTP |
| Source engine | SSRF-pinned HTTP client, cookies, manual revalidated redirects, model query/parse bridge |
| Search engine | parser, format visitor, filters, multi-source merge, orchestrator; HTTP `POST /search` wired |
| Download engine | durable queue, leases, retries with jitter, `.part` + atomic rename, resume, dedupe, concurrency; inline worker started in bootstrap |
| Filename engine | token/conditional/JS template compatibility |
| Scheduler | persistent monitors, overlap-proof runs, incremental cursors, execution history; scheduler loop started in bootstrap |
| Library | streaming md5/sha256/perceptual hash, scan, duplicates, policies, thumbnails; confined scan + completion indexing |
| Metadata / notifications | exiftool/ffmpeg optional integration; webhook/Telegram/Discord/ntfy/Gotify channels with redacted config reads and test dispatch |
| API | `/api/v1` auth, sessions, tokens, settings, sources, health, SSE events, search, downloads, library, monitors, favorites, saved searches, analytics, automations, backup/restore+import, network/proxy, notifications |
| Web dashboard | React 19 + Vite + Tailwind v4 shell, 16 routes, login/setup, Explore against the real search API |
| Persistence | SQLite + WAL, Drizzle schema, transactional migrations |
| Docker | multi-stage Dockerfile, compose, non-root, healthcheck, volumes, CI smoke run |

**Integration, measured.** The HTTP→engine wave is complete: `apps/api`
mounts health, auth/sessions/tokens, settings, sources, SSE events, search,
downloads/jobs, library, monitors/scheduler, favorites, saved searches,
automations, analytics, backup/restore+import, network/proxy, and
notifications. The inline worker and scheduler start in bootstrap (recovery
first, then claiming), and production composes those same deps for the
remaining engines — so the Docker image serves every mounted route, not a
subset. The full battery is **342/342 green** across 30 files, `tsc -b` is
clean, and the bundled `server.cjs` was booted directly (health/readiness
200, 32 sources). End-to-end HTTP proofs cover search→download→library,
monitor exactly-once enqueue, automation run-to-library, and restart
recovery (interrupted claimed job requeued and completed; stale monitor run
failed with its cursor preserved).

**Container verification:** CI on `main` is green for `test` and `docker`
(latest measured: real-pages seal `3840399b` run `49076889322`, both jobs
`success`). The dashboard's twelve formerly-placeholder desks (Library,
Monitors, Favorites, Saved Searches, Automations, Analytics, Network,
Sessions, History, Logs, Notifications, Backup) now render real API data —
Sessions/History/Logs compose honestly from monitor runs, download jobs,
and the live SSE stream where no dedicated endpoint exists. The amd64 image builds and the live container passes
first-boot/readiness/non-root smoke. This fork is Docker-web only: CI builds
`linux/amd64` solely (no multi-arch step, no native desktop builds). See
`docs/FINAL-REPORT.md`.

## Quick start

```bash
git clone https://github.com/YumamaX3/imgbrd-grabber.git
cd imgbrd-grabber
git checkout main
docker compose up -d --build
```

Open <http://localhost:8787> and create the admin account on first run.

Volumes:

- `/config` — database, settings, encrypted credentials, session secret
- `/downloads` — downloaded media and library
- `/cache` — thumbnails and regenerable cache

See [`docs/DOCKER.md`](docs/DOCKER.md) for the full deployment guide, environment
variables, upgrades and backups.

## Architecture

One Node process serves the API, the built SPA, and (by default) the inline job
worker and scheduler. SQLite is the default database; Postgres is supported by
the same schema for multi-user deployments. No Redis, RabbitMQ or external
broker is required — the durable job table *is* the queue.

```
apps/api        Express 5 API + worker + scheduler bootstrap
apps/web        React 19 dashboard
packages/
  domain        normalized image + job state machine
  shared        errors, logger, events, paths, SSRF guard
  storage       config, Drizzle schema, migrations, db handle
  source-compat upstream contract + sandbox + Grabber.* bridge
  source-engine pinned HTTP client, auth, model execution
  search-engine query AST, filters, merge, orchestration
  download-engine durable transfer queue
  scheduler     monitors and scheduled runs
  library       hashing, scan, duplicates, thumbnails
  metadata      exiftool / ffmpeg / sidecars
  notifications channels and dispatch
sources/bundled the upstream site definitions, imported verbatim
database/       SQL migrations
```

Decisions and their rejected alternatives:
[`docs/ARCHITECTURE-DECISIONS.md`](docs/ARCHITECTURE-DECISIONS.md).

## Upstream compatibility

The upstream `ISource`/`IApi` contract (`src/sites/types.d.ts`) and the
`Grabber.*` helper surface are the compatibility boundary. Bundled models are
the original TypeScript, executed in a sandbox with host-controlled networking.
See:

- [`docs/UPSTREAM-ARCHITECTURE.md`](docs/UPSTREAM-ARCHITECTURE.md)
- [`docs/UPSTREAM-REMAKE-PLAN.md`](docs/UPSTREAM-REMAKE-PLAN.md)
- [`docs/FEATURE-PARITY.md`](docs/FEATURE-PARITY.md)
- [`docs/SOURCE-COMPATIBILITY.md`](docs/SOURCE-COMPATIBILITY.md) *(planned)*

## Security

SSRF validation with DNS pinning and per-hop redirect checks, path-traversal
protection, atomic verified file writes, encrypted credentials at rest,
bcrypt sessions, rate-limited login, and an honest account of the vm sandbox's
limits. See [`docs/SECURITY-REVIEW.md`](docs/SECURITY-REVIEW.md).

## Development

```bash
npm install
npm run typecheck
npm test
npm run dev          # API + web in parallel
```

Requirements: Node 22+, npm workspaces. Docker is not required for development.

## Attribution and license

Forked from [Bionus/imgbrd-grabber](https://github.com/Bionus/imgbrd-grabber),
licensed under the Apache License 2.0 (see `LICENSE` and `NOTICE`). The upstream
C++/Qt desktop tree remains in `src/` as the reference implementation and future
re-sync source; it is not part of the container image.

This successor preserves upstream attribution and does not claim the original
work as its own.
