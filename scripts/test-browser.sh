#!/usr/bin/env bash
# scripts/test-browser.sh — the browser tests (e2e/), against a production build
# of this checkout and a new database of its own.
#
# Usage: ./scripts/test-browser.sh [playwright arguments]
#   E2E_SKIP_BUILD=1 ./scripts/test-browser.sh   # reuse .next from the last run
#
# Needs Docker, Google Chrome, and `npm ci` done. Picks free ports, so it can
# run beside the test suite and a running Orchard. No email is sent: with no
# provider set, the app logs its login links, and the tests read them there.
set -euo pipefail
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

TMP="$(mktemp -d)"
DB="orchard-browser-test-$$"
APP_PID=""
cleanup() {
  [ -z "$APP_PID" ] || kill "$APP_PID" 2>/dev/null || true
  docker rm -fv "$DB" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

if [ "${E2E_SKIP_BUILD:-}" != "1" ]; then
  echo "--- building"
  NEXT_TELEMETRY_DISABLED=1 npx next build > "$TMP/build.log" 2>&1 || { tail -40 "$TMP/build.log"; exit 1; }
fi
[ -f .next/standalone/server.js ] || { echo "There is no build to reuse; run without E2E_SKIP_BUILD." >&2; exit 1; }

echo "--- database"
docker run -d --name "$DB" -p 127.0.0.1::5432 -e POSTGRES_USER=orchard -e POSTGRES_PASSWORD=test \
  -e POSTGRES_DB=orchard postgres:16-alpine -c shared_buffers=32MB -c fsync=off >/dev/null
for _ in $(seq 1 60); do
  # Over TCP: the image's set-up phase answers on its socket only, then restarts.
  docker exec "$DB" pg_isready -q -h 127.0.0.1 -U orchard && break
  sleep 0.5
done
DB_PORT="$(docker port "$DB" 5432/tcp | head -n 1 | sed 's/.*://')"
APP_PORT="$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')"

# Set here rather than inherited, so a developer's own mail keys or database
# can't be picked up from their shell.
export DATABASE_URL="postgres://orchard:test@127.0.0.1:$DB_PORT/orchard"
export SESSION_SECRET="browser-tests-only-0123456789abcdef"
export APP_URL="http://localhost:$APP_PORT"
unset BREVO_API_KEY SMTP_HOST ERROR_EMAIL VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY
node scripts/migrate.mjs >/dev/null
npx tsx e2e/seed.ts

# As the Dockerfile lays it out, in a folder of its own: the build may have
# copied a local .env beside the server, and Next would read it.
cp -R .next/standalone "$TMP/app"
rm -f "$TMP"/app/.env*
mkdir -p "$TMP/app/.next"
cp -R .next/static "$TMP/app/.next/static"
cp -R public "$TMP/app/public"

echo "--- app on $APP_URL"
export E2E_APP_LOG="$TMP/app.log" E2E_BASE_URL="$APP_URL"
(cd "$TMP/app" && exec env NODE_ENV=production PORT="$APP_PORT" HOSTNAME=127.0.0.1 UPLOADS_DIR="$TMP/uploads" node server.js) > "$E2E_APP_LOG" 2>&1 &
APP_PID=$!
for _ in $(seq 1 60); do
  curl -fsS "$APP_URL/api/health" >/dev/null 2>&1 && break
  kill -0 "$APP_PID" 2>/dev/null || { cat "$E2E_APP_LOG"; exit 1; }
  sleep 0.5
done

STATUS=0
npx playwright test "$@" || STATUS=$?
if [ "$STATUS" != "0" ]; then
  echo "--- the app's errors"
  grep -iE 'error|⨯' "$E2E_APP_LOG" | tail -20 || true
fi
exit "$STATUS"
