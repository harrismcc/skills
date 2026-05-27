---
name: standup-automation
description: Use this skill when Harris asks to draft or automate a standup update from Linear cycle work and GitHub PR activity.
allowed-tools: Bash, linear___get_user, linear___list_teams, linear___list_cycles, linear___list_issues, linear___get_issue
---

# Standup Automation

Use this skill to draft Harris McCullers' standup update from current Linear cycle work and recent GitHub PR activity.

## Inputs

Default assumptions when the user does not specify otherwise:

- Person: Harris McCullers / `harrismcc`
- Linear team: `INF` / Infilla
- GitHub author: `harrismcc`
- Repository: current repo, usually `Infilla/infilla-app`
- Time window: current Linear cycle plus GitHub PRs updated since the cycle start

## Standup Template

Preserve this format exactly unless the user provides a different template:

```text
Weekly goal: [headline of current work]
  :large_green_circle: On track: [what you're doing today to stay on track]
     — and/or —
  :large_yellow_circle: At risk / blocked: [what's stuck and why, or "nothing"]
  :large_blue_circle: Team needs to know: [anything affecting others, or "nothing"]
  :large_purple_circle: Need help with: [specific ask, or "nothing"]
```

## Available scripts

### `scripts/copy-slack-rich-text.ts`

Copies a Slack-ready message to the macOS clipboard with both:

- rich HTML (`public.html`) containing real anchors like `<a href="https://github.com/Infilla/infilla-app/pull/2872">PR #2872</a>`
- plain text fallback for plain-text editors

Use this after drafting the standup so a human paste into Slack desktop/web shows linked labels with hidden URLs. Do not use `pbcopy` for this workflow because it only provides plain text.

```bash
bun run scripts/copy-slack-rich-text.ts --html message.html --plain message.txt
```

The script also accepts a JSON payload from `--payload` or stdin:

```json
{"html":"See <a href=\"https://github.com/Infilla/infilla-app/pull/2872\">PR #2872</a> and <code>console.error</code>","plain":"See PR #2872: https://github.com/Infilla/infilla-app/pull/2872 and console.error"}
```

Run `bun run scripts/copy-slack-rich-text.ts --help` for all options and examples.

## Data Collection Workflow

1. Resolve Harris in Linear:
   - Call `linear___get_user` with `harrismcc` or `Harris McCullers`.
   - Note the Linear user ID and team membership.
2. Find the current cycle:
   - Call `linear___list_teams` if the team ID is unknown.
   - Call `linear___list_cycles` for the Infilla team with `type: current`.
   - Record the cycle number, start date, and end date.
3. Pull Linear issues:
   - Call `linear___list_issues` with `assignee: "harrismcc"`, `team: "INF"`, and the current cycle number.
   - Group issues by status:
     - Active/review: `In Progress`, `In Review`, other `statusType: started`
     - Upcoming: `To do`, `Backlog`, other `statusType: unstarted` or `backlog`
     - Completed: `Done`, other `statusType: completed`
   - Prioritize urgent/high-priority issues, in-progress work, and issues updated recently.
4. Pull GitHub PR activity with `gh`:
   - Confirm auth if needed: `gh auth status`
   - Open PRs:
     ```bash
     gh search prs --author harrismcc --state open --updated ">=YYYY-MM-DD" --limit 30 --json repository,number,title,state,isDraft,createdAt,updatedAt,url
     ```
   - Closed/merged PRs:
     ```bash
     gh search prs --author harrismcc --state closed --updated ">=YYYY-MM-DD" --limit 30 --json repository,number,title,state,closedAt,updatedAt,url
     ```
   - For every open PR that might be mentioned as blocked, at risk, or needing help, inspect review/check state:
     ```bash
     gh pr view <number> --json number,title,state,isDraft,mergeStateStatus,reviewDecision,statusCheckRollup,url,updatedAt
     ```
   - Inspect review threads/comments when the PR may be waiting on Harris:
     ```bash
     gh pr view <number> --comments
     ```
   - If GitHub's summary is ambiguous, inspect the PR page data or recent timeline enough to distinguish first review, response needed, re-review, and CI states. Do not label a PR as merely "in review" without this nuance.
   - Treat merged PRs as shipped work and open PRs as in-progress/review work.

## PR Blocker Classification

When a PR appears blocked or at risk, classify the actual state before drafting the standup:

