# Changelog

All notable changes to the web platform successor are recorded here. The format
follows Keep a Changelog; versions follow Semantic Versioning. This fork is based
on upstream `Bionus/imgbrd-grabber` at `v7.14.0-6-gc0414fb5`.

## [Unreleased] — Docker-native web platform

### Added

- Headless Docker deployment: multi-stage Dockerfile, non-root runtime,
  tini entrypoint, health checks, compose with persistent volumes, CI workflow
  with build, test and container smoke run.
- TypeScript monorepo: `apps/api` (Express 5), `apps/web` (React 19 + Vite +
  Tailwind v4), and domain packages.
- Source compatibility: the upstream `ISource`/`IApi` contract and `Grabber.*`
  helper surface run in a sandboxed VM; the original TypeScript site models are
  bundled and evaluated without modification. Host-executed, SSRF-pinned HTTP
  client with cookie jar and revalidated redirects.
- Search engine: query AST and parser, per-source format visitor, blacklist and
  post-filters, multi-source merge with MD5 dedupe, bounded orchestration with
  cancellation and result cache.
- Durable download engine: SQLite-backed job queue, lease heartbeats, retries
  with exponential backoff/jitter and `Retry-After`, `.part` streaming with
  Range resume, atomic verified rename, per-source and global concurrency,
  pause/resume/cancel/retry controls.
- Filename engine: upstream-compatible tokens and options, conditionals,
  sandboxed JavaScript expressions, path sanitization and live preview.
- Library: streaming MD5/SHA-256/perceptual hashing, incremental scan,
  duplicate groups and policies, content-addressed thumbnail cache.
- Scheduler: persistent monitors with overlap-proof atomic runs, incremental
  date/id cursors, delay and cap semantics, execution history, restart recovery.
- Metadata and notifications: optional exiftool/ffmpeg/ImageMagick integration
  with copy-first atomic writes; webhook, Telegram, Discord, ntfy and Gotify
  channels with isolated dispatch and redaction.
- Analytics: indexed aggregate queries, daily rollups and TTL overview cache.
- Network configuration: proxy precedence and `no_proxy`, per-domain rate
  limiting, header/cookie merge, connectivity tester.
- Backup and migration: online SQLite backup/restore, settings export/import,
  and an importer for upstream `settings.ini` configurations with preview.
- Security: SSRF guard with DNS pinning, path-traversal protection, encrypted
  credentials at rest, bcrypt sessions, hashed API tokens, rate-limited login,
  security headers, audit log, and an honest security review of sandbox limits.
- Web dashboard: 16 routed pages, command palette, dark/light themes, responsive
  layout, TanStack Query server state, SSE real-time updates, login and first-run
  setup, accessible component kit.

### Notes

- The upstream Qt/C++ desktop tree remains in `src/` as the reference
  implementation and future re-sync source; it is not built into the container.
- `node:vm` is not a strong boundary against arbitrary untrusted code; bundled
  sources are trusted upstream code, and out-of-process isolation for registry
  sources is the documented next hardening step.
