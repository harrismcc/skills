---
name: fix-pr-comments
description: "Batch-resolve unresolved PR review comments with parallel fix/verify subagents. Use when the user wants to resolve, fix, or address all outstanding review comments on a GitHub PR."
---

# Fix PR Comments

Batch-resolve all unresolved PR review comments. Fetches threads, deduplicates, parallelizes fixes via subagents, verifies each fix, commits, pushes, and resolves GitHub threads.

```mermaid
flowchart LR
    Start(["Start"]) --> DetectPR["Detect PR\n(branch or user input)"]
    DetectPR --> DirtyCheck{"Working tree\nclean?"}
    DirtyCheck -- No --> Abort(["Abort"])
    DirtyCheck -- Yes --> Explore["Explore PR intent\n(diff, description,\nLinear ticket, context)"]
    Explore --> Fetch["Fetch unresolved\nreview threads\n(gh GraphQL API)"]
    Fetch --> Dedupe["Dedupe logically\nidentical comments"]
    Dedupe --> Conflicts{"Any comments\nconflict?"}
    Conflicts -- Yes --> AskUser["Flag conflicts,\nask user to resolve"]
    AskUser --> Triage
    Conflicts -- No --> Triage["Dispatch\npr-comment-triager\n(category + severity +\nrationale + fix/skip rec)"]
    Triage --> SkipReview{"Any skip\nrecommendations?"}
    SkipReview -- Yes --> ConfirmSkip["Ask user per-comment:\ndon't fix + reply\nor fix it"]
    ConfirmSkip --> GenVerify
    SkipReview -- No --> GenVerify["Generate verification\nsteps for non-skipped\ncomments"]
    GenVerify --> WriteJSON["Write\n/tmp/pr-number/comments.json"]
    WriteJSON --> Parallelize["Group non-skipped\ncomments: parallel (different\nfiles) vs serial (same files)"]
    Parallelize --> DispatchFixer["Dispatch\npr-comment-fixer\nsubagent(s)"]
    DispatchFixer --> DispatchVerifier["Dispatch\npr-comment-verifier\nsubagents (parallel)"]
    DispatchVerifier --> Verified{"Fix verified?"}
    Verified -- Yes --> Commit["Verifier commits fix"]
    Commit --> UpdateJSON["Update comments.json\naddressed + isVerified"]
    UpdateJSON --> MoreComments{"More unresolved\ncomments?"}
    MoreComments -- Yes --> DispatchFixer
    MoreComments -- No --> Push["git push\n(all commits at once)"]
    Verified -- No --> RetryFixer["Dispatch new fixer\nwith verifier feedback"]
    RetryFixer --> DispatchVerifier
    Push --> ResolveThreads["Fixed: resolveReviewThread\nSkipped: post reply with\nskipReason (leave unresolved)"]
    ResolveThreads --> Done(["Done"])
```

## When to Use

- User asks to resolve, fix, or address PR review comments
- User asks to clear their PR review backlog
- User mentions unresolved review threads on a PR

## Prerequisites

- `gh` CLI installed and authenticated
- On a branch with an open PR (or user provides PR number/URL)
- Clean working tree (no uncommitted changes)

## Procedure

### Step 1: Detect PR and Check Working Tree

1. Detect the PR from the current branch:
   ```bash
   gh pr view --json number,url,headRefName
   ```
   If the user provided a PR number or URL, use that instead.

2. Check for a clean working tree:
   ```bash
   git status --porcelain
   ```
   If output is non-empty, **abort immediately** with a message:
   > "Working tree is dirty. Please commit or stash your changes before running this skill."

3. Store the PR number for use in subsequent steps.

### Step 2: Explore PR Intent Before Reading Comments

Before fetching review comments, build an independent understanding of what the PR is trying to accomplish. Do this first so later triage is not anchored by reviewer comments.

Gather and summarize:
- PR title, description, branch, and linked issues/tickets:
  ```bash
  gh pr view --json title,body,url,headRefName,baseRefName,closingIssuesReferences
  ```
- The PR diff and changed files:
  ```bash
  gh pr diff
  gh pr view --json files
  ```
