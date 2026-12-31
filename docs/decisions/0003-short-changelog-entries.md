# 0003: Changelog entries are short; the detail is in the pull request

**Status:** Accepted, 2026-12-31

## Context

`CHANGELOG.md` reached 800 KB. Entries ran to a page and repeated the commit message, so the same account was written twice and the file was too long to read for what a changelog is for: what changed, and what to watch for when upgrading.

## Decision

A new entry is a heading and at most about five lines: what changed, any migration, and anything someone running Orchard has to do. The account of how it was built and checked goes in the pull request, whose description becomes the commit message on `main`. Existing entries are left alone.

## Consequences

- The detail is still in `git log`, once.
- The heading still matters: `src/lib/docs/content/releases.ts` cites it by its exact text.
