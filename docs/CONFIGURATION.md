# Configuration

The platform is configured by environment variables at boot and by in-app
settings stored in the database. Environment variables control deployment
shape; database settings control user-facing behavior.

## Environment variables

All are optional; defaults are safe for a single-container personal install.

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8787` | HTTP listen port |
| `HOST` | `0.0.0.0` | Bind address |
| `TZ` | `UTC` | Timezone for schedules and display |
| `GRABBER_DATA_DIR` | `/config` | State root (database, secret, credentials) |
| `CONFIG_DIR` | `$GRABBER_DATA_DIR` | Config directory override |
| `DOWNLOADS_DIR` | `/downloads` | Library/download root |
| `CACHE_DIR` | `$GRABBER_DATA_DIR/cache` | Thumbnails and regenerable cache |
| `TMP_DIR` | `/tmp` | Processing temp directory |
| `DATABASE_DRIVER` | `sqlite` | `sqlite` or `postgres` |
| `DATABASE_URL` | `file:$CONFIG_DIR/db/grabber.sqlite` | SQLite file or Postgres DSN |
| `LOG_LEVEL` | `info` | `trace,debug,info,warn,error` |
| `LOG_PRETTY` | auto | Pretty logs (default on outside production) |
| `WORKER_MODE` | `inline` | `inline` (same process) or `separate` |
| `WORKER_CONCURRENCY` | `3` | Global parallel downloads (capped 32) |
| `PER_SOURCE_CONCURRENCY` | `2` | Per-source request/download cap |
| `HTTP_PROXY` / `HTTPS_PROXY` / `SOCKS_PROXY` | — | Outbound proxy |
| `USER_AGENT` | built-in | Default User-Agent |
| `AUTH_REQUIRED` | `true` | Require login; set `false` only on a trusted network |
| `SESSION_SECRET` | generated | Key for sessions and credential encryption; auto-generated to `/config/.session-secret` |
| `COOKIE_SECURE` | `auto` | `auto`, `always`, `never` |
| `SSRF_ALLOW_HOSTS` | — | Comma-separated hostnames allowed to resolve to private addresses |
| `SSRF_ALLOW_PRIVATE` | `false` | Allow private/loopback targets (not recommended) |
| `MAX_DOWNLOAD_BYTES` | `2147483648` | Per-file size cap (2 GiB) |
| `REQUEST_TIMEOUT_MS` | `120000` | Outbound request timeout |
| `SOURCE_SANDBOX_TIMEOUT_MS` | `10000` | Model evaluation timeout |
| `CONTENT_VISIBILITY` | `all` | `all`, `hide-explicit`, `safe-only` |
| `OIDC_ISSUER` / `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | — | Optional OIDC login |
| `PUBLIC_URL` | — | External URL (OIDC redirects, links) |

Validation runs at startup; an invalid value (for example a non-numeric port or
`postgres` driver without `DATABASE_URL`) fails boot with a clear error rather
than running with a half-valid configuration.

## In-app settings

Settings are key-value JSON rows in the `settings` table, validated against a
zod registry with defaults and descriptions. The Settings page groups them:

- General, Storage, Sources, Authentication, Network/Proxy, Downloads,
  Filename, Metadata, Duplicates, Monitors, Notifications, Automations,
  Security, Appearance, Advanced, Backup/Restore.

Every write is validated; unknown or malformed values are rejected with a
`VALIDATION` error and field-level details. Settings persist across restarts
and are included in backups.

## Secrets

`SESSION_SECRET` encrypts stored source credentials and cookies (AES-256-GCM
derived key) and signs session tokens. It is never logged; the logger redacts
`password`, `token`, `secret`, `cookie`, `authorization` and `apiKey` fields.
If the secret is lost, encrypted credentials must be re-entered; existing
sessions are invalidated.

## First run

With an empty database, the API reports `setupNeeded: true`. The first account
created through `/api/v1/auth/setup` becomes the admin; the setup endpoint then
returns 403. With `AUTH_REQUIRED=false`, the API serves without a session for
trusted local deployments.
