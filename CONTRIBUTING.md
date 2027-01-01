# Contributing to Orchard

Orchard was built phase by phase against [`docs/spec.md`](docs/spec.md), each phase small enough to pick up cold, build, test against a real database, verify against a real deployment, and leave in a working state. [`CHANGELOG.md`](CHANGELOG.md) is the record of that — every phase, what it built, real bugs found along the way, how it was verified. The guidelines below are exactly the workflow that record reflects, written down so anyone picking up work here — not just whoever built the last phase — follows the same conventions.

## Before you start

- **Read the relevant part of [`docs/spec.md`](docs/spec.md) first**, even for something that sounds simple. Spec is dense and precise on purpose; a feature's exact shape usually comes from a specific paragraph there, not from guessing at what seems reasonable. Where spec is genuinely ambiguous, make a documented, defensible call rather than guessing silently — say so in a code comment and in the PR/commit message.
- **Check [`docs/roadmap.md`](docs/roadmap.md)** for what's already been considered and deliberately deferred, and why. If what you want to build is on that list, the reasoning for why it waited is there — read it before re-opening the question from scratch.
- **For anything beyond a small, obvious fix, open an issue first.** This is a single-tenant, self-hosted, community-governed tool with real design opinions running through it (task-based access, no leaderboards, private-by-default data) — worth confirming a change fits that shape before investing in a PR that might not land.

## How a change lands

