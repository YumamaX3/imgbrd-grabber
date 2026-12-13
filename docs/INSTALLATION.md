# Installation

## Docker (recommended)

```bash
git clone https://github.com/YumamaX3/imgbrd-grabber.git
cd imgbrd-grabber
git checkout feat/docker-native-web-platform
docker compose up -d --build
```

Open <http://localhost:8787>. First run asks you to create the admin account.
Data persists in `./data/{config,downloads,cache}`.

Requirements: Docker Engine 24+ with Compose v2. No desktop environment, X11,
VNC or browser-in-a-container is used or required.

### Prebuilt image

When release images are published:

```bash
docker pull ghcr.io/yumamax3/imgbrd-grabber-web:latest
```

The compose file can then drop the `build:` section. Tags: `latest`, semver,
major/minor, and `dev` builds.

## From source (development)

Requirements: Node.js 22.13+ and npm.

```bash
npm install
npm run dev          # API on :8787, web dev server with /api proxy
```

Build production artifacts:

```bash
npm run build
npm start
```

SQLite is embedded — no database server needed. Optional system tools:
`ffmpeg`/`ffprobe`, `exiftool`, ImageMagick (`magick`); features that need them
report unavailable honestly instead of failing.

## Upstream data migration

On first setup, or later under Settings → Backup & Migration, point the
importer at an existing Imgbrd-Grabber configuration directory (containing
`settings.ini`). The importer previews sources, favorites, blacklists,
monitors and MD5 records, skips what it cannot map, and never modifies the
source files. See `docs/BACKUP-RESTORE.md`.

## Troubleshooting first boot

- **Container exits immediately:** check `docker compose logs grabber`. A bad
  environment value or an unwritable volume is reported with a clear message.
- **Permission denied on volumes:** the image runs as uid/gid 1000;
  `chown -R 1000:1000 ./data` or adjust host ownership.
- **Cannot reach a LAN booru:** private targets are blocked by the SSRF policy
  by design. Add the host to `SSRF_ALLOW_HOSTS` for a trusted internal source.
- **Port 8787 in use:** set `PORT` and the compose port mapping.
