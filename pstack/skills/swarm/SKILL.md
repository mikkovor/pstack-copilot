---
name: swarm
description: "Fan out N parallel workers, drain them, and return one report. Use for /swarm, 'swarm this', or parallel coverage, races, gauntlets, and exploration."
disable-model-invocation: true
---

# Swarm

## Start

Open a `todos` table (`sql` tool) with one entry per phase before launching anything.

1. Frame
2. Fan out
3. Aggregate
4. Report

## Phase A: Frame

1. State the done predicate and the artifact or report the swarm must return.
2. Choose the shape. Partition into slices, race N workers on identical briefs, or mix both. For a race or mixed shape, declare `first pass`, `rank all`, or `best-of` before spawning.
3. Pick the worker model from the `swarm workers` line in `<copilot-home>/instructions/pstack-models.instructions.md` (`COPILOT_HOME` if set, otherwise `~/.copilot`) (default `claude-opus-5.5` with `reasoning_effort: "high"`). For `auto` or `inherit-parent`, omit `model` and `reasoning_effort`. If `task` rejects a model/effort, fall back to the default or closest valid option in the `task` schema and say so. For a model race, name each arm's model and effort up front.
4. Give each worker its own writable output when it writes. When workers verify or measure commits, each brief names the exact SHAs. A measurement brief also names the method (sample count, what one sample is, order). The worker records both in its result.

## Phase B: Fan out

Before spawning any editing or building worker, give it a new branch and checkout with `git worktree add -b <worker-branch> <path> <base-branch>`. Choose an unused branch and directory for each worker and pass the absolute checkout path in its brief. Skip worktrees for pure read-only slices. Follow the local Windows port/DB/build isolation rules in the [poteto-mode](../poteto-mode/SKILL.md) skill.

Spawn all N workers in one message with `agent_type: "general-purpose"`, `mode: "background"`, and the step 3 `model` + `reasoning_effort` (omitted for `auto` or `inherit-parent`).

Every brief stands alone. Include the goal, scope, exact slice or race arm, how to verify, and what to report. Reports use `PASS`, `ISSUES`, or `BLOCKED` with evidence. A worker that can prove a defect reports `ISSUES` and lists every issue it can prove, not only the first.

If a worker drops out, proceed with N-1 and note it.

## Phase C: Aggregate

Read the terminal results. Drop a result that does not record the SHAs and method its brief names, and respawn that worker once. After a second miss, record a gap. A gap does not count as a pass. For coverage, every required slice needs a result. For a race, apply the selection rule declared up front. Use first pass, rank all, or best-of. Do not paste raw worker dumps.

## Phase D: Report

Return one consolidated in-chat report with a result table, issue one-liners, gaps or dropouts, and the race rule when used.
