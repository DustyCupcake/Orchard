#!/usr/bin/env bash
# scripts/ensure-push-keys.sh — make sure .env has a web push (VAPID) key pair.
#
# Called by scripts/rebuild.sh (how a production box is redeployed: it pulls
# the image CI built) and by scripts/deploy.sh (first install). Both need it
# because an install that predates push has no keys, and neither script is the
# only way a box gets updated. See docs/plans/push-notifications-plan.md (D10).
#
# Acts only when .env lacks a usable pair, so it is safe to run on every
# deploy and does nothing the rest of the time. A usable pair is never
# replaced: a browser's push subscription is bound to the public key it was
# made with, so a new pair would make every member turn notifications back on,
# device by device. Only a half-set or blank pair, which can't work anyway, is
# replaced.
#
# The keys come from scripts/generate-vapid-keys.mjs run inside the app image,
# so the host needs no Node and the image must already be pulled or built (both
# callers run this after that step). On an image that predates the script, or
# any other failure, it says so and exits 1 without touching .env: push simply
# stays off, which is a normal state, and the caller carries on.
#
# Exit status: 0 = .env has a pair (already, or just added); 1 = it could not
# make one. Nothing else is ever written or printed to stdout.
set -euo pipefail
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

say()  { printf '\033[1;32m==>\033[0m %s\n' "$1" >&2; }
warn() { printf '\033[1;33m!! \033[0m%s\n' "$1" >&2; }

# Nothing to add keys to (a fresh checkout before deploy.sh has made .env).
[ -f .env ] || exit 0

if grep -Eq '^VAPID_PRIVATE_KEY=.+' .env && grep -Eq '^VAPID_PUBLIC_KEY=.+' .env; then
  exit 0
fi

say "Generating push notification keys..."
# stderr dropped: Compose prints pull and network chatter there, and only the
# two KEY=value lines on stdout are wanted.
generated="$(docker compose run --rm -T --no-deps --entrypoint node app scripts/generate-vapid-keys.mjs --env 2>/dev/null || true)"

# Exactly one well-formed line of each kind, or nothing is written. This is what
# keeps stray output (a progress line, an error message) from ever landing in
# .env.
public_line="$(printf '%s\n' "$generated" | grep -E '^VAPID_PUBLIC_KEY=[A-Za-z0-9_-]{80,100}$' || true)"
private_line="$(printf '%s\n' "$generated" | grep -E '^VAPID_PRIVATE_KEY=[A-Za-z0-9_-]{40,50}$' || true)"
if [ -z "$public_line" ] || [ -z "$private_line" ] || [ "$(printf '%s\n' "$public_line" | wc -l)" -ne 1 ] || [ "$(printf '%s\n' "$private_line" | wc -l)" -ne 1 ]; then
  warn "Could not generate push notification keys (is the app image up to date?); push stays off."
  warn "Run 'npm run push:keys' somewhere with Node and add the two lines to .env."
  exit 1
fi

# Rewrite rather than append, so a blank or half-set pair is replaced instead of
# left behind as a duplicate. Written to a private temp file and copied over
# .env (not moved), so .env keeps its owner and permissions.
umask 077
tmp="$(mktemp .env.keys.XXXXXX)"
trap 'rm -f "$tmp"' EXIT
grep -Ev '^VAPID_(PUBLIC|PRIVATE)_KEY=' .env > "$tmp" || true
{
  printf '\n# Push notification keys. Generated once: never regenerate, or every member has to\n'
  printf '# re-enable notifications. Back these up with SESSION_SECRET.\n'
  printf '%s\n%s\n' "$public_line" "$private_line"
} >> "$tmp"
cat "$tmp" > .env

warn "Generated push notification keys in .env: back them up with your other secrets."
