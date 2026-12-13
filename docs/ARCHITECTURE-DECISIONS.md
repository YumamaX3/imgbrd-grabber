# Architecture Decisions

Format: Nygard-lite ADRs. Each decision records context, the options weighed, the
decision, and its consequences. Superseded decisions stay on the record.

Upstream pinned at `c0414fb5` (`v7.14.0-6-gc0414fb5`), fork `YumamaX3/imgbrd-grabber`.

---

## ADR-001 — Reusable core strategy

**Context.** The upstream is a Qt 6 C++ desktop application whose real asset is a
corpus of 31 TypeScript site definitions (plus 4 legacy `.js`) written against
`src/sites/types.d.ts`. The deliverable must be a headless Docker web platform with
no X11/VNC/Electron.

**Options.**

- **A. Extract the C++ headless core** (`lib/`) and wrap it in a service.
- **B. New TypeScript backend that consumes the existing TS source models natively.**
- **C. Hybrid: new web platform + separately isolated C++ engine binary.**

**Evaluation.**

| Criterion | A | B | C |
|---|---|---|---|
| Maintainability | Qt 6 Widgets/Quick is entangled with `Profile`, GUI-bound signals; extracting a clean core is a large refactor of 700+ files | Whole platform one language, one toolchain, one test runner | Two toolchains, two runtimes, IPC contracts, Qt still needed for the engine |
| Compatibility | Perfect by construction | The `ISource` contract is plain JS/TS; a TS runtime executes the same code | Perfect, at the price of a Qt runtime in the image |
| Testability | Catch2 only, GUI fixtures | Vitest + the upstream `model.spec.ts` files can run as-is | Mixed |
| Resource use | Qt Core+Network minimal but still ~100MB+ image | One Node/Bun process | Extra process, extra memory |
| Docker | Qt deps + C++ toolchain in build | Clean `node:22`/distroless-style image | Both toolchains |
| Long-term stability | Tied to Qt upstream churn | Tied to the contract file (stable, versioned by upstream) | Worst of both |

**Decision: B.** The TypeScript backend executes the upstream site models in a
sandboxed runtime and preserves the `types.d.ts` contract verbatim; the front-end
is a React SPA. The C++ desktop tree stays in the repository as upstream
reference (and for future re-syncs), but is not part of the container.

**Consequences.** We must reimplement the C++ *host* semantics (search AST, filename
AST, auth flows, downloader) in TS, guided by the C++ source as the reference
specification. Upstream site definitions keep working as long as the contract
holds. `src/sites/types.d.ts` is vendored into our source-compat package as the
authoritative contract.

---

## ADR-002 — Runtime and language

**Context.** Node 25 and Bun are both on the dev host; Docker images usually ship
Node 22 LTS.

**Decision.** Node.js 22 LTS + TypeScript (strict), ESM. Bun is used only as a
local convenience where an equivalent npm script exists; nothing depends on it.
Rationale: the production container runs Node; the dev host must match the
runtime semantics as closely as possible, and the long-term-support line is what
the deployment target receives.

**Consequences.** All code is ESM with `node:` core imports. No Bun-only APIs.

---

## ADR-003 — Persistence

**Context.** Upstream kept everything in `settings.ini` via `QSettings`.

**Decision.** SQLite (WAL, `foreign_keys=ON`, `busy_timeout`) through Drizzle ORM,
with number of connections bounded: one writer connection, pooled readers, and
a single job-worker process per installation. PostgreSQL is supported through the
same Drizzle schema where a multi-user deployment justifies it (driver selected by
`DATABASE_URL` shape / `DATABASE_DRIVER`).

**Why not Redis/RabbitMQ/Kafka.** A single-user personal installation does not
need them; a durable DB table with leases and heartbeats gives recovery across
restarts with one dependency less. The queue table *is* the broker.

**Consequences.** Job durability = rows in SQLite. Recovery = reclaiming expired
leases at boot. Scaling out means libsql/Turso or Postgres, not a broker.

---

## ADR-004 — Source sandbox

**Context.** Site models are code from disk or from registries. The brief warns
that a Node VM context is not a security boundary.

**Decision.** Three layers:
1. **Host-controlled network:** models never receive `fetch`; their returned
   `IRequest`s are executed by the host's HTTP client, which applies SSRF
   validation, timeouts, proxy, cookies and credentials.