- Relevant Linear ticket(s), if referenced in the PR title/body/branch/comments or `closingIssuesReferences`. Use available Linear tools when possible; otherwise use the issue URL or identifier surfaced by the PR.
- Local code context around the changed files, including nearby tests and existing patterns.

Create a short working intent summary that captures:
- The product/engineering goal of the PR
- The intended behavior and important constraints
- What the diff appears to change
- Any explicit scope boundaries from the PR or ticket
- Any risk areas where review comments should be evaluated carefully

Use this summary as context for deduplication, conflict detection, skeptical triage, fix decisions, and user questions. Do not treat the summary as final truth; update it if later evidence contradicts it.

### Step 3: Fetch Unresolved Review Threads

Fetch all unresolved review threads using the GitHub GraphQL API:

```bash
gh api graphql -f query='
{
  repository(owner: "OWNER", name: "REPO") {
    pullRequest(number: PR_NUMBER) {
      reviewThreads(first: 100) {
        nodes {
          id
          isResolved
          comments(first: 10) {
            nodes {
              body
              url
              path
              line
              author {
                login
              }
            }
          }
        }
      }
    }
  }
}
'
```

Extract the owner and repo from the current git remote:
```bash
gh repo view --json owner,name
```

Filter to only threads where `isResolved` is `false`.

For each unresolved thread, extract:
- Thread ID (the `id` field u2014 this is the GraphQL node ID like `PRRT_xxx`)
- Comment body text
- Comment URL (for `githubLinks`)
- File path and line number
- Author login

### Step 4: Deduplicate and Detect Conflicts

**Deduplication:** Review all unresolved comments and identify logically identical ones u2014 different reviewers asking for the same change. Merge these into a single entry with multiple `githubLinks` and `threadIds`. Use AI judgment: only merge comments that are truly asking for the same thing, not just comments on the same file/line.

**Conflict detection:** Identify comments that logically conflict u2014 e.g., Reviewer A wants approach X and Reviewer B wants approach Y for the same code. If conflicts exist:
1. Present the conflicting comments to the user
2. Ask the user to pick a direction for each conflict
3. Only proceed after the user resolves all conflicts

### Step 5: Triage Comments with a Skeptical Lens

Dispatch the `pr-comment-triager` agent (located at `agents/pr-comment-triager.md` relative to the plugin root) **once** with the full deduplicated list and the PR intent summary from Step 2. The triager assesses each comment with a skeptical, evidence-based lens and returns a structured triage per comment.

The triager must not accept comments at face value. For each comment, compare the request against the PR intent, Linear ticket, changed code, surrounding code patterns, and actual risk. A comment should be recommended for `skip` when it is factually incorrect, already addressed, out of scope, conflicts with the ticket/PR intent, requests an undesirable design, would introduce unnecessary complexity, or is too ambiguous to implement safely without user/product input.

**Triager prompt template:**
```
Triage this batch of PR review comments.

PR: <title>
<optional PR description>

Independent PR intent summary:
<summary from Step 2, including Linear/ticket context and observed scope>

Comments (JSON):
<deduplicated array with id, text, filePath, githubLinks, threadIds>

Apply a skeptical, evidence-based lens. Do not assume reviewer comments are correct. For each comment return:
- category (BUG | BEHAVIOR | STYLE | ERROR_HANDLING | TESTS)
- severity (P0 | P1 | P2 | P3)
- rationale (short critical assessment grounded in PR intent, ticket context, diff, and code evidence)
- recommendation (fix | skip)
- skipReason (reply-ready text if skipping, else null)
- resolveWhenSkipped (true only if skipped thread should be resolved because it is duplicate, already fixed, superseded, or otherwise no longer actionable; false otherwise)

Return the JSON array only.
```

Merge the triager's output into each comment entry (match by `id`). Then handle skip recommendations:

1. Filter entries where `recommendation === "skip"`.
2. For each skip candidate, **present it to the user one at a time** using `AskUser` with a binary choice:
   - Include: comment text, file path, rationale, and the proposed reply (`skipReason`).
   - Include the PR/ticket/diff evidence that makes the comment invalid, irrelevant, out of scope, or a bad idea.
   - Include whether the triager recommends resolving the thread after the reply (`resolveWhenSkipped`) and why.
   - Options: `Don't fix - reply` / `Fix it`.
