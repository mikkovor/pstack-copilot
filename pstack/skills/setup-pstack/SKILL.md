---
name: setup-pstack
description: Configure which models pstack uses per role and at what reasoning budget. Detects your available models and writes an always-applied rule that overrides the skill defaults. Use for /setup-pstack, "configure pstack models", "pstack budget", or changing pstack's model choices.
---

# Setup pstack

Write `<copilot-home>/instructions/pstack-models.instructions.md` (`COPILOT_HOME` if set, otherwise `~/.copilot`) in the active profile. Resolve the profile directory once before reading or writing, and create its `instructions` directory if needed. Copilot CLI loads these model and reasoning choices in new sessions.

## Steps

### 1. Detect available models

Inspect the `model` and `reasoning_effort` values in the `task` tool schema in this session. Each entry is written as `<model> <effort>`, such as `claude-opus-5.5 xhigh`. Only use `xhigh` for models that support it in the schema. If you cannot inspect the `task` schema, ask the user which models they have access to. The aliases `inherit-parent` and `auto` are always valid (both omit `model` and `reasoning_effort` on `task`, so `/subagents` settings or the parent session model applies).

### 2. Load current state

The default role-to-model mapping is shown in step 5 below. If `<copilot-home>/instructions/pstack-models.instructions.md` already exists, read it and treat its `# budget` line and role values as the current choices. Otherwise start from the defaults in step 5. Drop any line whose role is not in step 5.

### 3. Budget, map, and confirm

**(a) Ask for a budget.** Use `ask_user` with an `enum` field (when `ask_user` is unavailable, as in `-p` mode, pick the default and say which one you picked). Offer these three options with these exact labels, and name the current budget when the rule records one. With no rule, say that `large` matches the skill defaults.

- `large — xhigh reasoning`
- `medium — high reasoning`
- `small — medium reasoning`

**(b) Apply it.** Build the working table from the skill defaults (using the newest `gpt-*` model for the third panel seat, e.g. `gpt-6.2-sol high`), and on a re-run keep any role the user customized by model family, list, or alias (`inherit-parent`, `auto`). Each role has a target effort moved by the budget: `large` keeps the default's effort, `medium` lowers it one step, and `small` lowers it two steps on `xhigh > high > medium > low` (clamped at `low`, never above `xhigh`). Update the effort token (last token) of every real `<model> <effort>` entry to the target effort, or the highest effort supported by that model at or below target. `inherit-parent` and `auto` do not change.

**(c) Show the roles and confirm.** Show every role with its `<model> <effort>`, marking any model unavailable in the `task` schema as needing a choice. Where a role's model differs from its step 5 default, show that default beside it, because the line may pin an old default rather than the user's choice. Ask via `ask_user` whether to accept as-is or change specific roles, offering detected models at `xhigh` or below plus `inherit-parent` and `auto`. For panel roles (`arena runners`, `interrogate reviewers`), one subagent runs per comma-separated entry. `arena cross-judge pool` is an ordered fallback list; Arena runs one judge from a vendor different from the parent session's model (and skips `inherit-parent`/`auto`). `swarm workers` is the default model for every worker unless a race assigns one per arm.

### 4. Validate

Every `<model>` written must appear in the `task` tool schema with `<effort>` at `xhigh` or below. `inherit-parent` and `auto` always pass. If a chosen model or effort is unsupported, stop and ask again.

### 5. Write the instructions file

Write `<copilot-home>/instructions/pstack-models.instructions.md` with no YAML frontmatter, the `# defaults: 3` line, a `# budget` line, and one line per role. Overwrite the whole file so re-runs stay idempotent. Shape (using the newest available `gpt-*` model for the third panel seat):

```
# pstack model configuration. One line per role. Delete a line to fall back to the skill default.
# `inherit-parent` or `auto` as a value: omit `model` and `reasoning_effort` on `task` so `/subagents` or the parent model applies. Alias entries in a panel list still count toward its fan-out.
# defaults: 3
# budget: large (xhigh)
feature, refactoring: claude-opus-5.5 xhigh
bug-fix: claude-opus-5.5 xhigh
perf-issue: claude-opus-5.5 xhigh
hillclimb: claude-opus-5.5 xhigh
judgment and prose: claude-opus-5.5 xhigh
arena runners: gpt-6.2-sol high, claude-opus-5.5 high, gemini-4-neon xhigh
arena cross-judge pool: claude-opus-5.5 high, gemini-4-neon xhigh
swarm workers: claude-opus-5.5 high
interrogate reviewers: gpt-6.2-sol high, claude-opus-5.5 high, gemini-4-neon xhigh
```

### 6. Confirm

Tell the user the rule was written and that it applies to new sessions. Re-running this skill updates it.

### 7. Offer a verification skill (optional)

Check whether the project has a way to drive the real app for proof (a `verify-*` skill, or an existing harness). If not, offer once: "want a project-local verification skill, so agents can drive the app the way a user does and prove changes work? I can generate one with /create-verification-skill." On yes, invoke [/create-verification-skill](../create-verification-skill/SKILL.md) (resolves wherever pstack is installed: workspace, user, or plugin). On no, move on without pushing.

### 8. Offer a formal verification skill (optional)

Check whether the project already has a formal verification skill (a project skill that runs a model checker, a proof, or another verifier against the code). If not, offer once: "want a formal verification skill, so agents can prove a key property of your code holds in every case in scope, not only the cases tests reach? I can generate one with /create-formal-verification-skill." On yes, invoke [/create-formal-verification-skill](../create-formal-verification-skill/SKILL.md) (resolves wherever pstack is installed: workspace, user, or plugin). On no, move on without pushing.
