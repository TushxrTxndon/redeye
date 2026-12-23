# What Omega does in Redeye

**One red pull request is one run of an Omega workflow, and a kill does not make it start again.** These are the numbers of
[the night of 23 December 2026](../runs/20261222-224152-402f.log), eight hours with nobody at the keyboard:

| | In that night |
| --- | --- |
| Pull requests flown | 42 |
| Kills and restarts | 3, without a person |
| Finished steps that ran again after a restart | 0, confirmed by `npm run blackbox` |
| Steps started and finished | 406 and 403. The three without an end are the three that were killed |
| Times one role handed work to another | 91 |
| Times a refusal led back for another try | 5 |
| Written to GitHub | 13 pushes, 12 drafts, 9 comments, each with its row in the ledger |

The workflow has 20 steps, a model at two of them, a coding agent at one, and an edge that leads back when a repair is refused.
The night had 19: the step in which the project's formatter lays out tests came after it.

## Who hands what to whom

| From | To | What | Times |
| --- | --- | --- | --- |
| Inspector | Navigator | Failing tests to explain | 24 |
| Navigator | Mechanic | The likely cause | 21 |
| Mechanic | Inspector | A repair to prove | 14 |
| Inspector | Reviewer | A repair that passes the tests, to judge | 14 |
| Reviewer | Dispatcher | An honest repair to publish | 13 |
| Mechanic | Navigator | Refused by a rule: try again, with the reason | 3 |
| Dispatcher | Navigator | Refused by SonarQube: try again, with the reason | 2 |

The Navigator and the Reviewer think with a model. The Mechanic is Tirion, under Omega's supervisor. The Inspector and the
Dispatcher are plain code on purpose: whether a test passed is not a matter of opinion.

## Which part does what, and what breaks without it

| Omega | Where | Without it |
| --- | --- | --- |
| `defineWorkflow` with `workflowLoopEdge` | [crew.mjs](../src/crew.mjs) | A refused repair would be the end. The way back to the Navigator has a limit, so it cannot go round for ever |
| `AgentWorkflowRunner` with a checkpoint after every step | [durable.mjs](../src/durable.mjs) | A crash at step 17 would start again at step 1 and pay for Tirion twice |
| `FileOmegaDurableTaskJournalStore` | [durable.mjs](../src/durable.mjs) | Nobody could say which call had been made when the process died |
| `SubagentSupervisor` | [mechanic.mjs](../src/mechanic.mjs) | A Tirion that hangs would hold up the night, and one left over from a crash would go on editing |
| `createSqliteSideEffectLedger` | [effects.mjs](../src/effects.mjs) | A second push, draft or comment after a restart would not show |
| `evaluateSpendBudget`, `accrueSpend` | [budget.mjs](../src/budget.mjs) | One hard case could spend the money of the whole night |
| `SqliteVectorMemoryStore` | [lessons.mjs](../src/lessons.mjs) | The Navigator would not be offered what an earlier repair taught. We have not measured whether that helps |
| `InMemoryTraceSink` | [trace.mjs](../src/trace.mjs) | No [public trace](../runs/20261222-224152-402f-trace.jsonl), 2,564 lines without any text from a pull request |
| Workflow evals with the judge `output.exact` | [eval/](../eval) | "41 of 42 right" would be our word, not a [score](SCORECARD.md) |

## The kills, from the strongest proof to the weakest

[The watchman](../watchman) writes the planned times down first, then kills the process with SIGKILL and starts it again.
The runs below are never added up.

### Two kills while Tirion was writing, with everything real

