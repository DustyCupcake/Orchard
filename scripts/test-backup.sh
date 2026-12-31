#!/usr/bin/env bash
# scripts/test-backup.sh — prove that scripts/backup.sh and scripts/restore.sh
# work, on a throwaway stack with the real schema. CI runs it on every pull
# request; it never touches a stack you already have running.
#
# It loses data on purpose and gets it back: back up, delete a member, a file
# and its row, restore, and look for all three. It also checks that a damaged
# archive and one with a file missing are caught, and that an archive that can't
# be used leaves the live data alone.
#
# The `app` here is a stand-in that only holds the uploads volume. Whether the
# real app starts on a restored database is not tested.
#
# Needs Docker, and `npm ci` done (the schema comes from scripts/migrate.mjs).
set -euo pipefail
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

TMP="$(mktemp -d)"
export COMPOSE_PROJECT_NAME="orchard-backup-test-$$"
export COMPOSE_FILE="$TMP/compose.yml"
trap 'docker compose down -v >/dev/null 2>&1 || true; rm -rf "$TMP"' EXIT
step() { printf '\n--- %s\n' "$1"; }
fail() { printf 'FAIL: %s\n' "$1" >&2; exit 1; }

cat > "$COMPOSE_FILE" <<'YAML'
services:
  postgres:
    image: postgres:16-alpine
    environment: { POSTGRES_USER: orchard, POSTGRES_PASSWORD: test, POSTGRES_DB: orchard }
    command: ["postgres", "-c", "shared_buffers=32MB"]
    ports: ["127.0.0.1::5432"]
    volumes: ["pgdata:/var/lib/postgresql/data"]
    healthcheck: { test: ["CMD-SHELL", "pg_isready -h 127.0.0.1 -U orchard"], interval: 1s, retries: 60 }
  app:
    image: postgres:16-alpine
    init: true
    entrypoint: ["sleep", "infinity"]
    volumes: ["uploads:/app/uploads"]
volumes: { pgdata: {}, uploads: {} }
YAML

sql() { docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -qAt -U orchard -d orchard -c "$1" </dev/null; }
app() { docker compose exec -T app sh -c "$1" </dev/null; }

step "a stack with a member and an uploaded file"
docker compose up -d --wait >/dev/null 2>&1 || fail "the stack didn't start"
PORT="$(docker compose port postgres 5432 | sed 's/.*://')"
DATABASE_URL="postgres://orchard:test@127.0.0.1:$PORT/orchard" node scripts/migrate.mjs >/dev/null
C="$(sql "insert into community (name) values ('Backup test') returning id")"
M="$(sql "insert into member (community_id, name) values ('$C', 'Alice') returning id")"
F="$(sql "insert into stored_file (community_id, created_by, purpose, content_type, byte_size, variants, sha256) values ('$C', '$M', 'public_site', 'image/webp', 5, '[]', 'x') returning id")"
app "mkdir -p /app/uploads/$C/$F && printf hello > /app/uploads/$C/$F/full.webp && chown -R 1001:1001 /app/uploads"

step "backup, and a rehearsed restore"
./scripts/backup.sh --dir "$TMP/out" >/dev/null
GOOD="$(ls "$TMP"/out/orchard-*.tar)"
./scripts/restore.sh --check "$GOOD" >/dev/null || fail "--check refused a good archive"
[ "$(sql "select count(*) from pg_database where datname like 'orchard_%'")" = "0" ] || fail "--check left a database behind"

step "a damaged archive is refused and changes nothing"
mkdir "$TMP/bad"
tar -C "$TMP/bad" -xf "$GOOD"
printf 'x' >> "$(ls "$TMP"/bad/*/database.dump)"
tar -C "$TMP/bad" -cf "$TMP/bad.tar" "$(ls "$TMP/bad")"
! ./scripts/restore.sh --yes "$TMP/bad.tar" >/dev/null 2>&1 || fail "a damaged archive was restored"
[ "$(sql "select name from member")" = "Alice" ] || fail "a refused restore changed the data"

step "lose the member, the file and its row, then restore"
sql "delete from stored_file; delete from member"
app "rm -rf /app/uploads/$C"
./scripts/restore.sh --yes "$GOOD" >/dev/null 2>&1 || fail "the restore failed"
[ "$(sql "select name from member")" = "Alice" ] || fail "the member didn't come back"
[ "$(sql "select id from stored_file")" = "$F" ] || fail "the file's row didn't come back"
[ "$(app "cat /app/uploads/$C/$F/full.webp")" = "hello" ] || fail "the file didn't come back"
[ "$(app "stat -c %u /app/uploads/$C/$F/full.webp")" = "1001" ] || fail "the app no longer owns its file"
[ "$(sql "select count(*) from pg_database where datname like 'orchard_before_%'")" = "1" ] || fail "the replaced database wasn't kept"
[ "$(ls "$TMP"/out/orchard-*.tar | wc -l | tr -d ' ')" = "2" ] || fail "no safety backup was made"

step "an interrupted restore leaves the live database and a running app"
sleep 1
# Killed as it stops the app, the last moment before anything is replaced.
( ./scripts/restore.sh --yes "$GOOD" > "$TMP/killed.log" 2>&1 & P=$!
  until grep -q "Stopping the app" "$TMP/killed.log"; do kill -0 $P || exit 1; sleep 0.1; done
  kill -TERM $P; ! wait $P ) || fail "the restore wasn't interrupted"
[ "$(sql "select name from member")" = "Alice" ] || fail "the interruption lost the live database"
app true || fail "the app was left stopped"
[ "$(sql "select count(*) from pg_database where datname like 'orchard_restore_%'")" = "0" ] || fail "the interruption left its copy behind"

step "a file missing from disk is reported"
app "rm -rf /app/uploads/$C/$F"
sleep 1 # archives are named by the second
# Captured rather than piped: grep -q hangs up early, which pipefail calls a failure.
CODE=0
OUTPUT="$(./scripts/backup.sh --dir "$TMP/out" --keep 1 2>&1)" || CODE=$?
[ "$CODE" = "3" ] || fail "backup.sh exited $CODE, not 3, with a file missing"
[ -e "$GOOD" ] || fail "--keep deleted the last backup that still had the file"
grep -q "WARNING: 1 stored file" <<<"$OUTPUT" || fail "backup.sh didn't warn about a missing file"
! ./scripts/restore.sh --check "$(ls "$TMP"/out/orchard-*.tar | tail -n 1)" >/dev/null 2>&1 || fail "--check passed an archive with a file missing"

step "--keep removes the oldest"
app "mkdir -p /app/uploads/$C/$F && printf hello > /app/uploads/$C/$F/full.webp"
sleep 1
./scripts/backup.sh --dir "$TMP/out" --keep 2 >/dev/null 2>&1
[ "$(ls "$TMP"/out/orchard-*.tar | wc -l | tr -d ' ')" = "2" ] && [ ! -e "$GOOD" ] || fail "--keep 2 didn't leave the two newest"

printf '\nBackup and restore work.\n'
