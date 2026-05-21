---
name: implement-with-worklog 
description: "Implement a provided spec file or ticket. Provides instructions for tracking work in a WORKLOG.md file."
---

Implement the provided spec or ticket and while you do, keep a running WORKLOG.md file with decisions you had to make that weren't in the spec, things you had to change, tradeoffs you had to make or anything else I should know.

You should never delete or modify entries from WORKLOG.md, but you can group related decisions or denote that you changed your mind about a decision later.

Commit implementation changes regularly whenever a reasonable chunk of work is complete or before switching focus to a different task. These commits save progress and trigger pre-commit checks that validate the work incrementally.

Before each commit:
- Update WORKLOG.md with any relevant decisions, tradeoffs, or changes in direction.
- Review `git status` and `git diff --cached` to confirm only intended implementation files are included.
- Do not stage WORKLOG.md. The WORKLOG.md file should not be committed to git.
