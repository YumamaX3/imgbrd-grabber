# Docker Deployment

## Quick start

```bash
cp .env.example .env      # optional: defaults are safe
docker compose up -d --build
```

Open <http://localhost:8787>. On first launch the app asks you to create the admin
account (unless `AUTH_REQUIRED=false`).

## Image

- Multi-stage build (`Dockerfile`): dependencies → build → minimal runtime.
- Runtime: `node:22-bookworm-slim` + `tini` (signal handling) + optional `ffmpeg`.
- Runs as the unprivileged `node` user (uid 1000); never as root.
- Architecture: `linux/amd64` only — this fork is Docker-web only (no multi-arch build, no native desktop packaging).
- Health check hits `/readyz` (a real database round-trip), not just a TCP port.

## Volumes

| Container path | Purpose | Back up? |
|---|---|---|
| `/config` | database, settings, credentials (encrypted), session secret | **yes** |
| `/downloads` | downloaded media | **yes** |
| `/cache` | thumbnails, temporary cache | no (regenerated) |
| `/tmp/processing` | temp files during conversion | no (tmpfs recommended) |

`compose.yaml` maps `./data/{config,downloads,cache}` on the host.

## Permissions (PUID/PGID)

The image runs as uid/gid 1000. If your host directories are owned by another
user, either `chown -R 1000:1000 data/` or build with matching IDs (the
compose `user:` key can override).

## Environment

See `.env.example`. The important ones:

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | HTTP port |
| `TZ` | `UTC` | timezone for display and schedules |
| `AUTH_REQUIRED` | `true` | require login |
| `GRABBER_DATA_DIR` | `/config` | state root |
| `DOWNLOADS_DIR` | `/downloads` | library root |
| `DATABASE_URL` | SQLite file | `file:...` or `postgres://...` |
| `SESSION_SECRET` | generated | key for sessions and credential encryption |
| `WORKER_CONCURRENCY` | `3` | parallel downloads |
| `WORKER_MODE` | `inline` | `separate` to split the worker |

## Upgrades

```bash
docker compose pull          # or: git pull && docker compose up -d --build
docker compose up -d
```

Database migrations run automatically at boot and are transactional per file.
A failed migration stops the container loudly instead of serving a broken app.
Before upgrading across major versions, take a backup.

## Backups

```bash
docker compose stop grabber
tar czf grabber-backup-$(date +%F).tgz data/config data/downloads
docker compose start grabber
```

Or use the in-app Backup & Restore page (`/api/v1/backup`) which creates
consistent SQLite snapshots while running.

## Resource limits

Defaults are 2 CPUs / 1 GB in `compose.yaml`. Adjust for your host; the app is
memory-bounded (streaming downloads, paginated queries).
