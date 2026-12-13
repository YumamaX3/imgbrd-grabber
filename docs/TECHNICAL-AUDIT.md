# Technical Audit of Upstream

Scope: upstream `Bionus/imgbrd-grabber` @ `c0414fb5`, read from source on 2026-12-13.
This audit judges what to keep, modernize, or leave behind; it is not a bug hunt
against upstream maintainers.

## Strengths worth preserving

1. **The site-definition contract** (`src/sites/types.d.ts`). A single, typed,
   declarative surface covers JSON, XML, RSS and regex APIs, multiple auth flows,
   pagination, tag typing and search-syntax divergence. 31 models built on it.
2. **Host-executed requests.** Models describe requests; the host performs them.
   This separation is the main reason the corpus can be re-hosted safely.
3. **Search AST.** One universal query AST mapped to per-source syntax
   (`search-format-visitor.cpp`) keeps blacklist/filter logic source-agnostic.
4. **Filename AST.** Tokens, options, conditionals and JS nodes are a real
   template language, already specified by `docs/docs/filename.md`.
5. **Incremental monitors.** The monitor model keeps a per-monitor date/id cursor
   so reruns detect only new posts.

## Weaknesses the successor must not inherit

1. **In-memory download queue.** Queue state dies with the process; no resume,
   no retry history, no per-job persistence (`downloader/download-queue.cpp`).
2. **INI-file state.** `Profile`/`QSettings` mixes credentials, cookies,
   favorites, monitors and MD5 lists in one file; no schema, no migrations,
   no transactions, no multi-process safety.
3. **GUI-coupled architecture.** Core signals are consumed by widgets;
   headless use is a second-class CLI path.
4. **No test isolation for sources.** Site tests require live websites
   (`src/lib/tests`, `model.spec.ts` with real hosts).
5. **Auth checks are narrow.** Login success detection relies on cookie names or
   redirect fragments per site (documented in the remake plan as a trap).
6. **Single-user assumptions** baked into settings and paths.
7. **Manual-only source updates** with no verification of downloaded code.

## Modernization targets

| Area | Upstream | Successor |
|---|---|---|
| Runtime sandbox | QJSEngine in-process | node:vm + host-enforced network, SSRF-pinned |
| Persistence | settings.ini | SQLite WAL, migrations, indexes, transactions |
| Job durability | memory | lease-based durable queue with recovery |
| UI | Qt Widgets/QML | React SPA over REST + SSE |
| Sources updates | manual copy | registries with checksums, pinning, rollback |
| Credentials | plaintext INI | encrypted at rest (AES-256-GCM) |
| Duplicates | MD5 only | MD5 + SHA-256 + perceptual hash |
| Testing | live-site integration | deterministic fixtures + local mock servers |

## Measured limitations of this successor's sandbox

`node:vm` removes accidental capabilities but is **not** a security boundary
against an attacker who controls the model code and knows vm escapes. Mitigations
in place: no network in the realm (the host performs all requests after SSRF
validation), no filesystem, no process, synchronous timeout, and source
provenance tracking (registry checksums/signatures). Out-of-process isolation is
the planned hardening step for untrusted registry sources.

## Known upstream defects observed in passing

- `regexToTags` drops matches whose `name` repeats across namespaces instead of
  merging counts.
- Pagination math mixes 0-based and 1-based page conventions across sources
  (`fixPageUrl` usage differs between models).
- Extension parsing stops at `:` so URLs with port-like fragments mis-derive the
  extension.
- Date parsing assumes UTC in some sources and local time in others.

These inform the successor's test fixtures rather than implying upstream
breakage in ordinary use.
