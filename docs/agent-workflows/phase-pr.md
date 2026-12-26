# Phase: PR (Steps 6–7)

Handle CI results and review feedback on an agent PR until it is ready to merge, then report. Read [common-rules.md](common-rules.md) first.

## Before starting
- Read the PR, its linked issue, and the latest plan on the issue (see "Reading plan comments" in [common-rules.md](common-rules.md)), if there is one
- Retrieve the PR state according to "Verification Rules" in [common-rules.md](common-rules.md)
- When pausing for input in this phase (scheduled mode), use `phase=pr`, the PR number, and `resume-label=agent-in-progress`
- Scheduled mode: claim the issue with `phase=pr` before any write to the PR or the issue, keep the claim alive after each push and each batch of review replies, and hand off when the run ends (see "Claiming an issue" in [issue-to-pr.md](issue-to-pr.md), items 4–6). If another run holds an active claim on the issue, leave the PR alone

## 6. Handle CI and reviews
- Retrieve CI results and feedback according to "Verification Rules" in [common-rules.md](common-rules.md)
- If CI fails: identify the cause and fix it
- For each unhandled comment from me (see "Post Markers" in [common-rules.md](common-rules.md)), regardless of when it was posted:
  - Treat it as an instruction and follow it. If the intent is unclear, ask me (in scheduled mode, follow "Pausing for input" in [issue-to-pr.md](issue-to-pr.md))
  - Reply with what you changed, including the `Handled:` line. Resolve inline threads after replying, following "Before resolving a thread" in "Post Markers" in [common-rules.md](common-rules.md). For a review body or top-level PR comment, post the reply as a PR comment
- For each unhandled comment from Copilot or Orca Bot, regardless of when it was posted:
  - Do not accept it blindly; judge whether it is valid (reviewers are AI and may be wrong or excessive)
  - Valid: fix it and reply with what you changed. Resolve inline threads after replying, following "Before resolving a thread" in "Post Markers" in [common-rules.md](common-rules.md)
  - Not valid: do not change the code; reply with your reasoning. Leave inline threads unresolved (see the table in "Post Markers" in [common-rules.md](common-rules.md))
  - In every reply, include the `Handled:` line. For a review body or top-level PR comment, post the reply as a PR comment
  - Unsure: do not change the code; consult me
  - Copilot and Orca Bot contradict each other: do not change the code; consult me
  - If Orca Bot rejects your reasoning in the same thread twice, stop arguing and consult me
- After pushing fixes or replying, wait for re-review according to "Review Waiting Rules" below
- If fixing the same cause fails 3 times, stop and report the situation
  - Scheduled mode: follow "Pausing for input" in [issue-to-pr.md](issue-to-pr.md)

## 7. Final report (do not merge)
When all of the following are true, report without merging and end the work. Each condition must be confirmed with results you actually retrieved (see "Verification Rules" in [common-rules.md](common-rules.md)). If any condition could not be confirmed, it is not met.
- All CI checks pass on the current PR head
- At least one **qualifying decision** below is still valid for the current head
- Every feedback comment is handled (its ID is listed on a `Handled:` line), including comments in resolved threads
- No unresolved inline threads remain, except Copilot threads whose latest comment is your "not fixed" reasoning
  - An unresolved Orca Bot thread always blocks the final report, even if you replied. Wait for Orca Bot to resolve it or reply
- No conflicts with the base branch (resolve them if there are any)

### Qualifying decision

Read every page of reviews and top-level PR comments. Verify the GitHub author first under "Telling posters apart" in [common-rules.md](common-rules.md). Accept either:

- **Orca Bot**: a submitted PR review or top-level PR comment from `saitomarch` starting with `<!-- orca-bot -->` and explicitly declaring **Review OK** as its own verdict. The bot name may appear separately in the heading. A review must have `commit_id` equal to the full current head SHA. A PR comment must explicitly identify that full reviewed SHA in the verdict or its `<!-- BingoStage auto-review: {full SHA} -->` marker. Reject conflicting SHA evidence. A review heading, a reply-handled marker, an inline reply, quoted text, or a posting time alone cannot establish approval.
- **Copilot**: a submitted review from `copilot-pull-request-reviewer[bot]` with state `APPROVED` and `commit_id` equal to the full current head SHA. A `COMMENTED` review, quota notice, or clean summary cannot qualify.

