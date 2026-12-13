# Backup and Restore

## What to back up

The stateful shores are:

- `/config` — SQLite database, settings, encrypted source credentials and
  cookies, the generated session secret.
- `/downloads` — downloaded media and the library.
- `/cache` is regenerable and need not be backed up.

## Online backup (recommended)

The API provides a consistent online backup using SQLite's backup API, so the
database can be copied while the app is running:

```bash
curl -X POST http://localhost:8787/api/v1/backup \
  -H "Authorization: Bearer $TOKEN"
```

This writes a timestamped snapshot under the backups directory and runs
`PRAGMA integrity_check` on the result. List backups with `GET /api/v1/backups`.

To restore, stop the worker/API or use the restore endpoint, which closes the
current handle, copies the chosen snapshot over the database, and reopens it:

```bash
curl -X POST http://localhost:8787/api/v1/backups/<file>/restore \
  -H "Authorization: Bearer $TOKEN"
```

A safety copy of the pre-restore database is kept beside the target.

## Offline backup

```bash
docker compose stop grabber
tar czf grabber-backup-$(date +%F).tgz data/config data/downloads
docker compose start grabber
```

Restore by extracting the archive over the host volumes before starting the
container.

## Configuration export / import

Settings, sources, download profiles, monitors and favorites can be exported as
JSON. Secrets are redacted unless an explicit, key-authorized export requests
them; treat any file that includes secrets as sensitive. Import validates the
payload and never silently overwrites existing records without a matching
policy.

## Migrating from the desktop application

The importer reads an existing Imgbrd-Grabber configuration directory
(`settings.ini` and related files) without modifying it:

1. `POST /api/v1/migrate/preview` with the config path or uploaded archive.
2. Review the preview: detected sources, favorites, blacklist, monitors, MD5
   records, and a list of skipped/unsupported entries with reasons.
3. `POST /api/v1/migrate/apply` to import. Natural keys prevent duplicate
   sources, favorites and monitors on repeated imports.
4. Re-enter source credentials and cookies; secrets are not migrated in plaintext
   from the INI automatically.

## Upgrade safety

Migrations are transactional and run at boot. Take a backup before crossing
major versions. See `docs/UPGRADING.md`.