1. **Start from GitHub's `main`.** `git fetch origin`, then branch from `origin/main`: `git switch -c feat/short-name origin/main`. Look at the open pull requests first, because somebody may be changing the same files. Never commit to a local `main` ([decision 0001](docs/decisions/0001-branches-and-pull-requests.md)).
2. **Keep it to one slice**, merged within a day or two. If two people or sessions are working at once, give each its own worktree and its own test database (`ORCHARD_TEST_CONTAINER` and `ORCHARD_TEST_PORT`).
3. **Test it, then look at it.** See [Testing](#testing). Use the changed screens in a browser, not only the tests.
4. **Update what the change makes untrue**, in the same pull request: `docs/spec.md` for behaviour, the plan's state, `CHANGELOG.md`, and `src/lib/docs/content/` for anything a member would notice.
5. **Open a pull request** and fill in its template. If `main` has moved and your branch adds a migration, delete yours, merge `origin/main`, and generate it again so the numbers stay in order.
6. **Get it reviewed when it is risky.** That means permissions or sign-in, members' personal data, a migration that changes existing rows, money, or deleting anything. The review comes from someone, or a fresh agent session, that didn't write the change, and the pull request says who and what they found.
7. **Squash and merge once CI is green**, then delete the branch and its worktree.

## Architecture

The actual, decided stack — as opposed to `docs/spec.md`'s own "Suggested architecture" section, which is exploratory and predates several of these choices being locked in.

- **Framework:** Next.js (App Router), TypeScript throughout. Two interfaces exist side by side, not one chosen over the other: most resource-shaped operations (tasks, members, branches, cycles, and similar CRUD-like entities) have a real REST route under `src/app/api/` alongside their page's own Server Action, useful for scripting/testing and any future non-browser client; the more deeply UI-integrated flows (the settings screens, permission-grant editing, proposal activation) are Server-Action-only (`<form action={fn}>`), since they don't reduce to a clean single-resource REST shape. Both call the same underlying `src/lib/` functions — neither is a thin wrapper reimplementing logic the other already has.
- **Database:** Postgres, via Drizzle ORM — chosen over Prisma for its closer-to-SQL query builder and lack of a separate codegen step blocking iteration.
- **Deployment:** Docker Compose — `app` (the Next.js server, `output: 'standalone'`), `postgres`, and `caddy` (automatic HTTPS via Let's Encrypt, or plain HTTP behind a bare IP before DNS is pointed at it). One deployment per Community — decided against multi-tenancy outright (see `docs/roadmap.md`); there's no tenant-scoping logic anywhere in the app.
- **Auth:** provider-pluggable from day one. Magic-link always works; a Community can additionally configure OIDC single sign-on (confirmed against Zitadel) alongside it.
- **Scheduling:** a lightweight in-process scheduler (`node-cron`, see `src/lib/scheduler/`), not a separate queue system or worker process — every recurring job (attention-level recomputation, browse-period resolution, input-round cutoffs, and others) registers here and polls on its own cadence. A deliberate scale call: single-tenant, one Community's worth of activity, not SaaS-scale job volume.
- **Two places for files.** Orchard keeps files the community owns outright, such as the public site's images, in its own store (`src/lib/storage`): the bytes are on the `uploads` volume and a `stored_file` row describes each one. Task material is a link to wherever it already lives, never an upload (see `docs/roadmap.md`).
- **Memory & swap budget.** The reference deployment targets a small VPS (1-2GB RAM). `scripts/harden.sh` provisions a swapfile and tunes `vm.swappiness` for exactly this reason; `APP_MAX_OLD_SPACE_MB`/`BUILD_MAX_OLD_SPACE_MB` (`.env.example`) cap the app's Node heap for the runtime process and the heavier one-off `next build` step separately.
- **Backups are full state, not just a database dump.** `scripts/backup.sh` takes the database and the `uploads` volume together, with a manifest saying what is and isn't inside. Anything new that is stored outside Postgres has to be added to it, to `scripts/restore.sh` and to `scripts/test-backup.sh` in the same change: a backup that quietly leaves something out is only discovered when it is needed.

A few deliberate non-choices, so they don't get silently revisited: not a separate API-first backend (Server Actions colocate a form and its mutation, which fits this codebase's size better than a formal contract between two deployables); not Prisma (Drizzle's query builder stays closer to real SQL, which matters for queries this non-trivial); not Kubernetes or a managed platform (a single Compose stack on one VPS is the right complexity level for a self-hosted, single-tenant tool).

## Local setup

**Use Node 22** — it is what the Dockerfile builds on, what CI runs, and what `npm test` runs the suite on. `.nvmrc` pins it, so `nvm use` picks it up, and `package.json`'s `engines` says which versions the dependencies support (22.13 or newer, or 24; the odd-numbered releases such as 23 are not supported by Vitest 5 and `npm ci` will warn). The warning is only a warning, and a test run on an unsupported Node will usually still work, but it is not the runtime that ships, which is the reason `scripts/test.sh` runs the suite in a Node 22 container in the first place.

```bash
nvm use                # picks up .nvmrc
cp .env.example .env   # fill in a real SESSION_SECRET at minimum for local dev
npm install
docker run --rm -d -p 5432:5432 -e POSTGRES_USER=orchard -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=orchard postgres:16-alpine
DATABASE_URL=postgres://orchard:dev@localhost:5432/orchard npm run db:migrate
DATABASE_URL=postgres://orchard:dev@localhost:5432/orchard npm run dev
```

Or skip straight to a full deployment-shaped stack with `docker compose up -d` (see the README's own "Deploying" section for the production path — the same compose file works for local use with `DOMAIN=localhost`).

## Testing

**Tests run against a real, disposable Postgres — never mocked.** This project's whole `tests/` suite exercises the actual database through the actual Drizzle queries; a passing test means the SQL genuinely works, not that a mock was configured to agree with the code.

**One command, and it needs no setup:**

```bash
npm test
```

That's it. `scripts/test.sh` (what `npm test` now runs) creates the test database if it isn't there, migrates it, runs every test file, and manages the one resource this suite actually stresses. Don't hand-roll the `docker run` + `migrate` + `vitest` sequence any more — the script exists because getting it right by hand is exactly the kind of thing that has to be rediscovered, and getting it wrong fails confusingly.

Run a subset by naming files: `./scripts/test.sh tests/coordination.test.ts`. The raw runner is still available as `npm run test:raw` if you want vitest's own output with nothing in the way, but it has the memory behaviour below.

## Checks — lint, typecheck, and tests in one command

**One command, and it needs no setup either:**

```bash
./scripts/check.sh                    # what CI runs, in CI's order
./scripts/check.sh tests/cycles.test.ts   # …plus a test subset
```

CI gates a pull request on two independent things — the `checks` Docker stage (`npm run lint`, then `npx tsc --noEmit`) and the test suite — and until `scripts/check.sh` existed there was no single local command reproducing both. This section used to document only the tests, which meant the only way to find out a change didn't lint was to push and let CI say so. CI runs them side by side, with the suite split across six parallel shards, and a push to `main` skips the suite when it is the very tree a pull request's run already passed (a squash merge of an up-to-date branch), so a PR's green run is not paid for twice; anything else, including a tag, runs it in full.

**Don't run `npm run lint` directly.** It resolves ESLint from *your host's* `node_modules`, so a host whose tree predates a dependency bump runs whatever that tree has. When Next 15 → 16 landed, that meant `eslint-config-next` 15.5.27 against a config written for 16, and the failure was `Cannot find module '.../eslint-config-next/core-web-vitals'` — which reads as a broken `eslint.config.mjs` and invites editing a correct file. It isn't one.

Both halves of `check.sh` run against `package-lock.json` rather than the host tree, which is the entire point: the checks stage does its own `npm ci` in the image, and `scripts/test.sh` keeps its own Linux `node_modules` in a volume keyed by the lockfile hash and reinstalls when that changes. A stale host tree can make `check.sh` pass, and can never make it lie. (`npx tsc --noEmit` *does* work on the host, but only because `typescript` and every `@types/*` package happen to be current — it isn't a guarantee.)

It fails on **errors**, not warnings — `no-unused-vars` is warn-severity here, so a run that reports warnings still exits 0, exactly as CI's does.

**Why the script batches and restarts the database, which is not an optimisation.** The suite truncates between files (`tests/helpers.ts`), and a long-lived Postgres grows steadily for the length of a run — measured at **~11MB per test file** (35MB → 261MB over 20 files). Crucially the growth **does not fall back** between files or between separate `vitest` invocations; it accumulates in the server, which is doing 36,000+ transactions against a ~20MB database. Left alone, a full 88-file suite reached **~3.2GB**. That is fine on a large VM and fatal on a small one, and Docker Desktop's allocation is a fraction of your host RAM that you don't control — so the script runs in batches and `docker restart`s the container when it crosses a budget read from the VM's actual size. A restart returns ~3.2GB to ~24MB in about a second, and the migrated schema survives in the volume, so nothing needs re-migrating.

This is **not** a production concern, and worth being explicit about why. Production runs the same Postgres against the same schema but never truncates, and its memory is already capped by the deployed `shared_buffers` / `max_connections` in `docker-compose.yml`. Measured: production Postgres sat at ~80MB after two hours.

Two other things the script gets right that are easy to get wrong by hand:

- **The test database runs under production's Postgres settings** (`shared_buffers=128MB`, `max_connections=50`). The documented `docker run` used to start on stock Postgres defaults, so a suite could pass locally and still break on the configuration you'd actually deploy. It also runs with `fsync`, `synchronous_commit` and `full_page_writes` **off**, which production does not: the suite's `TRUNCATE`s leave thousands of files for each checkpoint to sync, and with durability on a restart of the database after a heavy batch could outlast the script's patience and abort the run. Those settings change how fast Postgres writes, not what a query returns, and a database that is truncated between every test file has nothing to be durable for. An older container left running on the previous settings is detected and replaced automatically.
- **It recreates the container if it's gone.** The test container is `--rm`, so it does not survive a Docker restart — which is why a `docker compose up` after a VM memory change can leave you with no database and a confusing connection error.

**A migration that changes rows that already exist needs a test on data that already exists.** The suite migrates an empty database, which is the one case where a migration that breaks on real data looks fine — that is how 0083 (a `NOT NULL` column added with no default, backfilled afterwards) passed every test and would have crash-looped a real deployment on boot. `tests/migration-helpers.ts` builds a throwaway database, migrates it to just before the migration under test, lets you insert rows in the *old* shape with plain SQL, then runs the rest; `tests/migrations.test.ts` has the examples. Add one whenever a migration backfills, moves, tightens or drops data. A new table or a nullable column needs nothing. `tests/migration-lint.test.ts` is the static backstop: it fails on any `ADD COLUMN … NOT NULL` without a `DEFAULT` unless the line above carries `-- migration-lint: allow-not-null-no-default <why the table has no rows>`, and on a journal that disagrees with the `.sql` files on disk (`scripts/check-migrations.mjs`, worth knowing about if two people are generating migrations at once).

Override when needed, no editing required: `ORCHARD_TEST_BUDGET_MB`, `ORCHARD_TEST_BATCH`, `ORCHARD_TEST_CONTAINER`, `ORCHARD_TEST_PORT`.

`SESSION_SECRET` is defaulted by the script (still required by anything touching magic links or the generic action-token infrastructure — those throw without it). Never treat a phase's database-touching logic as verified from unit-level assertions alone if there's no real query behind them.

**A few browser tests cover the paths that must work**: signing in, applying, claiming a task, signing up for a shift, and an admin-only page refusing everyone else.

```bash
npm run test:browser
```

builds the app, starts it on a database of its own, and drives it with the Chrome you already have (`e2e/`). Add one only for something the main suite can't see, such as a button wired to nothing. CI runs them on every pull request.

**Then verify manually against a real deployment.** Automated tests prove the logic; they don't prove the actual page renders, the actual button does the right thing, or that a redirect lands somewhere real. Build and run the real `docker-compose.yml` stack, log in through the real magic-link flow, and exercise the feature through the real UI. A `docker-compose.override.yml` with `ports: ["3000:3000"]` on the `app` service (gitignored, not meant to be committed) gives direct plain-HTTP access for this, bypassing Caddy's self-signed local TLS.

## Code conventions

- **No comments explaining *what* code does** — clear naming should already cover that. A comment earns its place only when it captures something a reader couldn't otherwise recover: a non-obvious interpretation of an ambiguous spec requirement, a subtle invariant, a workaround for a specific constraint. If deleting a comment wouldn't leave a future reader confused, delete it.
- **No abstraction ahead of a second real use.** Three similar lines beat a premature helper; extract a shared component or function once actual duplication shows up, not in anticipation of it. Several places in this codebase (e.g. `src/components/ui/kit.tsx`'s shared form-field components) were deliberately extracted only once a third call site needed the exact same markup — check git history/CHANGELOG for the reasoning if you're about to extract something.
- **Don't add error handling or validation for states that can't happen.** Trust internal invariants and framework guarantees; validate at real system boundaries (user input, external APIs) only.
- **A resolved ambiguity gets written down, not just decided.** Where spec.md leaves something open and you make a defensible call, say so in a short code comment and in your commit/PR description — future readers (and future you) shouldn't have to reverse-engineer *why* something works the way it does.
- **Follow the access model already established**: a permission is a claimable task, not a hardcoded role (see `src/lib/permissions.ts` and spec's own "Access follows the task"). If a new feature needs a gate, it almost certainly belongs in the existing `PermissionGrant` table under a new module key, not a new bespoke mechanism.

## Commit conventions

- **One commit per coherent change** — not one commit per file, not a giant commit bundling several unrelated changes. Look at `git log` for the established granularity before deciding how to split your own work.
- **Write a detailed pull request description.** What was built, real bugs found and fixed along the way, what automated tests cover, and what manual checking actually exercised, including what it didn't. It becomes the commit message on `main`, which is where a future reader reconstructs why.
- **Add a short `CHANGELOG.md` entry in the same pull request**: a heading and at most about five lines, saying what changed, any migration, and anything someone running Orchard has to do ([decision 0003](docs/decisions/0003-short-changelog-entries.md)). Update `README.md`'s feature list if the change is user-facing.
- **Everything under `docs/plans/` is working notes, not specification.** It's committed because it carries the reasoning behind decisions, which can't be reconstructed from a diff later. Each plan says its state under its title, and a finished one is marked Built rather than moved.

## Releases and upgrading

Orchard is pre-1.0 and has one community running it, but it is published and AGPL-licensed, so anyone could be running it too. A few conventions keep that safe without a heavy process.

**Versions are tags.** `vMAJOR.MINOR.PATCH`, in the semver spirit while below 1.0: a new feature or a migration bumps the minor, a fix bumps the patch, and anything below 1.0 may still break. `package.json`'s `version` matches the latest tag. Pushing a `v*` tag makes CI publish the image as `:X.Y.Z` and `:X.Y` as well as the usual `:latest` and `:<sha>` (`.github/workflows/docker-build.yml`), so an instance that wants to stay put pins a version instead of following `:latest`.

**Release at least monthly while there are changes**, and before any migration that rewrites or drops data, so there is always a recent version to name, pin, or compare with.

**Cutting a release.**
1. `main` is green in CI.
2. In `CHANGELOG.md`, give the `## Unreleased` section a heading `## X.Y.Z — YYYY-MM-DD` and put a fresh, empty `## Unreleased` above it. (Entries keep their headings — `src/lib/docs/content/releases.ts` cites them by exact text.)
3. Bump `package.json` (and the lockfile) to `X.Y.Z`; commit as `release: vX.Y.Z`.
4. `git tag -a vX.Y.Z -m "vX.Y.Z"` and push the tag. Copy the CHANGELOG section into a GitHub release.

**Upgrading an instance.** Take a backup first, because migrations run when the container starts and only go forward: going back to an older version means restoring the backup made before the upgrade. Then pull or rebuild and let the migrations run.

For a change that rewrites data, rehearse it: unpack the archive, load its `database.dump` into a scratch Postgres with `pg_restore`, and run `node scripts/migrate.mjs` against that. A migration is the one thing a fresh-database test run can't tell you about.

**A migration that has shipped is never edited.** Once a version containing it is out, another instance may have run it, and editing the file changes nothing for them while changing what everyone else gets. Fix a mistake with a *new* migration. (0083 was edited in place after it was found to fail on a populated database; that was safe only because nothing had been tagged and nobody else had deployed. It is the exception that this rule exists to end.)

## Backups and alerts

```bash
./scripts/backup.sh --keep 14
```

writes one archive to `backups/` with the database, the uploaded files and a manifest, while the app keeps running. On a server, run it every night from the crontab of the user who runs Docker, for example `0 3 * * * cd /opt/orchard && ./scripts/backup.sh --keep 14`.

Three things it can't do for you:

- **Copy the archive to another machine.** A backup on the server it protects is lost with it. The archive holds everything members have told the community, so keep the copies somewhere private and delete old ones.
- **Keep a copy of `.env`.** It holds secrets, so it isn't in the archive, and a restore on a new server needs it.
- **Notice that it stopped running, or found files missing** (it then warns, exits 3 and deletes no older backups). Look at the newest copy's date and manifest now and then.

Once a month, and after changing anything about backups, check that the latest one restores. This changes nothing live:

```bash
./scripts/restore.sh --check backups/orchard-<date>.tar
```

The same command without `--check` replaces the server's data. It asks first, and makes a new backup of what is there now, which is the way back if it was the wrong archive. `scripts/test-backup.sh` proves the pair on a throwaway stack, and CI runs it on every pull request.

**Alerts.** Set `ERROR_EMAIL` in `.env` to be told when a page or a scheduled job fails (`src/lib/error-alerts.ts`). It needs working email and a running app, so also point an outside uptime checker at `/api/health`, which answers 503 when the database can't be reached.

## Where things live

- [`docs/spec.md`](docs/spec.md) — the authoritative technical specification: data model, mechanisms, module design, resolved open questions. Start here.
- [`docs/overview.md`](docs/overview.md) — the plain-language, non-technical pitch. Useful for understanding *why* a mechanic is shaped the way it is, not *how* it's implemented.
- [`docs/running-orchard-responsibly.md`](docs/running-orchard-responsibly.md) — what a community running Orchard has to arrange itself under data protection law. It describes what Orchard does with people's data, so update it when that changes.
- [`CHANGELOG.md`](CHANGELOG.md) — what's been built, newest first.
- [`docs/roadmap.md`](docs/roadmap.md) — what's deliberately not built yet, and why.
- [`docs/decisions/`](docs/decisions/) — lasting decisions, one short page each: what, why, and what it costs.
- [`docs/plans/`](docs/plans/) — how each feature was going to be built and why, with a table of which are open. **Not specification** — when a plan and `spec.md` disagree, `spec.md` is right.
- [`docs/plans/archive/`](docs/plans/archive/) — plans that were moved when they shipped. Closed: a finished plan now stays where it is.

**Draft new plans in `docs/plans/`, not `docs/`.** `docs/` proper is meant to stay small and approachable — it's what someone reads to understand what Orchard *is*, and it holds only that: spec, overview, roadmap, and the reference material those lean on. A plan is a record of intent at a point in time, so it belongs a level down, where nobody reads it by accident expecting it to describe the current code.

## Questions or design feedback

No formal RFC process — for something that touches the platform's actual design decisions (not just an implementation detail), open an issue and lay out the reasoning, the same way `spec.md` and `docs/roadmap.md` do for existing decisions. If you're evaluating Orchard for your own community and have opinions rather than code, that's equally welcome as an issue.
