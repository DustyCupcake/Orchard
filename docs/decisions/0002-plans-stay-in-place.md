# 0002: Finished plans stay where they are and say so

**Status:** Accepted, 2026-12-31

## Context

The rule was to move a plan to `docs/plans/archive/` in the same commit as the last of its work. By the end of December 2026 the live folder held 21 documents, and 15 of them were finished. Code comments and tests cite plans by path, `admission-flow.md` from 82 files, so each move was a rename across the code, and it kept being skipped.

## Decision

A plan keeps its path for good. A `**State:**` line under its title says whether it is planned, in progress, paused, built or superseded, and the table in [`docs/plans/README.md`](../plans/README.md) lists them all. A test keeps the two in step.

## Consequences

- Finishing a plan is a one-word change, and links to it never break.
- The folder mixes finished and open work, so the table is where to look, not the file list.
- The test can check that a state is there, not that it is true. Whoever finishes the work still has to change it.
