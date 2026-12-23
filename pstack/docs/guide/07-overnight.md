# Run work while you sleep

This is the payoff for everything before it. An agent you can trust to verify its own work is an agent you can leave alone with a hard task. What makes that safe isn't hope. It's a checkable finish condition, an isolated local git worktree, and a decision log you audit in the morning.

![She waves goodnight from the door while robots keep the factory running, one updating a DECISION LOG wall board under a BUILD LOOP ACTIVE sign.](./images/overnight.jpg)

## Earn the trust before the loop

A loop you don't trust just produces unchecked work faster, and the mess compounds with every iteration. Before you leave one running, check that it has earned it:

- You've done the task once by hand, or watched an agent do it, so you know what good looks like.
- The agent has the tools and signals you'd use yourself: the verification skill, the profiler, the logs.
- Every stage proves its work and can stop the line when the work misses the bar.
- You've read a few transcripts and turned the repeated failures into tools, skills, or checks.

Make the loop autonomous only after all four hold. Until then, run it while you watch.

## The overnight contract

A good handoff has permissions, the goal, the finish condition, and an escape hatch. It takes three steps. First, turn on Copilot's autopilot mode:

```text
/autopilot on
```

Copilot asks what the run may do without you. [Choose its permissions](#choose-its-permissions) explains the options. Second, send the prompt. It doesn't need to be long:

```text
/pstack:poteto-mode im going to bed. migrate every caller to the new parser in a fresh worktree off <base>.
done means zero old callers, all parser fixtures pass, old api deleted.
keep a decision log. don't ask me before committing.
if you're truly stuck after a few hours, stop and write up why.
```

Third, while the agent works on that, give autopilot the finish condition:

```text
/autopilot finish the run above. done means zero old callers, all parser fixtures pass, old api deleted. --max-ai-credits <limit>
```

Walk through what each line buys you:

- `/autopilot on` comes first, so that no approval prompt opens later. An open approval prompt swallows whatever you type next, including the third step.
- "im going to bed" is a session override. The agent stops asking and keeps going.
- "done means..." turns the goal into checks every iteration can run.
- "fresh worktree off `<base>`" keeps the run from colliding with anything else you have open.
- "don't ask me before committing" stops the agent from asking. It doesn't approve any tool call. Only the permissions do that.
- The escape hatch lets it stop at a genuine dead end and write up why, which beats eight hours of creative goal reinterpretation.
- The last `/autopilot` keeps the run going. Copilot repeats the finish condition to the agent until the agent reports that it's met. Without one, autopilot stops after five automatic continuations by default.
- `--max-ai-credits` is optional. At the limit, autopilot pauses and waits for you. One credit is $0.01.

Keep the skill out of the `/autopilot` line, because Copilot ignores a skill named there. Start from an interactive session, because `copilot -p` sends `/pstack:poteto-mode` as plain text and no playbook loads. In the Copilot app, choose **Autopilot** and the tool permissions below the prompt field, then send the prompt.

Because you'll review this work after stepping away, `/poteto-mode` routes it through [`/figure-it-out`](../../skills/figure-it-out/SKILL.md), which designs the run's phases before any code and wires in the decision log.

To stop a run on purpose, tell the agent to pause, or that you're about to go offline or close Copilot CLI. The [Pause safely playbook](../../skills/poteto-mode/playbooks/pause-safely.md) finishes or backs out of the current step, commits a work-in-progress checkpoint, and writes a resume note. A fresh chat picks the work up from that note through the Session pickup playbook. Saying "keep going" never triggers a pause.

### Choose its permissions

In autopilot, Copilot denies each tool request that it would otherwise ask you about. The prompt can't change that, so decide before you leave:

| Choice | What happens | Choose it when |
|---|---|---|
| Allow All | Every request is approved, so nothing stops the run. If the option mentions the sandbox, it also turns the sandbox off. | A bad command can't do lasting harm, for example in a container or VM with limited credentials. |
| Assisted Permissions | An AI reviews each request, approves what it judges safe, and denies the rest. It can be wrong, so it isn't a security boundary. | You want most of the work to go through without approving everything. |
| Manual Approval | Copilot approves read-only commands and what your allow rules cover, and denies the rest. | You started Copilot with an `--allow-tool` rule for each command the run needs. |

Copilot's own dialog recommends Allow All, because nothing gets denied. If you aren't sure, choose Assisted Permissions. To rule a command out whatever you choose, start Copilot with a deny rule, which beats even Allow All:

```text
copilot --deny-tool='shell(git push)'
```

### When the run has to wait

Autopilot keeps the work itself going, so it needs no timer. When the run waits for something outside the session, such as CI or a merge, the [Autonomous run playbook](../../skills/poteto-mode/playbooks/autonomous-run.md) has the agent start a background command that ends when the event happens, and Copilot wakes the agent then. For a recurring check of your own, use `/every`, as in `/every 30m check whether the release branch is green`. If your CLI doesn't offer `/every`, turn on experimental mode with `/settings experimental on`.

The computer has to stay awake the whole time. `/keep-alive on` keeps it from sleeping while the session is open.

## What the loop does all night

```mermaid
flowchart TD
    A[Check the finish condition] --> B[Make the smallest justified change]
    B --> C[Verify against the real artifact]
    C --> D{Progress?}
    D -->|Yes| E[Commit]
    D -->|No| F[Discard]
    E --> G[Log one decision row]
    F --> G
    G --> A
```

One change, one check, one log row, every iteration. Changes that didn't help get discarded, not left to ride. A plateau means pivot, not stop, and the finish condition never quietly relaxes to declare victory.

## The morning audit

[`/show-me-your-work`](../../skills/show-me-your-work/SKILL.md) is what makes the run reviewable. Each row records the time, phase, decision, reason, an evidence pointer, and the result, in a TSV at `decisions.tsv` (or `.audit/<task-slug>.tsv` when several runs share a directory). It stays local by default. Commit it when the work is ambitious enough that a reviewer needs the trail to trust the result.

When you're back, ask for the run in review form:

```text
/show-me-your-work catch me up on what you did last night
```

Before the skill hands back its summary, it spawns a reviewer on a different model family to read the trail and the transcript, and the reply ends with an Attention section listing what deserves your scrutiny. Read that section first, then the log rows it points at. You're auditing decisions, not re-reading the whole night.

For a quick status instead of an audit, run [`/ketchup`](../../skills/ketchup/SKILL.md) in the chat that ran the work. It reads only, and tells you in plain words what changed since your last message, with the screenshots and small diagrams the work produced. Then it lists each call waiting on you, such as a merge, an approval, or a choice between options, with its pick, the evidence, and the risk, so you can decide from the reply alone.

## When the night holds a queue, not a task

The contract above drives one task to one finish condition. Some nights hold more, a queue of independent changes or a whole program. Two playbooks and one skill scale the same trust up. Start each of them in the same three steps. Despite their names, the two Autopilot playbooks don't turn on Copilot's autopilot mode.

[Autopilot-full](../../skills/poteto-mode/playbooks/autopilot-full.md) runs a queue of independent PRs to merged. Each PR gets one owner agent that carries it from build through merge, and no owner merges on its own verdict. A swarm of fresh verifiers checks the owner's code-ready head. A later rebase or minor fix gets one fresh verifier, and only new behavior or a large new diff calls the full swarm again. Only a clean verdict on the patch that merges authorizes the merge:

```text
/poteto-mode full autopilot on this queue. each item is independent. i want them merged by morning.
```

[Autopilot-stack](../../skills/poteto-mode/playbooks/autopilot-stack.md) is Autopilot-full without the merge. You wake up to verified PRs, each with its verdict, and you review and land them yourself. A PR stacks only on a PR it builds on. Pick it over Autopilot-full when you want your own eyes on the work before anything merges:

```text
/poteto-mode autopilot these five changes, but don't merge. i'll land them in the morning.
```

A whole program, such as a migration across many packages, has no playbook of its own. `/poteto-mode` routes large or cross-cutting work to [`/figure-it-out`](../../skills/figure-it-out/SKILL.md), which designs one rigorous run for it:

```text
/poteto-mode migrate every package to the new store. own it until each one is converted and merged. i'll check in twice a day.
```

## Run multiple workstreams in parallel

You can run separate Copilot CLI sessions in dedicated local git worktrees (one coordinator per body of work such as a feature, migration, or tech-debt cleanup). Start prompts with `/pstack:poteto-mode`; each subagent it spawns reads [`worker.md`](../../skills/poteto-mode/worker.md) first, decides reversible calls without blocking you, and opens PRs ready for review.

One prompt can carry a whole refactor from research through execution:

```text
/pstack:poteto-mode refactor this repo so its architecture is more agent friendly. use /correct and /architect on past commits and review comments to find the mistakes agents make most here. use /recall for context from past sessions. answer open questions with prototypes instead of asking me. come back with a plan backed by real data. once i approve it, run it with autopilot-stack or autopilot-full, and ask me which.
```

**Pitfall:** a duration is not a finish condition. "work on this for 4 hours" gives the agent nothing to check, and you'll wake up to four hours of motion instead of a result. Give `/autopilot` a predicate that can pass or fail.

Next: [Steer with principle names](./08-principles.md).
