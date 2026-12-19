#!/bin/sh
set -e

node scripts/migrate.mjs

# The file store needs to write to the uploads volume. A volume created before
# the image prepared the folder is owned by root, and uploads then fail with
# "File storage isn't set up". Say so at start-up rather than at the first
# upload. Not fatal: everything else works without it.
UPLOADS="${UPLOADS_DIR:-/app/uploads}"
if [ -d "$UPLOADS" ] && [ ! -w "$UPLOADS" ]; then
  echo "WARNING: $UPLOADS is not writable, so file uploads will fail."
  echo "  Fix it once with: docker compose run --rm --user root --entrypoint chown app -R 1001:1001 $UPLOADS"
fi
exec node server.js
