# Troubleshooting

## Logs and health

```bash
docker compose logs -f grabber
curl -fsS http://localhost:8787/healthz   # process
curl -fsS http://localhost:8787/readyz    # database + storage
```

Logs are structured JSON with request/job/source context and redacted secrets.
Set `LOG_LEVEL=debug` for more detail.

## Sources

- **A source fails every request:** open Sources → the source → diagnostics.
  Health, last error, rate-limit and auth status are recorded. One failed request
  does not permanently disable a source.
- **Login/cookies fail:** re-enter credentials or import a fresh cookie for the
  site; auth profiles are per source. Narrow login success checks upstream mean
  some sites need a cookie import rather than form login.
- **"SSRF blocked":** the target resolves to a private/loopback/metadata address.
  For a genuinely trusted LAN source, set `SSRF_ALLOW_HOSTS=host`; do not set
  `SSRF_ALLOW_PRIVATE=true` broadly.
- **Timeout / 429:** the source is slow or rate-limiting. Per-source concurrency
  and intervals are configurable under Network; retries use backoff and honor
  `Retry-After`.

## Downloads

- **Jobs stuck after restart:** the boot recovery reclaims expired leases,
  cleans stale `.part` files and resumes or requeues interrupted jobs. Check the
  job's attempts and error detail.
- **Duplicate detected:** the MD5/SHA-256 already exists. Policy (skip, copy,
  move, symlink, hardlink) is set per download profile.
- **Disk full:** the transfer stops before publishing a final file; free space
  and retry. No partial file is renamed into the library.
- **Conversion/metadata failed:** the original is preserved; processing works on
  a copy. Ensure `ffmpeg`/`exiftool` are installed (the runtime image includes
  ffmpeg; exiftool is optional).

## Database

SQLite WAL. If `readyz` reports a database error:

1. Back up `/config/db/grabber.sqlite*`.
2. Check disk space and volume permissions.
3. Migrations are transactional; a failed migration stops boot with the file
   name and error — restore the backup and report the issue rather than editing
   the schema by hand.

## Web UI

- **Blank page / stale assets after upgrade:** hard-refresh; the SPA is served
  with hashed asset names.
- **Login loop:** check `COOKIE_SECURE` — over plain HTTP it must be `auto` or
  `never`; `always` requires HTTPS.
- **Real-time updates frozen:** the SSE stream reconnects automatically; a
  reverse proxy must allow long-lived connections and disable response
  buffering for `/api/v1/events`.
