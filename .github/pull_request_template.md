## What changes

<!-- What is different, and why this way. For a feature with a plan, link it. -->

## Checked

<!-- Which tests cover it, what you did in a browser, and what you did NOT check. -->

## Before merging

- [ ] `docs/spec.md`, the plan's state and `CHANGELOG.md` match the change, or nothing there needed to
- [ ] A migration that touches existing rows has a test with existing rows
- [ ] Anything new stored outside Postgres is in `scripts/backup.sh`
- [ ] Permissions, sign-in, personal data, money, data migrations or deletion: reviewed by someone (or a session) that didn't write it, and their findings are above
