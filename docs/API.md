# API Reference

Versioned REST API under `/api/v1`. All request and response bodies are JSON.
The interactive OpenAPI document is served at `/api/v1/openapi.json`.

## Conventions

- **Errors:** single envelope, never an HTML error page:
  ```json
  { "error": { "code": "VALIDATION", "message": "Human-readable", "details": {} } }
  ```
  Codes map to HTTP status: `VALIDATION`/`BAD_REQUEST` 400/422, `UNAUTHORIZED` 401,
  `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409, `RATE_LIMITED` 429,
  `UPSTREAM`/`NETWORK` 502, `TIMEOUT` 504, `INTERNAL` 500.
- **Auth:** session cookie `grabber_session` (httpOnly, SameSite=Lax) or
  `Authorization: Bearer <api-token>`. When `AUTH_REQUIRED=false`, auth is optional.
- **Pagination:** list endpoints accept `limit` and `offset` (or cursor where noted),
  returning `{ items, total, limit, offset }`.
- **Idempotency:** safe methods are read-only; retries of POST that create jobs
  may be de-duplicated by the client-supplied `Idempotency-Key` where supported.

## Health

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/healthz` | no | liveness (process up) |
| GET | `/readyz` | no | readiness (database round-trip) |

## Auth

| Method | Path | Description |
|---|---|---|
| GET | `/auth/status` | `{ setupNeeded, authRequired, oidcEnabled }` |
| POST | `/auth/setup` | first-run admin creation (403 after first user) |
| POST | `/auth/login` | `{ username, password }` → session cookie |
| POST | `/auth/logout` | revoke current session |
| GET | `/auth/me` | current user |
| GET/POST/DELETE | `/auth/tokens` | API token CRUD; token shown once on create |

Login is rate-limited (10 attempts / 15 min per IP). General API: 300 req/min.

## Sources

| Method | Path | Description |
|---|---|---|
| GET | `/sources` | installed sources with enabled state and manifest |
| GET | `/sources/:id` | one source detail |
| PATCH | `/sources/:id` | enable/disable, config |
| POST | `/sources/:id/test` | connectivity/auth test |
| GET/POST | `/sources/registries` | registries |
| POST | `/sources/registries/:id/sync` | check and install updates (checksum verified) |

## Search

| Method | Path | Description |
|---|---|---|
| POST | `/search` | run a multi-source search `{ query, sourceIds, page, limit, filters }` |
| GET | `/search/sessions` | search sessions |
| POST | `/search/sessions` | create a persistent search session |
| GET/POST/DELETE | `/saved-searches` | named searches |
| GET | `/search/history` | recent queries |

Search is asynchronous-capable: long multi-source searches report progress on
the event stream and can be cancelled.

## Downloads and jobs

| Method | Path | Description |
|---|---|---|
| POST | `/downloads/enqueue` | enqueue images `{ images, profileId, priority }` |
| GET | `/downloads` | durable queue (`?state=&sourceId=&limit=`) → `{ jobs }` |
| GET | `/downloads/:id` | one job with attempts and progress |
| POST | `/downloads/:id/cancel` · `/downloads/:id/retry` · `/downloads/:id/priority` | per-job control |
| POST | `/downloads/pause` · `/downloads/resume` | global queue pause/resume |
| POST | `/downloads/retry-failed` · `/downloads/reorder` | bulk retry / reorder |

Job states: `pending, queued, resolving, downloading, verifying, processing,
completed, failed, retrying, paused, cancelled, skipped, duplicate`.

## Library

| Method | Path | Description |
|---|---|---|
| GET | `/library/files` | paginated, filterable gallery index |
| GET | `/library/files/:id` | detail |
| POST | `/library/scan` | start a scan job |
| GET | `/library/duplicates` | duplicate groups |
| POST | `/library/bulk` | rename/move/delete (delete requires `confirm:true`) |
| GET | `/library/thumb/:hash` | content-addressed thumbnail |

## Monitors, favorites, automations

| Method | Path |
|---|---|
| GET/POST/PATCH/DELETE | `/monitors`, `/monitors/:id` |
| POST | `/monitors/:id/run` · `/pause` · `/resume` |
| GET | `/monitors/:id/executions` |
| GET/POST/DELETE | `/favorites` |
| GET/POST/PATCH/DELETE | `/automations`, `/automations/:id` |
| POST | `/automations/:id/run` · GET `/automations/:id/executions` |

## Settings, network, notifications, analytics, backup

| Method | Path |
|---|---|
| GET/PATCH | `/settings` |
| GET/PUT | `/network` (proxy, concurrency, headers) · POST `/network/test` |
| GET/POST/PATCH/DELETE | `/notifications`, `/notifications/:id` · POST `/notifications/:id/test` |
| GET | `/analytics/overview`, `/analytics/downloads`, `/analytics/sources` |
| POST | `/backup` · GET `/backups` · POST `/backups/:file/restore` |
| POST | `/migrate/preview` · POST `/migrate/apply` (upstream settings.ini import) |

## Events

`GET /api/v1/events` is a Server-Sent Events stream. Events carry an `id`,
`event` name (`job.updated`, `monitor.run`, `source.health`, …) and JSON `data`.
Reconnect with `Last-Event-ID`; missed events are replayed from the in-process
ring buffer, and the client invalidates the relevant TanStack Query keys.
