# Upgrading

## Docker Compose

```bash
git pull
docker compose build --pull
docker compose up -d
```

Or, for published images:

```bash
docker compose pull
docker compose up -d
```

The entrypoint runs database migrations automatically. Each migration file is
applied inside a transaction and recorded in `_migrations`; a failure stops the
container with the failing file and error in the log rather than serving a
partially migrated database.

## Before a major upgrade

1. Take a backup: `POST /api/v1/backup` or stop and archive `/config` and
   `/downloads`.
2. Read `CHANGELOG.md` for breaking changes and new required environment
   variables.
3. Check that `/readyz` is green on the current version first.

## Rollback

Database migrations are forward-only. To undo an upgrade:

1. Stop the container.
2. Restore the pre-upgrade `/config` backup (and `/downloads` if the release
   changed file layout).
3. Start the previous image tag.

Do not point an older image at a database migrated by a newer major release.

## From the desktop application

There is no in-place upgrade of the Qt desktop binary into this platform.
Instead, deploy the web platform alongside it and use the migration importer
(`docs/BACKUP-RESTORE.md`) to bring sources, favorites, monitors and history
across. The original configuration is never modified, so the desktop app keeps
working until the migration is confirmed.

## Versioning

Images are tagged with the stable release, full semver, major/minor, and `dev`
builds. `latest` tracks stable releases only; untested development images are
never published as `latest`.
