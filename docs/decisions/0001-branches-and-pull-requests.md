# 0001: Work on short branches and merge through pull requests

**Status:** Accepted, 2026-12-31

## Context

Work was being committed straight to a local `main` on one machine while other sessions merged pull requests on GitHub. On 31 December 2026 the local `main` was one commit ahead and ten behind, and both sides had changed how shifts work. Nothing had gone wrong with either change. Nobody could see that the other was happening.

Committing to `main` had itself been a fix, for long-lived branches that needed their migrations renumbered at each merge.

## Decision

GitHub's `main` is the only `main`. Every change starts from a fresh `origin/main`, on its own branch, and lands through a pull request that CI has passed. Branches are short: one slice of work, merged within a day or two.

## Consequences

- Two sessions can work at once and see each other's pull requests.
- CI runs before the change reaches `main`, and `main` is always what would be deployed.
- Two open branches can still both add a migration. The second to merge regenerates its own; short branches keep that rare.
- A one-line fix also needs a pull request. CI takes about five minutes.
