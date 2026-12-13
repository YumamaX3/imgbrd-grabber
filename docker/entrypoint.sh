#!/bin/sh
# Container entrypoint: validate the environment, ensure storage paths exist,
# then exec the bundled API server (inline worker unless WORKER_MODE=separate).
set -eu

: "${GRABBER_DATA_DIR:=/config}"
: "${DOWNLOADS_DIR:=/downloads}"
: "${CACHE_DIR:=/cache}"
: "${TMP_DIR:=/tmp/processing}"
: "${PORT:=8787}"

for dir in "$GRABBER_DATA_DIR" "$DOWNLOADS_DIR" "$CACHE_DIR" "$TMP_DIR"; do
  if [ ! -d "$dir" ]; then
    mkdir -p "$dir" 2>/dev/null || {
      echo "entrypoint: required directory $dir is missing and cannot be created" >&2
      exit 1
    }
  fi
done

if [ -z "${SESSION_SECRET:-}" ]; then
  secret_file="$GRABBER_DATA_DIR/.session-secret"
  if [ ! -f "$secret_file" ]; then
    head -c 32 /dev/urandom | base64 > "$secret_file"
    chmod 600 "$secret_file"
  fi
  SESSION_SECRET="$(cat "$secret_file")"
  export SESSION_SECRET
fi

# Filesystem seams for the bundled CJS artifact (resolved relative to
# /app/apps/api/dist, but explicit env leaves no ambiguity).
export GRABBER_MIGRATIONS_DIR="${GRABBER_MIGRATIONS_DIR:-/app/database/migrations}"
export GRABBER_SOURCES_DIR="${GRABBER_SOURCES_DIR:-/app/sources/bundled}"
export GRABBER_HELPER_DIR="${GRABBER_HELPER_DIR:-/app/packages/source-compat/src}"

exec node apps/api/dist/server.cjs
