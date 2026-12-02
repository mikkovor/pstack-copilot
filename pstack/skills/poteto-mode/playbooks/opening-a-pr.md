### Opening a PR

Invoked at the end of every other playbook.

Work from a git worktree off trunk (following repo branch conventions such as `feature/` or `release/`), and keep unrelated work out of it. Rebase into small, landable commits. Strip branch-diff slop (unneeded comments, abnormal defensive checks, `any` casts, avoidable nesting) before commit.

Title: `type(scope): subject`, naming a real symbol when one carries the change. Body: a one-minute briefing under 40 lines with these `##` headings in order, dropping empty ones: `## Why`, `## What changed`, `## Scope`, `## Tradeoffs` (only rejected alternatives a reviewer would otherwise ask about), `## Blast Radius`, `## Verification`.

Stack follow-ups by base branch. Open PRs ready (never draft): use `az repos pr create` on Azure DevOps or `gh pr create` without `--draft` on GitHub. Opening a PR does not start a babysit.
