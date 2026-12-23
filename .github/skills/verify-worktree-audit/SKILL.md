---
name: verify-worktree-audit
description: "Verify deletion-safety invariants of copilot/scripts/worktree-audit.mjs across an exhaustive worktree/PR/session state matrix and seeded randomized inputs. Use when changing copilot/scripts/worktree-audit.mjs, pstack/skills/poteto-mode/scripts/worktree-audit.mjs, or worktree cleanup rules."
---

# Verify `worktree-audit.mjs`

`worktree-audit.mjs` classifies git worktrees before deletion in the Worktree Cleanup playbook. Because cleanup relies on those buckets without a code-review gate, misclassifying an active or dirty worktree as `safe` can destroy uncommitted work, active subagent checkouts, or open-PR branches.

## Covered code

- **Covered files:**
  - `copilot/scripts/worktree-audit.mjs` (source overlay)
  - `pstack/skills/poteto-mode/scripts/worktree-audit.mjs` (compiled plugin copy checked for byte parity)
- **Covered functions and logic:** CLI option/base-ref resolution (`-b`, `origin/HEAD`), `run`, `git`, `normalizePath`, `dirSizeBytes`, `loadPrs` (`az` + `gh` parsing and `rankState`/`sortPrs`), session path matching, and bucket precedence for readable worktrees (`hold-wip` > `hold-open-pr` > `verify-recent-chat` > `hold-untracked` > `safe` > `review`).
- **Baseline:** commit `d8d745d`, the last one that changed the covered files. If `git log d8d745d.. -- <covered files>` lists a newer commit, confirm that the properties below still describe the code, run the check against the actual overlay and generated copy, and move this commit forward.

## Why this tool

JavaScript / Node.js has no built-in static SMT or formal verifier in this zero-dependency repository, and the highest-risk failures here come from real filesystem paths, `git status --porcelain` whitespace trimming, JSON/YAML backslash escaping, and `az`/`gh` PR sorting rather than concurrency interleaving. Instead of a hand model that can drift from OS behavior, [`scripts/verify-worktree-audit.mjs`](scripts/verify-worktree-audit.mjs) drives the **real** `copilot/scripts/worktree-audit.mjs` CLI directly across temporary git repos, `COPILOT_HOME` session trees, and deterministic `az`/`gh` stubs using only Node.js and `git`.

## Properties checked

1. **P1 (`hold-wip-dominates`)**
   - *Property:* Any non-main worktree with tracked uncommitted edits (`M`, `A`, `D`, `R`, `U`, including unstaged `' M file'`) must be classified `hold-wip`, regardless of merge, PR, or session state.
   - *Harm:* Dropping `hold-wip` lets cleanup permanently delete uncommitted tracked changes that exist in no commit or remote.
2. **P2 (`hold-open-pr-dominates`)**
   - *Property:* Any clean or `scratch:N` worktree whose branch has an `open` (`active` on ADO, `OPEN` on GitHub) or `draft` (`active && isDraft` on ADO) PR must be classified `hold-open-pr`, even when older `completed`, `merged`, `closed`, or `abandoned` PRs exist in any order.
   - *Harm:* Letting an older closed/merged PR shadow an active PR causes cleanup to drop an in-flight PR worktree.
3. **P3 (`verify-recent-chat-detects-sessions`)**
   - *Property:* Any clean or `scratch:N` worktree without an open/draft PR referenced within 4 days in `workspace.yaml` or `events.jsonl` (including Windows JSON-escaped `C:\\...`, forward slashes, and mixed path case) must be classified `verify-recent-chat`.
   - *Harm:* Missing a session reference causes cleanup to treat an active background subagent worktree as `safe` and delete it.
4. **P4 (`no-prefix-bleed`)**
   - *Property:* A recent session referencing `<wt>-sibling` must not match `<wt>`.
   - *Harm:* Prefix bleed misattributes active sessions to unrelated worktrees.
5. **P5 (`unmerged-without-pr-never-safe`)**
   - *Property:* Any worktree whose `HEAD` is not an ancestor of `base` (`MERGED = no`) and has no matching PR (`PR = -`), including detached HEADs, must never be classified `safe`.
   - *Harm:* Marking unmerged commits without a PR as `safe` allows unreviewed commit loss during cleanup.
6. **P6 (`structural-and-readonly-safety`)**
   - *Property:* The main worktree never appears in candidate rows; rows sort by descending size; `-b <base>` overrides `origin/HEAD`; audit execution leaves working files and `COPILOT_HOME` unmodified; and the published script matches the source. When the review host is unknown or its CLI fails, even a clean merged checkout reports `PR = ?` and `review`.
   - *Harm:* Mutating state or emitting the main worktree violates the read-only contract and risks the primary checkout.
7. **P7 (`hold-untracked-files`)**
   - *Property:* An untracked-only worktree with no open PR or recent session must be `hold-untracked`, even if merged and even if Git is configured to hide untracked files. P2 and P3 still take precedence when applicable.
   - *Harm:* An untracked file may be the only copy of new work.

## How to run

Run from the repository root (takes ~45s on Windows; requires `node`, `git`, and on Windows `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe` for the `gh.exe` stub):

```powershell
node .github/skills/verify-worktree-audit/scripts/verify-worktree-audit.mjs
```

Options:
- `--trials N` (default `3`): number of 6-worktree randomized trials after the exhaustive matrices (`--trials 0` runs only the matrices in ~20s).
- `--seed N|random` (default `20261130`): deterministic RNG seed for randomized trials.
- `--target PATH`: test a different `worktree-audit.mjs` path (for example inside a worktree or scratch copy).

## Regression cases

P3 guards against marking an active worktree `safe` when Windows separators are escaped in JSON or quoted YAML. P7 rejects `safe` for a merged worktree containing an untracked file. Keep those cases in the Windows pipeline. After changing the overlay, run `node scripts/sync.mjs` so the installed copy is tested for parity.

## Distinguishing real bugs from harness errors

- A **real bug** prints `FAIL` for a property with a counterexample naming the scenario, input state, and unexpected `bucket` / `LAST_CHAT` / `PR`. Replay it in a temporary worktree and `COPILOT_HOME` to confirm.
- A **harness/environment error** prevents the matrix from running (for example a missing compiler for the GitHub CLI stub or a Git configuration failure).
- When an intentional change alters a rule (for example changing which PR states count as safe, or changing the 4-day recent window), update `expectedBucket` / cases in `scripts/verify-worktree-audit.mjs`, verify the updated check catches a scratch break of the new rule, and update this skill's **Properties checked** and **Scope**.

## Scope, bounds, and what is NOT covered

- **Bounded inputs:** 24 deterministic ADO worktree cases + 4 deterministic GitHub cases + 3 seeded 6-worktree randomized trials by default (expand with `--trials`).
- **Stubbed network CLIs:** `az` and `gh` responses are local stubs matching the JSON fields read by `loadPrs()` (`pullRequestId`, `status`, `isDraft`, `sourceRefName`, `number`, `state`, `headRefName`); real Azure DevOps / GitHub API auth and pagination past `--top 1000` / `--limit 1000` are not tested.
- **Inherited bounds & assumptions:** Accepts `worktree-audit.mjs`'s 45-day `events.jsonl` scan cutoff, 32 MiB `events.jsonl` file size limit, and treatment of `closed`/`abandoned` PRs (`pr !== "-"`) as `safe` when clean and inactive. Matrix worktrees have readable Git metadata; a failed status check must not authorize deletion.
- **Outside scope:** `copilot/scripts/log.mjs`, `scripts/sync.mjs`, and `scripts/verify.mjs`.