2. **Undefined globals:** the sandbox context exposes no `require`, `process`,
   `fs`, `fetch`, `XMLHttpRequest`, `WebSocket`, `globalThis` escape hatch except
   the documented helper surface (`utils`, `host` read-only helpers).
3. **Least-privilege execution:** models run in a `node:vm` context with a hard
   synchronous timeout; for sources not marked trusted, the parse step runs out of
   process (`worker_threads` with resource limits) so a crash or an infinite loop
   cannot take the API down. The trust model and its honest limits are documented
   in `docs/SECURITY-REVIEW.md`.

**Consequences.** A malicious model can still consume CPU until its timeout and
can attempt prototype tricks inside its own realm; it cannot reach the filesystem
or network directly, and the host re-validates every URL it asks for.

---

## ADR-005 — Queue and scheduler durability

**Decision.** One `jobs` table with a lease-based state machine
(`pending → queued → resolving → downloading → verifying → processing → completed`
plus `failed`, `retrying`, `paused`, `cancelled`, `skipped`, `duplicate`).
Workers claim rows with `UPDATE ... WHERE id IN (SELECT ... LIMIT n)` inside a
transaction and renew heartbeats; a boot-time recovery pass returns rows with an
expired lease to `queued` and cleans `*.part` files. Monitors use
`monitor_executions` with a unique partial index per monitor so two runs can
never overlap.

**Consequences.** Restart-safe by construction; at-least-once execution demands
idempotent finalization (atomic rename from a temp file, dedup by MD5).

---

## ADR-006 — Real-time transport

**Decision.** Server-Sent Events (`GET /api/v1/events`) over WebSockets: one-way
server→client is all the dashboard needs, it survives proxies, needs no handshake
library, and reconnects natively with `Last-Event-ID`. The event bus is in-process
(single node) and replayed from DB for missed events on reconnect.

---

## ADR-007 — Frontend stack

**Decision.** React 19 + TypeScript + Vite + Tailwind CSS v4 + TanStack Query +
React Router + a small accessible component kit (Radix primitives, no full
component framework). Reasons: fastest dev feedback, smallest runtime, full control
over the design system; no server-side rendering is needed for an authenticated
dashboard.

---

## ADR-008 — Single container, multiple processes

**Decision.** One image runs the API server (which also serves the built SPA) and
an in-process job worker + scheduler started by the same entrypoint (with an
`WORKER_MODE=inline|separate` escape hatch). A supervisor entrypoint handles
SIGTERM → drain → exit. The default compose file needs no database/Redis
container.

---

## ADR-009 — API style

**Decision.** Versioned REST under `/api/v1`, zod-validated input, one error
envelope `{ error: { code, message, details? } }`, cursor or offset pagination per
resource, OpenAPI served at `/api/v1/openapi.json` generated from route schemas.

---

## ADR-010 — Metadata and media processing

**Decision.** Optional integrations behind a capability probe: exiftool, ffmpeg,
imagemagick are detected at boot; absent tools disable their features honestly in
the UI/API instead of failing. Processing is asynchronous in the job system, and a
failed conversion never touches the verified original (it works on a copy).

---

## ADR-011 — Auth

**Decision.** Single-user by default (first-run setup creates the admin),
bcrypt/argon2id password hashing, DB-backed httpOnly cookies plus API tokens
(hashed at rest), optional OIDC. RBAC (`admin`/`user`) is modeled now so multi-user
is a configuration change, not a schema migration.

---

## ADR-012 — Monorepo layout

**Decision.** npm workspaces:

```
apps/api        Express API + worker + scheduler entrypoints
apps/web        React SPA
packages/domain        shared TS types (Image, Source, Job…)
packages/source-compat sandbox + types.d.ts contract + model loader
packages/source-engine search AST, HTTP client, SSRF, auth
packages/search-engine orchestration, merge, filter, cache
packages/download-engine durable queue, transfer, verify
packages/scheduler     monitors, saved-search runs, automations
packages/library       index, dedup, scanning
packages/metadata      exif/ffmpeg integration
packages/storage       config, paths, backup/restore
packages/notifications notification channels
packages/shared        logger, errors, ids, zod helpers
sources/bundled        upstream site definitions (imported)
database/migrations    drizzle SQL
docker/                entrypoint, compose helpers
tests/                 integration + e2e + fixtures
docs/
```

No circular dependencies: `shared` ← everything; `domain` ← engines;
`source-compat` ← `source-engine` ← `search-engine`; `storage` ← all services.