3. Apply the user's decision:
   - **Don't fix - reply** → set `skipped: true`, keep `skipReason`.
   - **Fix it** → set `skipped: false`, `recommendation: "fix"`, `skipReason: null`.

Non-skip comments pass through unchanged.

For skipped comments, also decide whether the thread should be resolved after replying. Set `resolveWhenSkipped: true` only when the comment is already fully addressed or no longer actionable (for example: duplicate of another fixed thread, already fixed in the current branch, superseded by nearby code, or factually invalid with clear evidence). Set `resolveWhenSkipped: false` when the reviewer should still confirm or respond (for example: subjective disagreement, scope disagreement, product/design decision, or ambiguous request).

### Step 6: Generate Verification Steps and Write comments.json

For each **non-skipped** comment, generate `verificationSteps` u2014 freeform markdown describing what must be true for the fix to be correct. These should be conceptual ("ensure null inputs are handled gracefully") not prescriptive ("run `npm test`"). The verifier decides how to check.

Write the data to `/tmp/<pr-number>/comments.json`:

```json
[
  {
    "id": 1,
    "text": "This function should handle null input",
    "githubLinks": [
      "https://github.com/org/repo/pull/123#discussion_r1234567"
    ],
    "threadIds": ["PRRT_abc123"],
    "filePath": "src/utils.ts",
    "category": "ERROR_HANDLING",
    "severity": "P1",
    "rationale": "Null input currently throws in the happy path; reviewer is correct and the fix is low-risk.",
    "recommendation": "fix",
    "skipped": false,
    "skipReason": null,
    "resolveWhenSkipped": false,
    "replyPosted": false,
    "addressed": false,
    "verificationSteps": "Ensure the function gracefully handles null/undefined input without throwing. Existing tests should still pass.",
    "isVerified": false
  }
]
```

Skipped entries have the same shape but with `skipped: true`, `skipReason` populated, `resolveWhenSkipped` set according to whether the thread is appropriate to close, and no `verificationSteps` (or `null`). They are not touched by fixers.

Create the `/tmp/<pr-number>/` directory first:
```bash
mkdir -p /tmp/<pr-number>
```

### Step 7: Group and Dispatch Fixers

**Only dispatch fixers for entries where `skipped !== true`.** Skipped entries are handled in Step 10.

Analyze `comments.json` to determine parallelization:
- **Different files**: Comments touching different files can be fixed in parallel
- **Same file**: Comments on the same file must be serialized (wait for full fix u2192 verify u2192 commit cycle before dispatching the next fixer for that file)

For each comment (or parallel batch), dispatch the `pr-comment-fixer` agent using the Task tool. Fixers do not receive `category` / `severity` / `rationale` — that metadata is not part of the fixer prompt.

**Fixer prompt template:**
```
Fix this PR review comment.

Review comment:
<comment text>

File: <file path>

Verification criteria:
<verification steps>

<if retry>
Previous fix attempt failed verification. Verifier feedback:
<verifier feedback>

Address the specific issues raised by the verifier.
</if retry>
```

Use the `pr-comment-fixer` agent (located at `agents/pr-comment-fixer.md` relative to the plugin root).

### Step 8: Verify and Commit

After each batch of fixers completes, dispatch `pr-comment-verifier` agents **in parallel** u2014 one per completed fix u2014 by issuing multiple Task tool calls in a single message. Verifiers for different comments are independent and must not be serialized.

**Verifier prompt template:**
```
Verify and commit this PR comment fix.

Original review comment:
<comment text>

Verification criteria:
<verification steps>

Fixer's change summary:
<fixer output summary>
```

Use the `pr-comment-verifier` agent (located at `agents/pr-comment-verifier.md` relative to the plugin root).

**Parallelization rules:**
- Dispatch all verifiers for a batch of completed fixes concurrently (multiple Task calls in one message).
- Same-file comments are already serialized at the fixer stage, so their verifiers are naturally dispatched in sequence as each fix completes u2014 but verifiers for different files always run in parallel.
- Each verifier commits independently; git handles concurrent commits on the same branch via sequential staging within each verifier subagent.

