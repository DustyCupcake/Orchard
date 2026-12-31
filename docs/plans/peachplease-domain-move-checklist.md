# Moving Peach Please from orchard.thep.it to peachplea.se

**State:** Planned

**Status:** written 2026-12-12. Not started. A checklist for one deployment, not a feature: nothing here needs code.
It does not depend on [`public-site-plan.md`](public-site-plan.md) and can happen before or after it. Once the move is
done, record it in `CHANGELOG.md` and move this file to `archive/`.

Only the address members use for Orchard changes. The identity provider (`id.thep.it`) and the community's
Nextcloud stay where they are.

## What members will notice

Tell them before the switch:

- **Everyone signs in again once.** Sign-in cookies belong to the old address and don't carry over. A magic link or
  SSO sign-in works as usual.
- **Notifications have to be turned back on**, on each device, from the Notifications section of their profile.
  Notifications on the old address may keep arriving for a while, but they stop updating, and tapping one goes
  through a redirect.
- **An installed app has to be reinstalled** from the new address. The old one keeps opening the old address, which
  redirects in a browser view.
- **Old links keep working.** Links in emails, invites, application links and calendar invites redirect to the new
  address.

## Before the switch

- [ ] Choose a date, preferably outside a busy stretch of the season (not during recruitment calls or just before
      the event).
- [ ] Announce the move to members with the list above, about a week ahead, and again the day before.
- [ ] DNS: point `peachplea.se` at the server. The server is IPv6-only, so this is an **AAAA** record. Add an A record
      only if the server has a working IPv4 path.
- [ ] Check DNS has spread: `dig AAAA peachplea.se` returns the server's address.
- [ ] Zitadel (`id.thep.it`), Orchard application: **add** `https://peachplea.se/api/auth/oidc/callback` to the
      redirect URIs. Keep the old `https://orchard.thep.it/api/auth/oidc/callback` until the end of this checklist, so
      sign-in works on both during the switch.
- [ ] Mail: decide whether the sender address moves to `@peachplea.se`. If it does:
  - [ ] Add the domain to the mail provider (Brevo or whichever sends) and verify it.
  - [ ] Publish the provider's SPF and DKIM records for `peachplea.se`, and a DMARC record (start with `p=none`).
  - [ ] Send a test from the provider's dashboard and check it lands in an inbox, not spam, with SPF and DKIM passing.
- [ ] Back up first: a Postgres dump, a copy of `.env`, and the `uploads` volume if the public site has shipped by
      then.

## The switch

All on the server, in the deployment directory.

- [ ] `.env`: set `DOMAIN=peachplea.se` and `APP_URL=https://peachplea.se`.
- [ ] `.env`: if the sender moves, set `SMTP_FROM` to the new address. If `VAPID_SUBJECT` is set to an
      `orchard.thep.it` URL or address, update it too. If it's blank, it follows `SMTP_FROM`.
- [ ] `.env`: **do not change `VAPID_PUBLIC_KEY` or `VAPID_PRIVATE_KEY`**, or `SESSION_SECRET`. New keys would make
      every subscription invalid on top of the move, and there is no reason to rotate them.
- [ ] `Caddyfile`: keep the main `{$DOMAIN}` block, and add a block that redirects the old host for good, keeping the
      path and query:

      ```
      orchard.thep.it {
      	redir https://peachplea.se{uri} permanent
      }
      ```

      The `Caddyfile` is committed, so either make this change in the repo (with the old host as a variable or a
      second env value, so other deployments aren't affected), or keep it as a server-local change and note that in
      the deployment notes. Decide which before editing.
- [ ] Restart the stack so the app and Caddy pick up the changes: `docker compose up -d` (Caddy reloads its file on
      restart: `docker compose restart caddy`).
- [ ] Watch Caddy's logs until it has a certificate for `peachplea.se`: `docker compose logs -f caddy`.

## Check it works

- [ ] `https://peachplea.se` loads, with a valid certificate.
- [ ] `https://orchard.thep.it/dashboard` redirects to `https://peachplea.se/dashboard`. Try one deep link with a query
      string too, e.g. an old `/apply/<slug>` link.
- [ ] Sign in with a magic link: the email's link points at `peachplea.se`, and it signs you in.
- [ ] Sign in through Zitadel: it returns to `peachplea.se` and signs you in.
- [ ] An invite link created after the switch uses the new address.
- [ ] Turn notifications on in your own profile on the new address, and trigger one (any event that notifies you).
- [ ] Install the app on a phone from the new address and check it opens.
- [ ] If the sender moved: a magic-link email arrives from the new address and passes SPF/DKIM (check the message
      headers).
- [ ] Health check: the collapsed "System status" on the landing page reads OK.

## After the switch

- [ ] Tell members it's done, with a reminder to turn notifications back on and reinstall the app.
- [ ] After a week or two, remove the old redirect URI from Zitadel.
- [ ] Old push subscriptions clean themselves up: Orchard deletes a subscription as soon as the push service reports
      it gone (`src/lib/notifications/push-send.ts`). Nothing to do by hand.
- [ ] Keep the `orchard.thep.it` redirect **indefinitely**. Its certificate keeps renewing as long as the DNS record
      stays pointed at the server, so keep that record too.
- [ ] Update anything outside Orchard that links to the old address: the community's chat channels, social profiles,
      email signatures, Nextcloud links, printed material.
- [ ] Record the move in `CHANGELOG.md` and move this file to `archive/`.