In [the second run](EVIDENCE.md#the-second-run) nothing was a stand-in: GitHub, SonarQube, Tirion and publishing were real. Both kills hit
`mechanic-repair`, the step in which Tirion edits.

| | Pull request 38 | Pull request 41 |
| --- | --- | --- |
| Killed, UTC | 11:52:06.634 | 11:56:54.062 |
| First line in the log after it | 11:52:16.558, **10 seconds later** | 11:57:03.426, **9 seconds later** |
| Finished steps kept | 8 | 8 |
| Ran again | Only `mechanic-repair` | Only `mechanic-repair` |
| Tirion | The same session, resumed | The same session, resumed |
| How it ended | One draft, [63](https://github.com/TushxrTxndon/arrow-mirror/pull/63). It is [wrong](DRAFT-63.md): it cancels the author's change | Left to a person after three refused tries |

The whole run had 280 finished steps, and none was repeated after a restart: `npm run blackbox -- 20261223-112556-4bed --offline`.
Open [the watchman's record](../runs/20261223-112556-4bed-watchman.jsonl) beside [the log](../runs/20261223-112556-4bed.log).

### Two kills in the middle of real repairs

Before that, on the same afternoon from 13:29 to 14:05 IST, Redeye flew five pull requests of the night again on commit
[58ffc34](https://github.com/TushxrTxndon/redeye/commit/58ffc34). Publishing was switched off, so SonarQube was not asked. Nothing else was a stand-in.

| | |
| --- | --- |
| Kills | 2, both in `mechanic-repair`, in pull requests 7 and 8 ([the watchman's diary](../runs/20261223-075938-8668-watchman.jsonl)) |
| Back after | 2 min 25 s and 11 s ([the log](../runs/20261223-075938-8668.log)) |
| Finished steps | 62, none of them ran again after a restart (`npm run blackbox -- 20261223-075938-8668`) |
| Repairs | 7, 8, 29 and 48, each proven by its tests and approved by the Reviewer |
| Not repaired | 5. In the night Tirion repaired it; this time it changed nothing and said that the tests rule the change out |

A model does not decide the same way twice.

### Three kills in the night

The step that was cut off ran again, and the 33 pull requests that were done stayed done. One of the three, as it stands in the two logs:

    01:09:04.032  inspector-head  step-start     pr43
    01:09:05.028  watchman        killed         SIGKILL
    01:09:05.059  watchman        restarted
    01:09:30.352  tower           shift-resume   restarts 1
    01:09:32.554  inspector-head  step-start     pr43

**The weak point:** all three came within a minute and hit the same early step, not Tirion at work, because Redeye had been idle when they were due.

### A kill while Tirion was writing, in a drill

Redeye, Omega, git, the tests and Tirion were real. GitHub and SonarQube were stand-ins.
[The receipt](receipts/2026-12-23-kill-while-tirion-writes.json) says:

| | |
| --- | --- |
| Killed | `mechanic-repair`, with SIGKILL, while Tirion was running |
| Kept | The 7 steps that were finished |
| Ran again | Only `mechanic-repair` |
| Result | Landed, with one fix pull request, one comment and one commit |
| Left behind | No process |

### 202 kills on GitHub's machines

[After every change to the code](https://github.com/TushxrTxndon/redeye/actions/workflows/crash-test.yml) GitHub's machines kill one flight at each
of the 19 steps that it takes. On 23 December 2026 at 13:44 IST there were 11 finished runs, with 202 kills. All 11 passed: no finished step ran again.
Three more runs were cancelled by a newer one. GitHub, SonarQube and Tirion are stand-ins there; the kill, Omega, git and the tests are real.

## The worst moment: GitHub has it, Redeye does not know yet

A process that dies right after GitHub accepted a push, a draft or a comment has done the work and has no note of it. Doing the step
again blindly would publish twice. So the drill kills there on purpose: in these three steps the kill comes after the write
itself, before Redeye has saved the answer.

| Killed in | What GitHub already had | Why it is not there twice |
| --- | --- | --- |
| `dispatcher-push` | The commit on the fix branch | The tip of the branch is read first. If it is this commit, nothing is pushed |
| `dispatcher-open` | The draft | The drafts of the branch are listed first, and the one that is there is used |
| `dispatcher-comment` | The comment | It begins with a hidden mark of the flight, and Redeye looks for its own mark first |

Each ends with one commit, one draft and one comment. Try one: `npm run drill -- --at dispatcher-comment`. GitHub is a stand-in there,
and as forgetful as the real one: asked to open the same draft twice, it opens two.

## A gap we found in Omega 1.9.0

Pulling the plug this often showed us a gap in Omega itself. `FileSubagentSessionStore` makes its lock folder first and signs it a moment later.
A process that is killed in between leaves a lock without an owner. Omega takes such a lock over after 30 seconds, but it stops waiting after 5,
so every start in between fails. Anybody can see it after `npm ci`, in a few seconds and without a key. Save this as `lock.mjs` in the folder of
Redeye and run `node lock.mjs`:

```js
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileSubagentSessionStore } from '@future-agi/omega-core';

const file = join(mkdtempSync(join(tmpdir(), 'lock-')), 'sessions.json');
mkdirSync(`${file}.lock`); // what a kill between "make the lock" and "sign it" leaves behind
await new FileSubagentSessionStore(file).list().then(() => console.log('fine'), (error) => console.log(error.message));
```

It prints `Timed out acquiring subagent session store lock`. A signed lock of a dead process is no problem: Omega takes it over at once.
Redeye does not depend on a repair of this: only one Redeye uses the folder, so [mechanic.mjs](../src/mechanic.mjs) removes such a lock before it starts,
and [a test](../test/mechanic.test.mjs) ("a session lock that a killed night never signed is cleared") holds it to that.

We reported it in [issue 842](https://github.com/future-agi/omega/issues/842) and sent a repair, [pull request 843](https://github.com/future-agi/omega/pull/843).
It is open and not reviewed yet (23 December 2026).

## Pull the plug yourself

    npm run drill                  # one kill, about half a minute, no key and no Docker
    npm run drill -- --every-step  # one kill at each of the 19 steps that its flight takes
    npm run drill -- --tirion      # one kill while the real Tirion writes; it needs your Tirion account

In the first two, GitHub, SonarQube and Tirion are stand-ins. The kill, Omega, git and the tests are real.