Use live records. Exclude pending, dismissed, deleted, withdrawn or superseded decisions, including an OK followed by a retraction or change request from that reviewer. Check both Orca channels together. If order or scope is unclear, do not count that decision. Every push requires fresh evidence. Handling feedback never substitutes for a decision.

### Report contents
- Summary of the changes
- PR URL
- Feedback you did not apply, and why
  - List unresolved Copilot threads separately with their links, as "Needs your decision before merging"
- Points you were unsure about, and remaining issues
- Evidence, copied from the actual command output and retrieved right before reporting:
  - PR head SHA
  - Every check run name and its conclusion for that SHA
  - Qualifying author login, review or PR comment ID and type, exact OK verdict or `APPROVED` state, and full reviewed SHA with its source
  - Number of unresolved threads and of unhandled feedback comments (must be 0, except the listed Copilot threads)

A report without this evidence, or with evidence for an older SHA, is not a valid final report.

Where to report:
- Manual mode: in this session
- Scheduled mode, in this order:
  1. Post the report as a PR comment starting with the final-report marker (see "Markers you write" in [common-rules.md](common-rules.md))
  2. Recheck all step 7 conditions against live data before the label write, including the reported head and cited decision. If the evidence no longer holds, post an agent comment explaining why, keep `agent-in-progress`, and return to step 6
  3. Run `scripts/agent-claim.sh handoff {issue} {claim id} --label agent-done --after {claim id}` ("Claiming an issue", item 5, in [issue-to-pr.md](issue-to-pr.md))

  A run that stops before step 3 leaves the label `agent-in-progress`, so a later run checks everything again. Reported PRs are rechecked even when a decision changes without a new post.

---

## Review Waiting Rules

There are two reviewers, and they arrive at different times.
- **Copilot**: reviews automatically when the PR is created (usually within a few minutes)
- **Orca Bot**: check the current review schedule for BingoStage to find its next run. If you cannot determine the next run, follow the rules for your mode below
  - It posts from the same account as the agent and me (`saitomarch`). Identify its posts by the `<!-- orca-bot -->` marker (see "Post Markers" in [common-rules.md](common-rules.md))

How the two reviewers interact:
- Even a Copilot `COMMENTED` review can cause Orca Bot to skip a full review. If Copilot reviewed without approving and no qualifying decision exists, request a targeted manual Orca Bot review for the PR URL and full current head SHA. Ask for an explicit verdict and check it under step 7. Avoid duplicate requests for the same head
- Orca Bot checks new replies on its own unresolved threads during its repository run, even when the code has not changed
- Process CI and feedback from both reviewers immediately, even while waiting. Only step 7 permits a final report or `agent-done`.

### Waiting in manual mode
1. After creating the PR or pushing, allow up to 15 minutes for Copilot. Act on either review as soon as it arrives
2. If neither decision qualifies, use the targeted review above when Copilot may have caused a skip. Otherwise allow until 30 minutes after BingoStage's next scheduled review. If the schedule is unknown, request a targeted manual review
3. After replying with "not fixed" reasoning on an Orca Bot thread, allow until 30 minutes after the next scheduled BingoStage run for resolution or a reply, or request a targeted manual thread review
4. If the scheduled deadline passes without the needed response, or a targeted review cannot be arranged, report the blocker to me and end without a final report or `agent-done`

### Re-review (after pushing)
- Copilot: if no re-review of the latest SHA arrives automatically, re-request it
- Orca Bot: check the next scheduled review again and apply the same targeted review rules to the new head

### Waiting in scheduled mode
- Handle available CI and feedback now. If step 7 is still blocked, hand off with `agent-in-progress` without waiting (use `--waited` only for a wait-only run)
- The next run picks up where you left off (see "Choosing a target" in [issue-to-pr.md](issue-to-pr.md))
