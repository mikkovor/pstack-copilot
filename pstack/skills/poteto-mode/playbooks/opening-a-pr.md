### Opening a PR

Invoked at the end of every other playbook.

Work from a git worktree off trunk, follow the repository's branch conventions, and keep unrelated work out. Rebase into small, landable commits and remove unnecessary changes before committing.

Title: `type(scope): subject`, naming a real symbol when one carries the change. Body: a one-minute briefing under 40 lines with these `##` headings in order, dropping empty ones: `## Why`, `## What changed`, `## Scope`, `## Tradeoffs` (only rejected alternatives a reviewer would otherwise ask about), `## Blast Radius`, `## Verification`.

Stack follow-ups by base branch. Use the review host's configured tool to open a ready pull or merge request. If no review host is configured, report the branch and base instead of claiming a request was opened. Opening a request does not start a babysit.
