# Decisions

One short page per decision that outlasts the feature it came from: what was decided, why, and what it costs. For a choice that only matters inside one feature, the feature's plan or a code comment is enough.

| | Decision | Status |
|---|---|---|
| [0001](0001-branches-and-pull-requests.md) | Work on short branches and merge through pull requests | Accepted |
| [0002](0002-plans-stay-in-place.md) | Finished plans stay where they are and say so | Accepted |
| [0003](0003-short-changelog-entries.md) | Changelog entries are short; the detail is in the pull request | Accepted |

Decisions made before this folder existed are in [`CONTRIBUTING.md`](../../CONTRIBUTING.md#architecture) (the stack), [`spec.md`](../spec.md) and the [plans](../plans/). They are not being copied here. Write one up when it is next questioned or changed.

## Adding one

Take the next number and copy the shape of an existing page: status and date, **Context**, **Decision**, **Consequences**. Keep it under a page. Don't edit a decision to say something new: write another, and mark the old one `Superseded by` with a link.
