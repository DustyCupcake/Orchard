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
# it in, so an archive that won't load leaves the live data alone. Before that it
# makes a new backup next to the archive (--no-safety-backup skips it), which is
# the way back: the app's nightly clean-up deletes uploaded files the restored
# database doesn't know, so the old database on its own is not enough.
#
# On a new server: put your saved .env in place, run scripts/deploy.sh, then this.
set -euo pipefail
umask 077
FROM="$PWD"
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

log() { printf '\n\033[1;32m==>\033[0m %s\n' "$1"; }
die() { printf 'ERROR: %s\n' "$1" >&2; exit 1; }

CHECK=0
YES=0
SAFETY=1
ARCHIVE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --check) CHECK=1 ;;
    --yes) YES=1 ;;
    --no-safety-backup) SAFETY=0 ;;
    -h|--help) sed -n '2,19p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) die "unknown option $1" ;;
    *) [ -z "$ARCHIVE" ] || die "give one archive"; ARCHIVE="$1" ;;
  esac
  shift
done
[ -n "$ARCHIVE" ] || die "which archive? See --help"
case "$ARCHIVE" in /*) ;; *) ARCHIVE="$FROM/$ARCHIVE" ;; esac
[ -f "$ARCHIVE" ] || die "$ARCHIVE doesn't exist"

pg() { docker compose exec -T postgres sh -c "$1" </dev/null; }
# Against the `postgres` maintenance database: a database can't be renamed or
# dropped by a session that is connected to it.
admin() { pg "psql -v ON_ERROR_STOP=1 -qAt -U \"\$POSTGRES_USER\" -d postgres -c '$1'"; }
sha_check() { if command -v sha256sum >/dev/null 2>&1; then sha256sum -c --quiet "$1"; else shasum -a 256 -c "$1" >/dev/null; fi; }

pg 'pg_isready -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"' || die "the postgres service isn't running (docker compose ps)"

# Beside the archive, not in /tmp, which on a small server can be in memory.
WORK="$(mktemp -d "$(dirname "$ARCHIVE")/.restore.XXXXXX")"
STAMP="$(date -u +%Y%m%d%H%M%S)"
COPY="orchard_restore_$STAMP"
APP=""
STOPPED=0
cleanup() {
  local status=$?
  # Every step has to be tried, even if the terminal has gone away and an echo
  # fails, or a second Ctrl-C arrives: the last one brings the app back.
  set +e
  trap '' HUP INT TERM
  rm -rf "$WORK"
  # After a successful swap this name is gone and there is nothing to drop.
  admin "drop database if exists \"$COPY\" with (force)" >/dev/null 2>&1
  if [ "$STOPPED" = "1" ]; then
    docker compose start app >/dev/null 2>&1
    echo "The restore didn't finish. The app was started again." >&2
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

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
# Counted moments after the dump, so somebody who joined in between is normal.
[ "$GOT" = "$WANT" ] || echo "WARNING: those differ. One or two is normal; more means the archive isn't what it says." >&2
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

if [ "$SAFETY" = "1" ]; then
  log "Backing up what is here now, in case this turns out to be the wrong archive..."
  # 3 is "written, but some files were already missing", which is no reason to
  # refuse: missing files may be why this restore is happening.
  CODE=0
  ./scripts/backup.sh --dir "$(dirname "$ARCHIVE")" || CODE=$?
  [ "$CODE" = "0" ] || [ "$CODE" = "3" ] || die "couldn't back up the current data, so nothing was restored. If it is beyond saving, add --no-safety-backup."
fi

log "Restoring uploaded files..."
docker cp -q -a - "$APP:/app/uploads" < "$SRC/uploads.tar"

log "Swapping the databases (the current one will be kept as $OLD)..."
admin "select pg_terminate_backend(pid) from pg_stat_activity where datname = \$\$$LIVE\$\$" >/dev/null
# One command, so one transaction: there is no moment without a live database,
# however this is interrupted.
admin "alter database \"$LIVE\" rename to \"$OLD\"; alter database \"$COPY\" rename to \"$LIVE\""

log "Starting the app (it runs any newer migrations first)..."
docker compose start app
STOPPED=0

log "Restored."
if [ "$SAFETY" = "1" ]; then
  echo "To go back, restore the backup made just now. Its files matter: tonight's clean-up deletes any the restored data doesn't know."
fi
echo "The previous database is also kept as $OLD. Once you've checked the app, drop it with:"
echo "  docker compose exec postgres sh -c 'dropdb -U \"\$POSTGRES_USER\" $OLD'"
