# Working on Orchard

Read [`CONTRIBUTING.md`](CONTRIBUTING.md) before changing anything. The rules most often missed:

- **Fetch first, and branch from `origin/main`.** Never commit to a local `main`, and check the open pull requests for work on the same files. Another session may be active: leave uncommitted changes and untracked files that aren't yours alone.
- **Ask before anything leaves this machine**: pushing, opening or merging a pull request, tagging, or changing GitHub settings.
- **`docs/spec.md` describes the system.** Plans in `docs/plans/` say what was intended, and their state is in [the table](docs/plans/README.md). Read the relevant spec section before building, and update it in the same change.
- **Test with `./scripts/test.sh <files>`**, against real Postgres. It empties its database, so never point it at one you need, and never run it twice at once on one container. Run `./scripts/check.sh` before a pull request.
- **Look at changed screens in a browser**, and say plainly what you did not check.
- **Permissions, personal data, sign-in, money, data migrations and deletion need a review** by someone or some session that didn't write the change.
- **UI follows [`docs/ui-guidelines.md`](docs/ui-guidelines.md).** Code comments say why, not what.
- **Changelog entries are about five lines.** The detail goes in the pull request.
- **Remove the containers, volumes and worktrees you created** when you finish.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
