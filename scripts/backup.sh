#!/usr/bin/env bash
# scripts/backup.sh — back up everything a community has stored: the database
# and the uploaded files, in one archive with a manifest.
#
# Usage: ./scripts/backup.sh [--dir DIR] [--keep N]
#
#   --dir DIR   where to put the archive (default: ./backups, gitignored)
#   --keep N    afterwards, delete all but the N newest archives in DIR
#
# Exits 3 when the archive was written but some stored files are missing from
# disk. Nothing is deleted then, whatever --keep says: the older archives may be
# the only copies of those files.
#
# Safe while the app is running. The database is dumped first and the files
# copied second: a file is written before its row and never changed in place
# (src/lib/storage), so every file the dump mentions is there to be copied.
#
# .env is NOT included, because it holds secrets and this archive is meant to
# be copied to another machine. The manifest says so. Keep .env somewhere safe
# yourself: without its VAPID keys every member has to re-enable notifications.
#
# Anything new that Orchard stores outside Postgres has to be added here, to
# scripts/restore.sh and to the manifest (docs/spec.md, "Backups: full state").
set -euo pipefail
umask 077 # the archive holds everything members have told the community
FROM="$PWD"
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

log() { printf '\n\033[1;32m==>\033[0m %s\n' "$1"; }
die() { printf 'ERROR: %s\n' "$1" >&2; exit 1; }

DIR="backups"
KEEP=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dir)  [ $# -ge 2 ] || die "--dir needs a folder"; DIR="$2"; shift
            case "$DIR" in /*) ;; *) DIR="$FROM/$DIR" ;; esac ;;
    --keep) [ $# -ge 2 ] || die "--keep needs a number"; KEEP="$2"; shift ;;
    -h|--help) sed -n '2,23p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $1" ;;
  esac
  shift
done
case "$KEEP" in *[!0-9]*) die "--keep needs a number of 1 or more" ;; esac
[ -z "$KEEP" ] || [ "$KEEP" -ge 1 ] || die "--keep needs a number of 1 or more"

# stdin is closed off so this can run from cron or inside a pipeline.
pg() { docker compose exec -T postgres sh -c "$1" </dev/null; }
sha() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }

pg 'pg_isready -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"' || die "the postgres service isn't running (docker compose ps)"

# Files are read with `docker cp` out of the app's container, running or not.
# Starting a container to read them would need the image, and an image can be
# gone, or replaced by a newer one, while the container made from it runs on.
APP="$(docker compose ps -aq app | head -n 1)"
[ -n "$APP" ] || die "there is no app container, so the uploads can't be read. Start the stack first (docker compose up -d)."

mkdir -p "$DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
NAME="orchard-$STAMP"
[ ! -e "$DIR/$NAME.tar" ] || die "$DIR/$NAME.tar already exists"
WORK="$(mktemp -d "$DIR/.partial.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
OUT="$WORK/$NAME"
mkdir "$OUT"

log "Dumping the database..."
pg 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$OUT/database.dump"
[ -s "$OUT/database.dump" ] || die "the database dump is empty"

log "Copying uploaded files..."
docker cp -q "$APP:/app/uploads/." - > "$OUT/uploads.tar"

# What the archive holds, and whether the files match the rows. Ids come from
# the live database moments after the dump, so an upload made in between can
# show up as missing; a file that is missing twice running is really missing.
ids() { pg "psql -At -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -c \"$1\""; }
ids "select community_id || '/' || id from stored_file" | LC_ALL=C sort > "$WORK/rows"
tar -tf "$OUT/uploads.tar" | sed -n 's#^\(\./\)\{0,1\}\([0-9a-f-]\{36\}/[0-9a-f-]\{36\}\)/..*#\2#p' | LC_ALL=C sort -u > "$WORK/files"
MISSING="$(LC_ALL=C comm -23 "$WORK/rows" "$WORK/files")"
ROWS="$(wc -l < "$WORK/rows" | tr -d ' ')"
MISSING_COUNT="$(printf '%s' "$MISSING" | grep -c . || true)"

{
  echo "Orchard backup"
  echo "taken:           $STAMP"
  echo "app image:       $(docker inspect --format '{{.Config.Image}}' "$APP")"
  echo "last migration:  $(ids 'select max(created_at) from drizzle.__drizzle_migrations')"
  echo "members:         $(ids 'select count(*) from member')"
  echo "stored files:    $ROWS"
  echo "missing files:   $MISSING_COUNT"
  [ -z "$MISSING" ] || printf '%s\n' "$MISSING" | sed 's/^/  /'
  echo
  echo "Included:     database.dump (all of Postgres), uploads.tar (the uploads volume)"
  echo "Not included: .env (secrets and push keys), Caddy's certificates (reissued on their own)"
} > "$OUT/manifest.txt"
(cd "$OUT" && sha database.dump uploads.tar manifest.txt > SHA256SUMS)

# Written under a temporary name and moved into place, so an archive with its
# final name is always a complete one.
tar -C "$WORK" -cf "$WORK/$NAME.tar" "$NAME"
mv "$WORK/$NAME.tar" "$DIR/$NAME.tar"

if [ -n "$KEEP" ] && [ "$MISSING_COUNT" -eq 0 ]; then
  # The timestamp sorts, so the glob is already oldest first.
  set -- "$DIR"/orchard-????????T??????Z.tar
  while [ $# -gt "$KEEP" ]; do
    log "Removing old backup $1"
    rm -f -- "$1"
    shift
  done
fi

log "Backup written to $DIR/$NAME.tar ($(du -h "$DIR/$NAME.tar" | cut -f1 | tr -d ' '))"
if [ "$MISSING_COUNT" -gt 0 ]; then
  echo "WARNING: $MISSING_COUNT stored file(s) have a row but nothing on disk; manifest.txt lists them. No older backups were deleted." >&2
fi
echo "Copy it off this server, and keep a copy of .env too: it isn't in the archive."
[ "$MISSING_COUNT" -eq 0 ] || exit 3
