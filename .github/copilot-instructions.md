# Maintaining the pstack port

Write documentation, prompts, and user-facing messages in English. General playbooks should use the target repository's tools and conventions; keep technology-specific guidance in the skills or helpers that need it.

`pstack/` is the generated, installable plugin. Edit skill, agent, and guide adaptations in `scripts/sync.mjs` and runtime helpers in `copilot/scripts/`. Run `node scripts/sync.mjs`, then `node scripts/sync.mjs --check`. Deliver the source changes and the generated package together. Use `--update` only when intentionally changing the `UPSTREAM` revision.

After changing parallel worktrees or cleanup rules, run the regression tests listed in the [checks workflow](workflows/checks.yml). Test cleanup only in disposable Git repositories, never on a user's worktrees. When you change that workflow's commands, change [`azure-pipelines.yml`](../azure-pipelines.yml) to match.
