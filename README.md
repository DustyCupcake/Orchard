# 🌳 Orchard

A general-purpose engine for task-based, distributed-effort coordination — built first for [Peach Please](https://peachple.se), a theme camp, but not specific to burns or camps. Any group that gets things done through shared, voluntary effort runs into the same problems: willing people don't know what needs doing, coordination overhead outgrows the work itself, and institutional knowledge lives in one or two heads until they step back and it disappears with them. Orchard is an attempt to actually fix that, not paper over it with another shared spreadsheet.

The core idea: **work, not roles.** The atomic unit is the task, not the position. A task is claimed, not assigned; a role is just a description of what someone currently happens to be holding, not a fixed job. Everything else in this project — browsing and claiming, running a season, asking the community something, handling conflict — follows from that one starting point.

> **Status: pre-1.0.** One small community is using it so far. It is tested against a real database (about 1,850 tests) and built in the open, but it has not been run by many groups, so expect rough edges and the occasional breaking change between minor versions — [`CHANGELOG.md`](CHANGELOG.md) says what changed, and [`CONTRIBUTING.md`](CONTRIBUTING.md#releases-and-upgrading) covers upgrading safely. Found a security problem? See [`SECURITY.md`](SECURITY.md).

## Features

**Task coordination** — a claim-based board with a view switcher (kanban by status; a phases-enabled community also gets a by-phase view — cards, not columns, since a phase spine can be any length, each showing a status breakdown and its tasks sorted by deadline with a show-more disclosure past the first few) (claim/release/park/resume/finish, multi-slot capacity, dependency gating — set through a real add/remove UI on the task detail view and the proposal-activation screen, with circular dependencies rejected server-side), a task deadline as a flagged milestone (one per task, auto-transferred to whichever is flagged next, falling back to the task's own Phase end date when none is set) driving that sort, requirement-gated claiming (tier/language/completed-task/custom eligibility, plus non-gating group-coverage and soft-priority requirements with a live "covered" status line and an opt-in "sort by what fits me" board dimension — attached and edited the same way, not just enforced), subtasks, shadow slots for succession, open/request-to-join tasks, requirement waiving with a standing reason, anonymous signals and coordinator pings, a community-wide Escalation view, bulk tag-based task selection, coordinator/peer task nomination — a real one-click claim on someone's behalf, confirmable from the platform or a genuine no-login email action, auto-releasing back to Unclaimed if it goes unanswered — response tracking: an expired nomination, an ignored Waiting nudge, or an unread required call summary each log a live-computed per-member engagement pattern (noted/soft flag/pattern), visible to branch coordination and on the Accompaniment task's own detail view, resolved automatically by any real response — and outbound messages: a branch coordination holder, a task's current co-holders, or whoever can start a cycle can each send a real, logged email to their own live-resolved audience (a branch's roster, a task's holders, or everyone arriving in a declared window), plus community-wide announcements gated the same "the task is the authority" way as everywhere else, all respecting a member's own email opt-out.

**Cycles & seasons** — create a Cycle blank or cloned from the previous one (phases and tasks included), a real resolvable date model for Cycle/Phase boundaries (absolute or relative — a day offset or a percent-through, recomputed as anchors move), named Cycle types (Season, Reunion, Workday) that Tiers can count occurrences of, and Participation declarations (coming/maybe/not-coming, arrival/departure) against a Cycle's capacity and returning-priority window. A real open/closed Cycle lifecycle backs a global view-scope switcher for which cycle(s) your whole view is scoped to, with a clear banner (and a scope-free "copy link") whenever a task you're looking at belongs to a different cycle than your current scope. The board reads that same switcher scope too — cycle-less tasks always show (and are separately hideable) — and Task-Pack export requires narrowing to one specific cycle first.

**Task Packs** — save a cycle's task set (or a hand-picked subset) as a named, downloadable pack — phases, tasks, requirements, milestones, wiki seeds, and resources included — and import one into a new cycle in a different Community through a real branch-reconciliation review screen (an exact match, a flagged "similar match" suggestion for a close-but-not-quite name, remap, create new, or decline down to a per-task reassignment) plus a date preview, before anything commits. A Cycle type can suggest a default pack to quick-start from.

**Community input & governance** — Assemblies for community-wide decisions (propose → agenda → notice → voting → closed, always time-computed), Input rounds for small task-specific questions bundled on a standing cadence, Profile questions (once-ever, per-cycle, or phase-scoped) feeding a Coordination view that reads as a dashboard of the tasks a coordinator actually covers — status counts, needs-an-owner, flagged, unanswered check-ins, suggestions waiting on their judgment, and capacity-aware availability — and Admins/branch-coordination access gates that are themselves just claimable tasks, not hardcoded roles — a task's endorsement threshold can be set to zero for a role that should confirm the moment someone steps up, no endorsement required.

**Documentation** — freestanding wiki pages (revision history, optional branch filing, FAQ-style unanswered/duplicate handling) alongside every task's own wiki notes, comments, and resource links.

**Conflict management** — a reporting/recusal flow where the conflict team is just whoever holds a designated task; database-enforced invisibility for excluded members, with visibility narrowing or widening as a report is acknowledged or escalated.

**Privacy & sensitive data** — purpose-bound (not role-bound) access to a small fixed set of sensitive member fields, off by default and configured per task or tier, with each field optionally gated behind an active, member-granted consent record that stops the field showing the moment it's withdrawn.

**Member contact & privacy** — per-method contact visibility (everyone/task-or-group-mates/emergency-only), logged Emergency access that any member can activate on another's emergency-only info, and a community-defined consent-purpose registry members grant or withdraw against. A privacy notice at `/privacy`, drafted from how the install is set up, which admins complete and publish. Members download a copy of their own data, and see what is noted about requests they left unanswered.

**Contribution tracking** — a member's own completed/active/future picture across tasks and shifts, categorized by Phase, with an opt-in community-visible share and cycle-wide averages.

**Dashboard** — a personalized feed (pending join requests, upcoming check-ins, flagged tasks, pending invites, and needs-action items for whoever owns Budget/Event scheduling/Shifts/Conflict management), always cross-cycle regardless of the nav switcher's scope, plus a community snapshot (tier composition, branch spread, and per-branch health genuinely scoped to the active view-scope cycle) with a general/this-cycle toggle on the active-member count — the union across every currently-open cycle, or just the one the switcher is narrowed to — and, for a member who hasn't finished or skipped it, an onboarding panel.

**Member onboarding** — a first-session nudge, never a gate: a handful of static orientation cards, any onboarding-tagged Profile questions still unanswered, a short set of trait-axis questions (e.g. wants direction vs. independence, desk work vs. physical), and 2-3 open tasks surfaced with a link out to the full board — ranked by proximity across whatever trait axes both the member and a task have set, plus tag overlap and satisfied requirements, never shown as a score and never assigning anyone automatically. The same heuristic surfaces a "you might also like" strip once a task is marked done. Tags stay a guided (autocomplete-suggested) but free-form vocabulary for search/filtering; languages get their own repeatable field with a proficiency level, checked by a task's language Requirement. The rest of the trait axes, and a member's spoken languages, are editable any time at `/profile`; the axis vocabulary itself is configured at `/settings` — everyone can read it, only Admins can change it.

**Community settings** — ten tabs covering everything from branch and tier structure to recruitment doors, response-tracking thresholds, and single sign-on. **Every member can read all of it; only whoever currently holds the Admins task can change it**, because a foundational settings change is meant to be decided collectively — an Assembly about it reaching quorum against the whole roster before Admins act — and a community cannot deliberate about a setting it isn't allowed to read. There are no Admin-only tabs: inviting existing members — which sends mail and handles other people's names and email addresses, and so stays Admins-only — lives on the member directory (`/members/invite`) rather than in settings. An admin pastes or uploads a list and writes the message (with placeholders such as `{name}` and simple formatting, checked and previewed as it is typed, in the content format the community’s emails and public site will share); each person gets an email with a link of their own, and their account is made, as an existing member rather than a new arrival, only when they use it. Changes are recorded in a member-readable history, one entry per field that actually changed. The Look tab also holds the community's colours, sidebar logo and an uploaded app icon: one square PNG yields the browser-tab, phone home-screen and install icons, with the Orchard mark used until one is uploaded or after it's removed.

**Forms & feedback** — a shared form primitive (free text/single/multi-choice) reused across post-cycle feedback, recruitment applications, and more, authored through a real settings-screen builder (add/remove/reorder fields, live preview, inline validation) rather than hand-typed config — the same builder edits a Form's fields or a Profile question's shape after creation too, never just at first authoring. A field can also be tagged as mapping to a once-ever Profile question, so an answer given on, say, a recruitment application seeds that new member's real profile directly at conversion — reviewed as one compact, editable summary at onboarding rather than asked a second time.

**Budget** — fixed costs plus itemized member proposals, each line item a plain amount, a fixed quantity multiplier, or one that scales live off however many members have declared Participation "coming," and each optionally tagged to its own Branch for a live per-branch cost breakdown; proposals that are always open, which other members back — the community sets how much money each person behind a proposal stands behind, and the budget's owner approves up to what is backed, or declines with a reason; an event's plan (its fixed costs plus what has been approved) with the share per person that implies; and a private per-member pledge whose total everyone sees. Every event has a budget of its own, made with it, and the community has one more for spending outside any event. Each keeps a ledger of what actually happened — expenses a member paid for out of pocket (with a receipt note, confirmed and marked paid back by the owner), income, and the community's opening balance — where entries are never edited, only reversed; everyone sees the totals, and only the owner and the member concerned see an entry. The owner sets what each person is asked to contribute to an event (an average, not a bill, with a suggested figure worked out from the plan), members record what they have paid in, and each member has a page of everything they've contributed across events and the community's budget; an event asks the community's budget for any shortfall through a proposal that the people coming to the event help back, and settling an event when it closes returns a surplus to the community's budget or turns an overspend into a proposal the community decides.

**Event scheduling** — an internal programme where any member proposes slots, conflicts are recomputed automatically on review, and a designated owner mediates and publishes — genuinely independent per concurrently-open cycle, same as Budget, right down to its own owner grant.

**Shifts / rota** — recurring, never-"done" work distinct from one-shot tasks: batch-generated occurrences, first-come sign-up, self-reported completion or coordinator-marked no-shows, tasks that organise shifts (whoever holds the task runs them), and editing of a series or a single shift (times and its own people count), with deletes allowed until an event's sign-ups open.

**Recruitment** — one admission funnel with community-defined **lanes** (invitations from members who know someone personally or vouch for them, other invitations, an open application — each with only the steps it needs: an application, an interview, a community check, a support shortcut), a person's own private page from the first moment, a single admission function that is the only way a member is made, doors and capacity checked everywhere with a waitlist for a full event, interviews arranged by the holders' own standing availability, reports that decide through one small form, **one community check** where any member can raise a concern that goes shielded to a mediation body (which can clear, uphold, overrule or ask for more), pairing for people joining together with an optional shared interview, optional creation of the new member's sign-in account at the community's own identity provider, and a live pipeline view of every candidate in flight — alongside a separate door for an already-known roster: an admin can bulk-add a pasted or CSV-uploaded name/email list directly, after a review screen showing exactly who's new versus already a member, skipping the funnel entirely for people already vouched for.

**Spatial planning** — an SVG-based collaborative site editor (plots, zones, and to-scale placements — tents, vehicles, structures), vertex-level editing with live area/length labels, optional GPS geo-anchoring, GeoJSON/image export, and a propose→approve flow for shared or task-linked placements — its own owner grant and full layout are independent per concurrently-open cycle, same as Budget and Event scheduling.

**Calendar & scheduling** — click-and-drag blind-availability scheduling polls, task milestones, freestanding personal/shared calendar events with fan-out invites, and a unified Calendar view (a month grid plus an upcoming list) reading every dated thing in the app as its own layer — Phase/Cycle boundaries, milestones, events, Input round cutoffs, Assembly windows, resolved polls, the published programme, your own upcoming shifts, the current Budget cycle's deadline, and an opt-in birthday — plus a real date preview (calendar or list) before cloning a Cycle commits to anything.

**Authentication** — provider-pluggable, not one fixed method: magic-link (no password, no external dependency) is always available, and a community can additionally configure OIDC single sign-on (confirmed against Zitadel) alongside it — role-gated provisioning (no configured project role, no account, even for an otherwise-valid login) and an identity keyed on the provider's durable subject claim rather than email, so a login always resolves to the same member even after their email changes upstream.

**Navigation & UI** — a collapsible icon-rail sidebar on desktop and a hamburger drawer on mobile, grouped by function, with modules automatically hidden when disabled and auto-pinned for whoever currently holds their gating task.

**On-site mode** — a Community-wide toggle that locks structural/configuration changes (settings, branches, tiers, cycle types, starting a new Cycle, Requirement changes) and further edits to the published Event schedule or the Spatial-planning layout, while everyday task/wiki/shift work stays fully live throughout — a visible banner explains why, and turning it back off restores normal editing immediately.

**Support & View-as** — a claimable Support task (same pattern as Admins/branch coordination) unlocks a strict read-only "view exactly as this member would see it" mode for troubleshooting, with every write disabled and every activation logged — including the one hard exception spec calls for: viewing as a recused conflict-team member never bypasses their own exclusion.

Built incrementally, one phase at a time — see [`CHANGELOG.md`](CHANGELOG.md) for the full build history and [`docs/roadmap.md`](docs/roadmap.md) for what's deliberately not built yet.

## Documentation

- **[`docs/overview.md`](docs/overview.md)** — plain-language introduction: what Orchard is, how it feels to use, no technical detail. Start here if you're deciding whether this is useful to you or your community.
- **[`docs/running-orchard-responsibly.md`](docs/running-orchard-responsibly.md)** — what the law asks of a community that runs Orchard, and what to do when data leaks or somebody asks about theirs. Read it before real people's data goes in.
- **[`docs/spec.md`](docs/spec.md)** — the full technical specification: data model, mechanisms, module design, resolved design decisions. Start here if you're building it or evaluating it as an engineer.
- **[`CHANGELOG.md`](CHANGELOG.md)** — build history, one entry per shipped phase or feature. Every numbered phase through Phase 69 (the full original build plan) is complete; nothing after that is numbered — further real, scoped-but-unbuilt work is picked up off `docs/roadmap.md` as its own standalone feature entry.
- **[`docs/roadmap.md`](docs/roadmap.md)** — what's deliberately not built yet, and why.
- **[`docs/plans/`](docs/plans/)** — how each feature was planned and why, with a table of which are still open. Working notes rather than reference; [`docs/spec.md`](docs/spec.md) is what describes the current system.
- **[`docs/decisions/`](docs/decisions/)** — lasting decisions about the project and how it is run, one short page each.
- **[`CONTRIBUTING.md`](CONTRIBUTING.md)** — local setup, testing/verification workflow, and code conventions for anyone picking up work on this repo.

## Deploying

**Before you invite real people**, read [`docs/running-orchard-responsibly.md`](docs/running-orchard-responsibly.md): who is responsible, the privacy notice, and what to agree on beforehand.

**On a fresh VPS**, harden it first — as root:

```bash
curl -fsSL https://raw.githubusercontent.com/DustyCupcake/Orchard/main/scripts/harden.sh | bash
```

Creates a non-root admin user, locks SSH down to key-only (with a safety gate — it won't disable root/password login until you've confirmed the new user works from a separate terminal), sets up `ufw`/`fail2ban`/`unattended-upgrades`, and adds a swapfile. Safe to re-run if it stops partway. Once it finishes, **log back in as the new admin user** (root SSH login is now disabled) and continue below with `sudo`.

**Then, on that VPS (fresh or existing):**

```bash
git clone https://github.com/DustyCupcake/Orchard.git /opt/orchard
cd /opt/orchard
sudo ./scripts/deploy.sh
```

Installs Docker if needed, prompts for your domain and TLS email on first run (generating random DB/session secrets into `.env`), builds the image, and brings the stack up under Caddy with automatic HTTPS. Safe to re-run — after a `git pull`, running it again rebuilds and restarts without touching your data or an existing `.env`. Skipping `harden.sh` is fine too (e.g. on an already-hardened box) — `deploy.sh` doesn't depend on it, it just picks up a couple of its settings (docker-group membership, IPv6 networking) if it finds them.

To run it locally instead: copy `.env.example` to `.env`, fill in `DOMAIN=localhost` and the rest, then `docker compose up -d`.

**Push notification keys** (`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`) are added to `.env` automatically, by `deploy.sh` on a first install and by `rebuild.sh` on an existing one, the first time it runs with code that has push: `scripts/ensure-push-keys.sh` generates them inside the app image if `.env` has none, and never replaces a pair that works. Don't replace them by hand either: a browser's push subscription is bound to the public key, so a new pair makes every member re-enable notifications. Back them up with `SESSION_SECRET`.

**Uploaded files** (the public site's images) are kept on the `uploads` Docker volume, not in the database, so a database dump alone is not a backup: use `./scripts/backup.sh`, which takes both ([how to schedule, check and restore one](CONTRIBUTING.md#backups-and-alerts)). If the volume was created by an older version, it may be owned by root, and the app logs a warning at start-up with the one-line fix.

**After the first deploy**, redeploying a change doesn't need `deploy.sh` again — use `./scripts/rebuild.sh` instead. It hashes `.env`, `Caddyfile`, `docker-compose.yml`, and the app code separately and only does what each actually needs (a Caddy reload for a `Caddyfile` edit, `up -d` for an `.env` edit, a full image rebuild only when app code changed) — a no-op if nothing did. `./scripts/reset.sh` is the blunt version for when something's stale and you want to force a redo — `--app`/`--caddy`/`--db` to redo just one piece, or no args for everything; it never touches data volumes.

## Testing

The lifecycle/CRUD test suite runs against a real Postgres (no mocks — see `tests/`). One command, with no setup:

```bash
npm test
```

That's it — it starts a throwaway Postgres if there isn't one, migrates it, and runs the suite against a container on the same Node version this app is deployed on. Don't hand-roll the `docker run` + `migrate` + `vitest` sequence; `scripts/test.sh` exists because getting it right is easy to get subtly wrong (a test database on different Postgres settings than production, or a single run that grows the database to 3GB of memory). See [`CONTRIBUTING.md`](CONTRIBUTING.md) for why, the environment overrides, and the manual-verification workflow.

## Who this is for

Built first for Peach Please's own use — recruitment, running a season, coordinating a camp at a burn. The engine underneath isn't camp-specific: branches, tiers, cycles, and every module are community-configured rather than hardcoded, so the same tool should work for a housing cooperative, a mutual aid group, a software project, or any other group organizing itself around shared, claimable work. Other communities are welcome to use it, fork it, and adapt it to their own shape.

## License

[AGPL-3.0](LICENSE). Chosen deliberately: any community can self-host Orchard, modify it freely, and run it privately with zero obligations — that's the common case, and it stays completely unrestricted. The one thing AGPL prevents is someone taking this, improving it, and running it as a closed hosted product for other people without releasing those changes back. If that ever matters to you, it's already handled; if it doesn't, you'll never notice the license is there.

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for local setup, testing conventions, and code style. If you want to weigh in on the design instead — whether you're evaluating this for your own community or just have opinions — open an issue; [`docs/roadmap.md`](docs/roadmap.md) is the place to check what's already been considered.
