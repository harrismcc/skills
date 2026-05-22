---
name: bug-fix-loop
description: Runs a strict failing-evidence-first bug fix loop with isolated verifier and worker subagents. Use when the user asks to fix, debug, investigate, or resolve a bug and the task needs a bounded reproduce-fix-validate workflow.
---

# Bug Fix Loop

## Quick Start

1. Research the relevant code before forming a hypothesis.
2. Track the loop state in your own context: status, iteration, hypothesis, evidence, fix, validation, decision.
3. Dispatch `worker` as verifier to produce failing evidence.
4. Dispatch `worker` as implementer with only the verified failure context.
5. Dispatch `worker` as verifier again to validate the updated code.
6. Decide `resolved`, `retry`, `blocked`, or `invalid`.

## Core Rules

1. The orchestrator is the only stateful actor.
2. Verifier and worker never communicate directly.
3. No implementation starts without failing evidence.
4. Every retry must change the hypothesis, reproduction strategy, worker instructions, or validation scope.
5. No commit happens without post-fix verification.
6. Maintain the iteration history in the orchestrator context.

## Workflow

### 1. Diagnose

- Inspect the bug report, nearby code, relevant tests, and likely execution path.
- Form one concrete root-cause hypothesis.
- Start iteration 1 in context with:
  - bug statement
  - status: `diagnosing`
  - codebase findings
  - hypothesis
  - reproduction plan

### 2. Reproduce

- Dispatch the `worker` droid in verifier mode.
- Use `references/verifier-prompt.md`.
- Ask for a failing test or explicit reproduction steps, commands run, observed output, and why the evidence matches the bug.
- Allow targeted test-harness changes when needed.
- If reproduction fails, require at least one deeper attempt against adjacent code paths, related tests, or improved harness setup before blocking.

### 3. Fix

- Dispatch the `worker` droid in worker mode.
- Use `references/worker-prompt.md`.
- Pass only the verified failing evidence, relevant scope, and constraints.
- Request the narrowest fix that addresses the evidence.

### 4. Validate

- Dispatch the `worker` droid in verifier mode on the updated codebase.
- Rerun the original failing test or reproduction.
- Run additional validation appropriate for the touched area.
- Accept the fix after verifier output confirms the failure is resolved.

### 5. Decide

- `resolved`: failing evidence came first, fix is minimal, validation passed.
- `retry`: new evidence supports a changed hypothesis, strategy, instructions, or validation scope.
- `blocked`: reasonable reproduction attempts failed, retry budget is exhausted, or unresolved regressions remain.
- `invalid`: report is not a bug, expected behavior is too ambiguous, or required dependencies are unavailable.

Default retry budget: 10 iterations.

## Iteration Record

Keep each iteration together in context using this shape:

```text
# Iteration 01
## Codebase Research
## Hypothesis
## Why This Hypothesis
## Reproduction Plan
## Failing Evidence
## Fix Attempt
## Validation
## Decision
Confirmed | Rejected | Partial | Blocked | Resolved
## Next Change
```

Preserve failed iterations so retries can build on what changed.

## Final Output

Return a concise summary containing:

- bug statement
- final hypothesis
- iteration count
- validation result
- final state: `resolved`, `blocked`, or `invalid`

If the user also asked for a commit, only create it after successful validation and after completing the repository's required checks.
