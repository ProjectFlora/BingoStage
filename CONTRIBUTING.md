# Contributing to BingoStage

This guide covers the repository's conventions. It applies to every
contribution, human or agent. If you (or an agent you use) work on an
issue, also read the agent workflow docs, which this guide defers to for
the process:

- [docs/agent-workflows/issue-to-pr.md](docs/agent-workflows/issue-to-pr.md) — the issue → PR workflow (entry point)
- [docs/agent-workflows/common-rules.md](docs/agent-workflows/common-rules.md) — the rules that apply to every phase
- [scripts/agent-precheck.sh](scripts/agent-precheck.sh) — the precheck for scheduled runs

## Language policy

- All GitHub content is written in **English**: issue and PR comments, PR
  titles and descriptions, review replies, commit messages, and branch names.
- Issues and comments may be read in any language; answers on GitHub are
  still posted in English. When referring to Japanese (or other non-English)
  terms or UI labels, keep the original text (e.g. the `「リーチ」` label)
  so it can be matched against the issue and the code.
- User-facing text in the app is not translated unless an issue asks for it.

## Coverage and test results

`npm run test:coverage` measures production TypeScript under `src/` and writes
HTML and LCOV reports to `coverage/`. Codecov groups files by directory
(`core`, `host`, `effects`, `i18n`) and counts the browser entry point
(`src/main.ts`) under Host. Use the Core component for comparisons with
the earlier core-only project totals.

On pull requests and pushes to `main`, CI uploads LCOV to
Codecov and JUnit XML for all Vitest suites to Codecov Test Analytics,
including failed tests. Coverage checks and uploads are informational.
Test failures still fail CI.

Maintainers should enable BingoStage in Codecov and make the `CODECOV_TOKEN`
Actions secret available to the repository for the `main` baseline.
Fork pull requests attempt tokenless uploads.

## Branches and pull requests

The repository follows GitHub Flow:

- Start ordinary work from the latest upstream `main`.
- Do the work on a short-lived branch.
- Open a pull request back to `main`. The PR carries the maintainer review
  and the required CI checks; the maintainer merges.
- Delete the branch once its PR merges (see "Branch lifetime" below).

Do not push directly to `main`, never force-push a shared branch, and do
not branch from another in-flight branch unless the work genuinely belongs
there; `main` is the only base for ordinary work.

## Branch naming

Branch names are English and kebab-case, and they say what the branch is
for:

| Work | Name | Example |
| --- | --- | --- |
| Tracked work (an issue drives it) | `feature/issue-{number}-{short-description}` | `feature/issue-4-draw-engine` |
| Release preparation | `release/vX.Y.Z` | `release/v1.0.0` |

- The `feature/issue-` form is the standard for all tracked work, whether
  it adds a feature, fixes a bug, or changes docs or CI. The agent issue
  workflow creates and matches these branches (`docs/agent-workflows/`,
  e.g. the naming rule in `phase-implement.md` and the issue branch
  matching for stalled-work recovery), and every branch created by an
  agent run follows it.
- `release/vX.Y.Z` is a short-lived exception for a release preparation PR.
  It is deleted after the PR merges, like any other branch.

## Branches and worktrees

The branch is the shared unit of work; a worktree is only a local checkout
convenience that lets several branches be worked on at once (agent runs
work in worktrees for this reason). Rules:

- Create the branch when the work starts, from the latest `main`, and push
  it as soon as it carries a commit: pushed commits are the record a later
  run or another contributor resumes from.
- Reuse the branch while its work is open. A resumed agent run continues
  on its existing `feature/issue-{number}-*` branch instead of starting a
  new one.
- One branch per concern: do not stack unrelated changes on a branch that
  already has an open PR.

## Branch lifetime

Delete a branch when its PR merges, and also when its PR closes without
merging or its work is abandoned. GitHub offers to delete the head branch
after a merge; do it. A merged branch left behind is stale within days:
`main` moves, and the branch becomes a wrong base for the next attempt.

## Commit style

- English, imperative mood: `Add the draw engine`, `Fix ...`
- One logical change per commit; keep the diff free of unrelated changes
- Reference the issue in the commit body: `Refs #4`, or `Closes #4` for the
  commit that completes the work. The Repository checks workflow enforces
  this for every non-merge commit of a PR (`scripts/check_commit_trailers.py`)

## Pull requests

- One issue per PR, with `Closes #{number}` in the description
- The description carries: the linked issue, a summary of the changes, and
  the test evidence (what ran and passed, and what could not run locally
  and why)
- Changes to draw effects include a short screen recording or screenshots:
  motion cannot be reviewed from code alone
- **The maintainer does the final merge.** The contributor (human or agent)
  brings the PR to a mergeable state — CI green, review feedback handled —
  and reports; the maintainer merges.
- Do not merge, or change the CI configuration, to make checks pass.

## Where the rules live

- [Agent workflows](docs/agent-workflows/issue-to-pr.md): how agent runs
  take an issue from plan to PR, including the claim, pause, and handoff
  rules; `AGENTS.md` points agents here.

When a rule changes, change it in the document that owns it and update any
cross-reference, so there are never two answers to the same question.

## License

See [LICENSE](LICENSE). By submitting a pull request you agree that your
contribution is licensed under the same terms as the project.
