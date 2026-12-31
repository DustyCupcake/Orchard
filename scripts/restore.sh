#!/usr/bin/env bash
# scripts/restore.sh — restore an archive made by scripts/backup.sh, or check
# that one would restore.
#
# Usage: ./scripts/restore.sh --check ARCHIVE   rehearse; changes nothing live
#        ./scripts/restore.sh ARCHIVE           replace this server's data
#        ./scripts/restore.sh --yes ARCHIVE     the same, without the question
#
# --check restores the database under another name, compares it with the
# manifest, reads the files' archive, and removes the copy again. Run it now and
# then: a backup nobody has restored is only a hope.
#
# A real restore loads the archive under another name first and only then swaps
# it in, so an archive that won't load leaves the live data alone. The database
# it replaces is kept, renamed, and the last lines say how to drop it. Uploaded
# files are added, never deleted: any the restored database doesn't know are
# removed by the app's own nightly clean-up.
#
# On a new server: put your saved .env in place, run scripts/deploy.sh, then this.
set -euo pipefail
umask 077
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

log() { printf '\n\033[1;32m==>\033[0m %s\n' "$1"; }
die() { printf 'ERROR: %s\n' "$1" >&2; exit 1; }

CHECK=0
YES=0
ARCHIVE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --check) CHECK=1 ;;
    --yes) YES=1 ;;
    -h|--help) sed -n '2,21p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) die "unknown option $1" ;;
    *) [ -z "$ARCHIVE" ] || die "give one archive"; ARCHIVE="$1" ;;
  esac
  shift
done
[ -n "$ARCHIVE" ] || die "which archive? See --help"
[ -f "$ARCHIVE" ] || die "$ARCHIVE doesn't exist"

pg() { docker compose exec -T postgres sh -c "$1" </dev/null; }
# Against the `postgres` maintenance database: a database can't be renamed or
# dropped by a session that is connected to it.
admin() { pg "psql -v ON_ERROR_STOP=1 -qAt -U \"\$POSTGRES_USER\" -d postgres -c '$1'"; }
sha_check() { if command -v sha256sum >/dev/null 2>&1; then sha256sum -c --quiet "$1"; else shasum -a 256 -c "$1" >/dev/null; fi; }

pg 'pg_isready -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"' || die "the postgres service isn't running (docker compose ps)"

WORK="$(mktemp -d)"
STAMP="$(date -u +%Y%m%d%H%M%S)"
COPY="orchard_restore_$STAMP"
APP=""
STOPPED=0
cleanup() {
  local status=$?
  rm -rf "$WORK"
  # After a successful swap this name is gone and there is nothing to drop.
  admin "drop database if exists \"$COPY\" with (force)" >/dev/null 2>&1 || true
  if [ "$STOPPED" = "1" ]; then
    echo "Starting the app again..." >&2
    docker compose start app >/dev/null 2>&1 || true
  fi
  exit "$status"
}
trap cleanup EXIT

log "Reading $ARCHIVE..."
tar -C "$WORK" -xf "$ARCHIVE"
SRC="$(find "$WORK" -mindepth 1 -maxdepth 1 -type d -name 'orchard-*' | head -n 1)"
[ -n "$SRC" ] && [ -f "$SRC/SHA256SUMS" ] || die "that isn't an archive made by scripts/backup.sh"
(cd "$SRC" && sha_check SHA256SUMS) || die "the archive is damaged: a checksum doesn't match"
cat "$SRC/manifest.txt"

log "Loading the database under another name ($COPY)..."
admin "create database \"$COPY\""
docker compose exec -T postgres sh -c "pg_restore --exit-on-error --no-owner -U \"\$POSTGRES_USER\" -d \"$COPY\"" < "$SRC/database.dump"

count() { pg "psql -v ON_ERROR_STOP=1 -At -U \"\$POSTGRES_USER\" -d \"$COPY\" -c \"$1\""; }
WANT="$(sed -n 's/^members: *//p' "$SRC/manifest.txt")"
GOT="$(count 'select count(*) from member')"
echo "Members: $GOT restored, $WANT in the manifest."
[ "$GOT" -gt 0 ] || [ "$WANT" = "0" ] || die "the restored database has no members"
count "select community_id || '/' || id from stored_file" | LC_ALL=C sort > "$WORK/rows"
tar -tf "$SRC/uploads.tar" | sed -n 's#^\(\./\)\{0,1\}\([0-9a-f-]\{36\}/[0-9a-f-]\{36\}\)/..*#\2#p' | LC_ALL=C sort -u > "$WORK/files"
MISSING="$(LC_ALL=C comm -23 "$WORK/rows" "$WORK/files" | grep -c . || true)"
echo "Stored files: $(wc -l < "$WORK/rows" | tr -d ' ') rows, $MISSING without a file in the archive."

if [ "$CHECK" = "1" ]; then
  [ "$MISSING" = "0" ] || die "the database restores, but $MISSING file(s) are missing from the archive"
  log "This archive restores. Nothing live was changed."
  exit 0
fi

APP="$(docker compose ps -aq app | head -n 1)"
[ -n "$APP" ] || die "there is no app container. Run scripts/deploy.sh first, then restore."
LIVE="$(pg 'printf %s "$POSTGRES_DB"')"
OLD="${LIVE}_before_$STAMP"

if [ "$YES" != "1" ]; then
  printf '\nThis replaces the data in "%s" on this server with the backup above.\nType the database name (%s) to go on: ' "$LIVE" "$LIVE"
  read -r answer || answer=""
  [ "$answer" = "$LIVE" ] || die "not restored"
fi

# stop/start, not down/up: the container keeps the image it was running, where
# `up` could pick another (see the note in backup.sh).
log "Stopping the app..."
STOPPED=1
docker compose stop app

log "Restoring uploaded files..."
docker cp -q -a - "$APP:/app/uploads" < "$SRC/uploads.tar"

log "Swapping the databases..."
admin "select pg_terminate_backend(pid) from pg_stat_activity where datname = \$\$$LIVE\$\$" >/dev/null
admin "alter database \"$LIVE\" rename to \"$OLD\""
if ! admin "alter database \"$COPY\" rename to \"$LIVE\""; then
  admin "alter database \"$OLD\" rename to \"$LIVE\""
  die "the swap failed; the previous database is back in place"
fi

log "Starting the app (it runs any newer migrations first)..."
docker compose start app
STOPPED=0

log "Restored."
echo "The previous database is kept as $OLD. Once you've checked the app, drop it with:"
echo "  docker compose exec postgres sh -c 'dropdb -U \"\$POSTGRES_USER\" $OLD'"