- `Waiting for first reviewer`: no substantive human review has happened yet and `reviewDecision` is `REVIEW_REQUIRED`.
- `Waiting for Harris to respond`: review comments or requested changes are present and the next action is Harris addressing them.
- `Waiting for re-review`: Harris has pushed/responded after review feedback and needs reviewers to look again.
- `Broken CI`: one or more required or merge-relevant checks are failing, pending too long, or missing.
- `Draft / not ready`: the PR is draft or intentionally not ready for review.
- `Merge/admin blocked`: approvals/checks are satisfied but merge is blocked by branch protection, conflicts, queue state, or admin requirements.

Use this classification in `At risk / blocked` and `Need help with`. For example, say "PR #2843 is waiting for first reviewer" or "PR #2857 needs me to fix size-check", not just "PRs are in review".

## Drafting Guidance

- Weekly goal should be a concise synthesis of the dominant workstream, not a list of every ticket.
- On track should say what Harris is doing today, usually advancing the most important active Linear issue or unblocking PR review.
- At risk / blocked should mention concrete review, CI, dependency, or access blockers with the PR blocker classification above. Use `nothing` only when no blocker is evident.
- Team needs to know should include work that affects teammates, customer-visible issues, infrastructure/security changes, or review queues.
- Need help with should make a specific ask, usually reviews on named PRs/issues or help with a blocker.
- Use HTML anchors for every relevant PR or Linear ticket mentioned in the rich Slack version so teammates can click through for context.
- When mentioning a Linear ticket as active work, include the ticket's plain-language context in the linked text instead of only the ticket number. Prefer rich HTML like `working on <a href="URL">building the sync engine</a>` over `working on <a href="URL">INF-123</a>`. Using just the ticket number is fine when listing tickets for review, asks, or compact references.
- Keep the final draft ready to paste into Slack. Do not include raw investigation notes unless the user asks.
- After generating the message, create rich HTML and plain text versions, then call `scripts/copy-slack-rich-text.ts` to place both formats on the clipboard. Tell the user it is ready to paste into Slack instead of asking them to copy Markdown.

## Link Formatting

- Rich Slack version:
  - Linear tickets: `<a href="https://linear.app/infilla/issue/INF-3410/...">INF-3410</a>`
  - GitHub PRs: `<a href="https://github.com/Infilla/infilla-app/pull/2843">PR #2843</a>`
  - Inline code: `<code>console.error</code>`
- Plain fallback:
  - Linear tickets: `INF-3410: https://linear.app/infilla/issue/INF-3410/...`
  - GitHub PRs: `PR #2843: https://github.com/Infilla/infilla-app/pull/2843`
  - Inline code remains readable as plain text, e.g. `console.error`.
- When useful, include both ticket and PR links: `<a href="...">INF-3410</a> / <a href="...">PR #2845</a>`.
- For narrative Linear mentions, link descriptive context: `<a href="https://linear.app/infilla/issue/INF-123/...">building the sync engine</a>`. Reserve ticket-number-only links like `INF-123` for review lists, explicit asks, or compact references.
- Keep link text compact; avoid pasting bare URLs in the standup body.
- Do not emit Markdown links (`[label](url)`) or Slack API mrkdwn links (`<url|label>`) for the human-paste Slack message. Slack only hides pasted links when the clipboard contains rich HTML anchors.
- Keep each HTML anchor intact on one line so line wrapping does not split URLs inside `href` attributes.
- Do not link generic concepts or every repeated mention. Link the first mention of each relevant ticket/PR.

## Slack Clipboard Workflow

1. Draft the standup as two synchronized strings:
   - `html`: HTML escaped text with `<br>` or block elements for line breaks, real `<a href="...">label</a>` anchors, and inline code as `<code>...</code>`.
   - `plain`: readable plain text fallback with compact labels plus URLs where useful.
2. Write the strings to temporary files or pass a JSON payload to `scripts/copy-slack-rich-text.ts`.
3. Run the script from this skill directory:
   ```bash
   bun run scripts/copy-slack-rich-text.ts --html /tmp/standup.html --plain /tmp/standup.txt
   ```
4. Confirm the script returns `{"ok":true,...}`. Then tell Harris the Slack-ready rich text is on the clipboard and can be pasted directly into Slack.

## Useful Heuristics

- If multiple PRs are open and reviewDecision is `REVIEW_REQUIRED`, inspect them before asking for reviews so the ask distinguishes first review from re-review.
- If a PR has failing checks, mention the specific failing check only if it affects mergeability.
- If an issue is delegated to Devin or another agent, mention it only when it changes ownership, risk, or expected timing.
- If Linear and GitHub disagree, prefer GitHub for PR shipped/in-review status and Linear for roadmap/cycle context.
- Avoid overclaiming shipped work: only call it shipped if the PR is merged or Linear issue is completed.