**Handle verifier results:**
- **Verified (committed):** Update `comments.json` u2014 set `addressed: true` and `isVerified: true` for that entry. Proceed to the next comment.
- **Not verified:** Dispatch a new fixer with the verifier's feedback appended to the prompt. There is no retry limit u2014 continue until the fix is verified or the user intervenes.

### Step 9: Push

After all **non-skipped** comments in `comments.json` have `addressed: true` and `isVerified: true`:

```bash
git push
```

Do NOT force push. If the push fails due to remote changes, pull and rebase first:
```bash
git pull --rebase && git push
```

### Step 10: Handle GitHub Threads

Two paths, based on the entry's disposition:

**A. Fixed comments** (`skipped: false`, `isVerified: true`)

Resolve all associated GitHub threads using the `resolveReviewThread` mutation:

```bash
gh api graphql -f query='
mutation {
  resolveReviewThread(input: { threadId: "THREAD_ID" }) {
    thread {
      isResolved
    }
  }
}
'
```

Iterate through all `threadIds` for each entry and resolve them one by one.

**B. Skipped comments** (`skipped: true`)

For each `threadId`, post the `skipReason` as a reply using `addPullRequestReviewThreadReply`. By default, the thread is **left unresolved** so the reviewer can respond and close it themselves.

```bash
gh api graphql -f query='
mutation {
  addPullRequestReviewThreadReply(input: {
    pullRequestReviewThreadId: "THREAD_ID",
    body: "SKIP_REASON"
  }) {
    comment {
      id
    }
  }
}
'
```

After posting, set `replyPosted: true` on the entry.

Exception: if `resolveWhenSkipped: true`, resolve the thread after posting the reply. This is appropriate when the skip reason explains that the comment is a duplicate, already fixed, superseded, or otherwise fully addressed/no longer actionable. Use the same `resolveReviewThread` mutation as fixed comments, then set `addressed: true` for that entry.

**IMPORTANT:** For fixed comments, only use `resolveReviewThread` — no comments, no reactions, no replies. For skipped comments, post exactly one reply per thread; additionally resolve only when `resolveWhenSkipped: true`. No other mutations are allowed.

### Step 11: Report

Output a summary:
- Total comments found
- Category and severity breakdown
- Comments fixed (with brief descriptions)
- Comments skipped (with rationale and confirmation that a reply was posted)
- Skipped comments whose threads were resolved because they were duplicates, already fixed, superseded, or otherwise no longer actionable
- Comments that required retries (and how many)
- Any comments that remain unresolved (and why)
- Link to the PR

## Idempotency

This workflow is idempotent:
- It always fetches fresh unresolved threads from GitHub at startup
- Already-resolved threads don't appear in the fetch
- If `/tmp/<pr-number>/comments.json` exists from a prior run, it is replaced with the fresh fetch
- Thread resolution happens via mutation only after push succeeds
- Re-running after a partial completion picks up only the remaining unresolved comments

## Git Safety

- Works only on the PR head branch
- Aborts if working tree is dirty at startup
- Each verified fix gets its own commit
- All commits pushed at the end in one push
- No force pushes
- No branch switching

## Gotchas

- Do not proceed if the working tree is dirty. Always check first.
- Do not fetch or read PR comments before independently exploring PR intent, diff, Linear ticket context, and local code context.
- Do not skip the deduplication step, even if there's only one reviewer.
- Do not merge comments that are on the same file/line but about different issues.
- Do not skip the skeptical triage step. Every comment must be evaluated against PR intent, ticket context, diff evidence, and local code context before fixing.
- Do not auto-skip a comment without explicit user approval. Present each skip candidate one at a time with reasoning and the proposed reply.
- Do not pass triage metadata (category, severity, rationale) into fixer prompts. It is metadata only.
- Do not dispatch fixers for entries where `skipped === true`.
- Do not let fixers commit. Only verifiers commit.
- Do not push until all non-skipped comments are addressed.
- For fixed comments, only use `resolveReviewThread`. No comments, no reactions.
- For skipped comments, post exactly one reply per thread using `addPullRequestReviewThreadReply` and do NOT resolve the thread.
- For same-file comments, do not dispatch a second fixer until the first fixer's changes are verified and committed.
- If `gh api graphql` fails for thread resolution or reply, report the error but do not fall back to any other mechanism.
