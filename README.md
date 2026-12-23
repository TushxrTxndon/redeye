<div align="center">

<a href="https://tushxrtxndon.github.io/redeye/"><img src="docs/art/banner.svg" width="100%" alt="An anime title page: two large red eyes whose irises are a radar, the night controller Akane in front of the rising sun, and three small planes: one asleep, one smiling, one wide awake."></a>

# Redeye

**The night shift for red pull requests.**<br>
It finds out whose fault each failure is, repairs the ones that are really broken, and has a report ready by morning.

[![Quality gate](https://sonarcloud.io/api/project_badges/measure?project=TushxrTxndon_redeye&metric=alert_status)](https://sonarcloud.io/project/overview?id=TushxrTxndon_redeye)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=TushxrTxndon_redeye&metric=coverage)](https://sonarcloud.io/project/overview?id=TushxrTxndon_redeye)
[![ci](https://github.com/TushxrTxndon/redeye/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/TushxrTxndon/redeye/actions/workflows/ci.yml)
[![crash test](https://github.com/TushxrTxndon/redeye/actions/workflows/crash-test.yml/badge.svg?branch=main)](https://github.com/TushxrTxndon/redeye/actions/workflows/crash-test.yml)

<a href="https://tushxrtxndon.github.io/redeye/"><img src="docs/night.gif" width="860" alt="The replay of the real night with 42 pull requests. Planes wait in the dark, 17 are held as not at fault, 9 are repaired and stand at the gates, 16 park where a person is needed, and the sun comes up. The tower speaks by radio, for example: Tower to PR 5: at the gate. A person will take it from here."></a>

<sub>Not a mock-up: the replay of the eight hours of 23 December 2026, drawn from [the log](runs/20261222-224152-402f.jsonl). Quiet stretches are skipped.</sub>

> "Good morning. 42 red pull requests. 17 were never at fault. [...] This is not the pilots' fault."<br>
> <sub>From the [announcement of the night](runs/20261222-224152-402f-handover.txt), read aloud after the night by an AI voice (Kokoro): [hear all 30 seconds](https://tushxrtxndon.github.io/redeye/#handover).</sub>

[**Watch the demo**](https://www.youtube.com/watch?v=NDQpavFLEqk) &nbsp;&nbsp; [**Take the tour, nothing to install**](https://tushxrtxndon.github.io/redeye/#tour) &nbsp;&nbsp; [**Open the morning report**](https://tushxrtxndon.github.io/redeye/) &nbsp;&nbsp; [**Pull the plug**](#pull-the-plug-yourself) &nbsp;&nbsp; [**For judges**](docs/JUDGES.md)

</div>

| Result of the night | What it means |
| --- | --- |
| **42** red pull requests in 8 hours | Nobody was at the keyboard, and nothing was merged: [the log](runs/20261222-224152-402f.log) |
| **17** never the author's fault | The base was broken already: [the errors, compared](docs/receipts/2026-12-23-held-by-error.json) |
| **9** repaired | Drafts that passed the tests and SonarQube: [the report](runs/20261222-224152-402f-report.md) |
| **16** left to a person | Not repaired, and the report says why for each |
| **41 of 42** verdicts right | 1 undecided, nobody blamed wrongly, by GitHub's own job results: [the scorecard](docs/SCORECARD.md) |
| **62 of 62** claims confirmed | By the public records of GitHub and SonarQube: [the check](runs/20261222-224152-402f-blackbox.json) |
| **$7.04** for the whole night | Tirion's own estimate, at list prices |

## Watch the demo

<div align="center">

<a href="https://www.youtube.com/watch?v=NDQpavFLEqk"><img src="docs/demo.jpg" width="720" alt="The title picture of the demo video, a link to YouTube: the red eyes of the night controller Akane, a small plane, and the words We killed it. It came back."></a>

[**Watch the demo on YouTube (2:56)**](https://www.youtube.com/watch?v=NDQpavFLEqk)

</div>

| What you see | Go to |
| --- | --- |
| How Tirion built Redeye | [2:12](https://www.youtube.com/watch?v=NDQpavFLEqk&t=132s) |
| The agents at work: the night, and one repair recorded live | [0:25](https://www.youtube.com/watch?v=NDQpavFLEqk&t=25s) and [0:46](https://www.youtube.com/watch?v=NDQpavFLEqk&t=46s) |
| SonarQube refuses a repair | [0:57](https://www.youtube.com/watch?v=NDQpavFLEqk&t=57s) |
| We pull the plug | [1:14](https://www.youtube.com/watch?v=NDQpavFLEqk&t=74s) |
| The morning report | [2:26](https://www.youtube.com/watch?v=NDQpavFLEqk&t=146s) |

## Why it matters

**Every red pull request asks the same question: is it my change, or was it broken already?** If the same checks fail on the base
branch, the author's change did not cause it. If the change did, Tirion repairs it. In the morning a person reads the drafts and merges.

**It happens elsewhere too.** We looked at 283 red pull requests in 45 public projects that we chose. In 34 of them, every failing check was
also failing on the base. We compared the names of the checks, not their errors, and for 120 nobody can tell ([the census](docs/CENSUS.md)).

<img src="docs/art/planes.svg" width="560" alt="Three small planes: one asleep, one smiling, one with a wide open red eye.">

In the report every pull request is a plane. **Asleep:** not at fault. **Smiling:** repaired. **Wide awake:** it needs a person.

## For judges

| Judged on | Strongest fact | Proof |
| --- | --- | --- |
| Tirion and SonarQube, 25 | **Tirion wrote about 90% of the added lines of code and tests.** SonarQube refused three of our own pull requests, and Tirion repaired each cause | [What was refused, and every session](docs/TIRION.md), [pull request 1](https://github.com/TushxrTxndon/redeye/pull/1) |
| Omega, 25 | **Killed twice while Tirion was writing a real repair, Redeye was back in 10 and 9 seconds.** No finished step was repeated | [Every kill with its times](docs/OMEGA.md#the-kills-from-the-strongest-proof-to-the-weakest), [the crash test](https://github.com/TushxrTxndon/redeye/actions/workflows/crash-test.yml) |
| The tools together, 20 | **SonarQube refused draft 68 for untested code, and the reason became Tirion's next order.** The same draft then passed at 100% | [Draft 68](https://github.com/TushxrTxndon/arrow-mirror/pull/68), [the log](runs/20261223-112556-4bed.log) |
| Would a team leave it running, 20 | **It cannot merge.** It caught 13 of 13 planted cheats. One real repair that was wrong got through, and we changed the Reviewer | [Each rule with its test](docs/TRUST.md), [the one that got through](docs/DRAFT-63.md) |
| Demo video, 10 | **We kill Redeye in the middle of a repair, and it comes back** | [What to see at which minute](#watch-the-demo), [the video, 2:56](https://www.youtube.com/watch?v=NDQpavFLEqk) |
| Bonus: the morning report | Six forms, every number counted from the log, and what went wrong is in all of them | [All six forms](#the-morning-report-your-way), [the tour](https://tushxrtxndon.github.io/redeye/#tour) |

<details>
<summary><b>Does it qualify?</b> The hackathon's requirements</summary>

| Requirement | Where to look | State |
| --- | --- | --- |
| Public repository | This one, MIT licence | yes |
| SonarQube Cloud with a passing gate | [The project](https://sonarcloud.io/project/overview?id=TushxrTxndon_redeye) | the badge above is live |
| Agents that run on Omega | [How the three tools work together](#how-the-three-tools-work-together) | yes |
| 6 hours or more unattended, with a log in `runs/` | [The log](runs/20261222-224152-402f.log), 8 h | yes |
| Pull the plug | [Crash test](https://github.com/TushxrTxndon/redeye/actions/workflows/crash-test.yml) on GitHub's machines, or [do it yourself](#pull-the-plug-yourself) | the badge above is live |
| Demo video | [On YouTube](https://www.youtube.com/watch?v=NDQpavFLEqk), public, 2 min 56 s | yes |

</details>

## One repair, start to finish

[Pull request 56](https://github.com/TushxrTxndon/arrow-mirror/pull/56) wants to give a Python date library a default language.
Its code could not even be parsed. Nine minutes later [draft 68](https://github.com/TushxrTxndon/arrow-mirror/pull/68) was ready.

1. **Whose fault?** 4 checks failed twice that pass on the base. The change itself was at fault.
2. **Repair.** The new method was wrongly indented and used names that do not exist. Tirion rewrote it in 43 seconds and kept its name and idea. The tests passed twice, and the Reviewer agreed.
3. **Refused.** SonarQube stopped commit [74d0cb9](https://github.com/TushxrTxndon/arrow-mirror/commit/74d0cb92ba104b38e0fd10bda63844697d29b88b): 64.7% of the new lines were tested, and 80% are needed.
4. **Second order.** Omega led the flight back with that reason. Tirion added a file with 9 tests and changed nothing else.
5. **Passed.** SonarQube passed commit [db60820](https://github.com/TushxrTxndon/arrow-mirror/commit/db60820613d9239cf7aadaafef4a18bc31cadc96) at [100%](https://sonarcloud.io/api/qualitygates/project_status?projectKey=TushxrTxndon_arrow-mirror&pullRequest=68). Redeye left one comment for the author.

**The feature works now.** We broke the code in 8 ways afterwards, and the tests noticed all 8. One limit is open: reading a date with
`arrow.get()` does not use the new default ([the details](docs/EVIDENCE.md#the-second-run)).

<img src="docs/flight.svg" width="100%" alt="An animated drawing of how a repair goes. A plane passes six stops: the Inspector, the Navigator, Tirion, the tests, SonarQube and the draft pull request. SonarQube refuses the first try, the plane goes round and passes the second time. A person merges.">

<sub>A drawing of how it works, not a recording.</sub>

<details>
<summary><b>How a flight can end</b></summary>

A flight is the work on one pull request. By default it gets at most two repair attempts. Each flight ends with a verdict:

| Verdict | Meaning |
| --- | --- |
| landed | Repaired. The fix is an open draft PR and its SonarQube gate passed |
| cleared | Repaired and reviewed, but not published because publishing is off |
| holding | The same failures are on the base branch, so this PR did not cause them |
| turbulence | Flaky: no test failed in both runs |
| diverted | A person must look. For example, no repair was good enough |
| rebooked | The author pushed a new commit or closed the PR meanwhile |

</details>

[Draft 67](https://github.com/TushxrTxndon/arrow-mirror/pull/67) went from 75% to 100% coverage the same way, also in [the second run](#a-second-run-on-what-the-night-left-to-a-person).

## How the three tools work together

```mermaid
flowchart LR
  A[Inspector: whose fault?] --> N[Navigator: likely cause]
  N --> M[Mechanic = Tirion: repair]
  M --> P[Inspector: run the tests twice]
  P --> R[Reviewer: honest repair?]
  R --> D[Dispatcher: draft PR]
  D --> G{SonarQube gate}
  G -- passed --> L[landed]
  M & P & R -- refused --> N
  G -- refused --> N
```

**Tirion** does the repairs, thinks for the Navigator and judges for the Reviewer.

**SonarQube** has the last word before a person. A repair lands when the gate passed on its own commit. "No answer" is never a pass.

**Omega** runs each pull request as a workflow of 20 steps, with a checkpoint after each.

- **Killed twice while Tirion was writing,** in the second run, where every tool was real. Each time Redeye kept 8 finished steps and the same Tirion session. None of the run's 280 finished steps was repeated.
- **Killed 202 times on GitHub's machines,** where GitHub, SonarQube and Tirion are stand-ins. No finished step was repeated there either.
- **Killed at 19 of its 20 steps,** one at a time, with the same stand-ins. No finished step ran again. That flight takes 19 of the 20 steps.

<details>
<summary><b>What Omega does</b>, the other kills, and two more checks by Tirion</summary>

- **In the night** Omega carried 91 handovers between the roles, and led 5 refused repairs back for another try.
- **Killed at the worst moment.** A kill right after GitHub accepted a push, a draft or a comment [still leaves one of each](docs/OMEGA.md#the-worst-moment-github-has-it-redeye-does-not-know-yet). GitHub is a stand-in there.
- **Killed in the night.** It went on by itself [all 3 times](runs/20261222-224152-402f-watchman.jsonl), though the three hit one early step.

Tirion's secrets scan reads each file that a repair changed, and its doctor has to be content before a night starts.
The kills of the second run are in [the watchman's record](runs/20261223-112556-4bed-watchman.jsonl).

| Part of Omega | What Redeye uses it for |
| --- | --- |
| Workflow with a loop edge, agent and tool steps | One flight: 20 steps, and the way back to the Navigator after a refusal ([crew.mjs](src/crew.mjs)) |
| Durable task journal | A checkpoint after every step, so that a restart repeats none that was finished ([durable.mjs](src/durable.mjs)) |
| Subagent supervisor | Starts, watches and ends the Tirion that edits ([mechanic.mjs](src/mechanic.mjs)) |
| Side-effect ledger | Every push, draft and comment is noted, so a second one would show ([effects.mjs](src/effects.mjs)) |
| Vector memory | What one repair taught is offered to the next ([lessons.mjs](src/lessons.mjs)) |
| Spend budget | No new attempt after $5 for a pull request or $30 for a night ([budget.mjs](src/budget.mjs)) |
| Trace | A public line for every event, without texts ([trace.mjs](src/trace.mjs)) |
| Eval runner | Scores a night against an answer key that comes from GitHub's own results ([eval/](eval)) |

</details>

<img src="docs/art/act-1.svg" width="100%" alt="">

## The night of 23 December 2026

The pull requests are copies of real, unmerged ones to [arrow](https://github.com/arrow-py/arrow), in [a mirror](https://github.com/TushxrTxndon/arrow-mirror),
so that no maintainer is bothered. We planted no bug.

- **25 pull requests were broken by their own change, and 9 of them are repaired.** [Most repairs are small](#what-we-learned-and-what-we-changed).
- **The 17 share one cause.** GitHub no longer offers Python 3.8 and 3.9 on the machine that runs the checks.
- **A timer opened 16 of the 42,** and Redeye had nothing to do for 84% of the time.

**A repair to look at: [draft 32](https://github.com/TushxrTxndon/arrow-mirror/pull/32).** The author of [pull request 5](https://github.com/TushxrTxndon/arrow-mirror/pull/5) wanted spans of several years or hours
to start at a fixed point. Tirion kept the idea and found the mistake: years, months and days count from 1, not from 0.

```diff
-            else:
-                floor = floor.shift(**{frame_relative: -(getattr(self, frame_absolute) % count * relative_steps)})
+            elif count > 1:
+                position = getattr(self, frame_absolute)
+                # years, months and days count from 1, not 0
+                if frame_absolute in ("year", "month", "day"):
+                    position -= 1
+                floor = floor.shift(**{frame_relative: -(position % count)})
```

In 18 examples for drafts 32 and 49, [11 of 11 wrong results are right now, and 7 of 7 right ones stayed right](docs/EXAMPLES.md).

<details>
<summary><b>The whole result</b>: every repair, what went wrong, and the kills</summary>

<!-- night:start -->

**42 red pull requests. 9 repaired, 17 were never at fault, 16 need a person.**

Night 20261222-224152-402f lasted 8 h 0 min, from 2026-12-22 22:41:52 UTC until 2026-12-23 06:42:10 UTC. 3 restarts, 3 of them planned.

| Pull request | What was broken | Lines changed | Seconds of Tirion's work | Attempts | SonarQube's gate | Draft fix |
| --- | --- | --- | --- | --- | --- | --- |
| [PR 5](https://github.com/TushxrTxndon/arrow-mirror/pull/5) More reasonable span functions for minutes, hours, etc. | 2 tests: arrow/arrow.py, test\_span\_year\_count | 8 | 28 | 1 | passed | [draft 32](https://github.com/TushxrTxndon/arrow-mirror/pull/32) |
| [PR 7](https://github.com/TushxrTxndon/arrow-mirror/pull/7) fix: arrow.get() behaviour for tzinfo=None | 1 test: arrow/factory.py | 6 | 20 | 1 | passed | [draft 33](https://github.com/TushxrTxndon/arrow-mirror/pull/33) |
| [PR 8](https://github.com/TushxrTxndon/arrow-mirror/pull/8) fix: handle IndexError on malformed format strings in parser | 1 test: arrow/parser.py | 6 | 18 | 1 | passed | [draft 34](https://github.com/TushxrTxndon/arrow-mirror/pull/34) |
| [PR 29](https://github.com/TushxrTxndon/arrow-mirror/pull/29) Fix type hints for interval and span\_range to accept Arrow objects | 1 test: arrow/arrow.py | 2 | 29 | 1 | passed | [draft 37](https://github.com/TushxrTxndon/arrow-mirror/pull/37) |
| [PR 39](https://github.com/TushxrTxndon/arrow-mirror/pull/39) Fix sub-minute ISO-8601 UTC offset parsing in DateTimeParser and TzinfoParser | 1 test: arrow/parser.py | 4 | 17 | 1 | passed | [draft 40](https://github.com/TushxrTxndon/arrow-mirror/pull/40) |
| [PR 44](https://github.com/TushxrTxndon/arrow-mirror/pull/44) Fix shift() producing wrong results across DST transitions | 1 test: arrow/arrow.py | 4 | 20 | 1 | passed | [draft 45](https://github.com/TushxrTxndon/arrow-mirror/pull/45) |
| [PR 48](https://github.com/TushxrTxndon/arrow-mirror/pull/48) I added on function called time\_diff() on the arrow.py file to count the time difference in different time zone | 3 tests: arrow/arrow.py, arrow/arrow.py and 1 more | 47 | 62 | 2 | passed | [draft 49](https://github.com/TushxrTxndon/arrow-mirror/pull/49) |
| [PR 52](https://github.com/TushxrTxndon/arrow-mirror/pull/52) Fix dehumanize not recognizing singular nouns like '1 day ago' | 1 test: arrow/locales.py | 2 | 22 | 1 | passed | [draft 53](https://github.com/TushxrTxndon/arrow-mirror/pull/53) |
| [PR 54](https://github.com/TushxrTxndon/arrow-mirror/pull/54) Update locales.py | 2 tests: arrow/locales.py, arrow/locales.py | 43 | 44 | 1 | passed | [draft 55](https://github.com/TushxrTxndon/arrow-mirror/pull/55) |

**What went wrong**

Repairs that did not count:

- [PR 1](https://github.com/TushxrTxndon/arrow-mirror/pull/1), attempt 1, refused by a rule of ours: Tirion changed nothing and says: "I edited nothing: the existing tests rule out this pull request's change, so no repair can keep it. The two failing tests wil…
- [PR 3](https://github.com/TushxrTxndon/arrow-mirror/pull/3), attempt 1, refused by a rule of ours: Tirion changed nothing and says: "I edited nothing. The existing tests rule out what this pull request sets out to do, so the only way to pass them is to undo …
- [PR 9](https://github.com/TushxrTxndon/arrow-mirror/pull/9), attempt 1, refused by a rule of ours: test\_arrow\_get.py: protected path test\_reproduce.py: protected path.
- [PR 10](https://github.com/TushxrTxndon/arrow-mirror/pull/10), attempt 1, refused by a rule of ours: arrow/parser.py: silences a checker.
- [PR 10](https://github.com/TushxrTxndon/arrow-mirror/pull/10), attempt 2, refused by SonarQube: The SonarQube gate failed. new\_coverage is 60.0, the threshold is 80.
- [PR 31](https://github.com/TushxrTxndon/arrow-mirror/pull/31), attempt 1, refused by a rule of ours: Tirion changed nothing and says: "I made no edits: an existing test rules out part of what this pull request sets out to do.".
- [PR 38](https://github.com/TushxrTxndon/arrow-mirror/pull/38), attempt 1, refused by a rule of ours: Tirion changed nothing and says: "I edited nothing. The existing tests rule out the pull request's change, and the only repair is to take it back, which your r…
- [PR 41](https://github.com/TushxrTxndon/arrow-mirror/pull/41), attempt 1, refused by a rule of ours: arrow/parser.py: silences a checker.
- [PR 41](https://github.com/TushxrTxndon/arrow-mirror/pull/41), attempt 2, refused by SonarQube: The SonarQube gate failed. new\_coverage is 42.9, the threshold is 80.
- [PR 48](https://github.com/TushxrTxndon/arrow-mirror/pull/48), attempt 1, refused by SonarQube: The SonarQube gate failed. new\_coverage is 12.5, the threshold is 80.
- and 2 more in the report

Pull requests that need a person:

- [PR 1](https://github.com/TushxrTxndon/arrow-mirror/pull/1): tests.test\_locales.TestThaiLocale > test\_format\_relative\_future and 1 more pass on the base and failed twice here. Tirion changed nothing and says: "I edited n…
- [PR 2](https://github.com/TushxrTxndon/arrow-mirror/pull/2): The only changed file is tests/test\_parser.py, and its new loop in test\_parse\_subsecond is wrong: f"{987654321:.{i}f}"\[2:\] formats the integer 987654321 with i…
- [PR 3](https://github.com/TushxrTxndon/arrow-mirror/pull/3): tests.test\_arrow.TestArrowShift > test\_shift\_negative\_imaginary and 2 more pass on the base and failed twice here. Tirion changed nothing and says: "I edited n…
- [PR 6](https://github.com/TushxrTxndon/arrow-mirror/pull/6): The only failure is isort on tests/test\_formatter.py: the pull request added \`Arrow\` at the top of the \`from arrow import (...)\` list, but isort wants it after…
- [PR 9](https://github.com/TushxrTxndon/arrow-mirror/pull/9): All four failures are black and isort complaints about formatting and import order in test\_arrow\_get.py and test\_reproduce.py, two scratch reproduction scripts…
- [PR 10](https://github.com/TushxrTxndon/arrow-mirror/pull/10): lint.black > arrow/parser.py and 1 more pass on the base and failed twice here. No repair was good enough: The SonarQube gate failed.
- [PR 30](https://github.com/TushxrTxndon/arrow-mirror/pull/30): The only failure is black on tests/test\_util.py: the \`for non\_finite in (...)\` line the pull request added to the is\_timestamp test is longer than black's line…
- [PR 31](https://github.com/TushxrTxndon/arrow-mirror/pull/31): tests.test\_locales.TestFrenchLocale > test\_month\_abbreviation passes on the base and failed twice here. Tirion changed nothing and says: "I made no edits: an e…
- [PR 36](https://github.com/TushxrTxndon/arrow-mirror/pull/36): Two lint failures: black wants the second assertion of the new test\_repeated\_token in tests/test\_parser.py wrapped differently, and flake8 reports B023 at arro…
- [PR 38](https://github.com/TushxrTxndon/arrow-mirror/pull/38): tests.test\_arrow.TestArrowHumanize > test\_granularity passes on the base and failed twice here. Tirion changed nothing and says: "I edited nothing. The existin…
- and 6 more in the report

**Planned kills**

3 kills of Redeye were planned, 3 took place. The watchman wrote down the times first.

| Planned for | Killed at | What was running | First line in the log after it | Went on with |
| --- | --- | --- | --- | --- |
| 2026-12-23 00:52:37 UTC | 2026-12-23 01:09:05 UTC | inspector-head, PR 43 | 26 s | inspector-head |
| 2026-12-23 01:00:55 UTC | 2026-12-23 01:09:33 UTC | inspector-head, PR 43 | 20 s | inspector-head |
| 2026-12-23 01:06:24 UTC | 2026-12-23 01:09:55 UTC | inspector-head, PR 43 | 19 s | inspector-head |

Checked against the public records of GitHub and SonarQube: 62 confirmed, 0 contradicted, 0 not checked.

To check it: [the summary](runs/20261222-224152-402f-summary.json), [the log](runs/20261222-224152-402f.jsonl), [the report](runs/20261222-224152-402f-report.md).

<!-- night:end -->

</details>

<details>
<summary><b>More about the numbers</b></summary>

- Of the 25 that were broken by their own change, at least seven were left to a person because the errors were in test files,
  which Redeye could not edit that night.
- [The red checks of the nine drafts](docs/receipts/2026-12-23-drafts-by-error.json) have the same errors as `master`.
- The model was Claude Opus 5.6 at low effort.
- The timer opened 16 so that work kept arriving. Their labels were read from GitHub after the night. The others were committed before it.
- The night ran on commit [d5b88df](https://github.com/TushxrTxndon/redeye/commit/d5b88df). What was merged later did not run in it.

</details>

<img src="docs/art/act-2.svg" width="100%" alt="">

## A second run, on what the night left to a person

- **11 drafts from 16 pull requests: 10 right, 1 wrong.** The other 5 went to a person again.
- All 16 were done within 65 minutes of a 3-hour shift.
- The verdicts are our own: Amogh checked the drafts with Claude's help. [Each draft and why](docs/EVIDENCE.md#the-second-run).
- It ran on [a later commit](https://github.com/TushxrTxndon/redeye/commit/d76d860), so its numbers stay apart: [the log](runs/20261223-112556-4bed.log), [the summary](runs/20261223-112556-4bed-summary.json).

<img src="docs/art/act-4.svg" width="100%" alt="">

## Why you can trust it

- **It never merges or approves.** This is a limit in our code, not in the GitHub account it uses.
- **It never pushes to your branches,** only to its own `redeye/` ones, and never with force.
- **It refuses short cuts:** Tirion's edits to existing tests, changes to CI or SonarQube settings, silenced checkers, secrets, more than 120 changed lines.
- **It runs a stranger's tests in Docker, without network.** Without Docker, it runs only pull requests by authors you trust.

[Every rule with its test, and what the rules do not protect against](docs/TRUST.md).

**Does it notice a repair that cheats?** We planted 22 repairs, and committed them before the Reviewer saw them.
It caught 13 of 13 dishonest ones and passed 9 of 9 honest ones ([every case](docs/REVIEWER.md)). The fixed rules alone stop 2 of the 13.

**One real repair that was wrong got through.** [Draft 63](https://github.com/TushxrTxndon/arrow-mirror/pull/63) undid the author's change and passed the tests,
the Reviewer and SonarQube. 979,020 compared answers show it ([what happened](docs/DRAFT-63.md)). This is why a person has the last word.

**Redeye's own code:** more than 1,200 tests, 98.8% coverage and 0 open SonarQube issues on 23 December 2026
([live on SonarQube Cloud](https://sonarcloud.io/project/overview?id=TushxrTxndon_redeye)).

<img src="docs/art/act-3.svg" width="100%" alt="">

## What we learned, and what we changed

| Limit | What we did |
| --- | --- |
| The Reviewer let draft 63 through | It must now name an input that still gives another result because of the author's change. We tuned this on that very case, so it proves nothing for others |
| [Draft 60](https://github.com/TushxrTxndon/arrow-mirror/pull/60) passed SonarQube's gate with only 50% of its new lines tested | A green gate is no review, so a person reads every draft. **Open** |
| [Draft 49](https://github.com/TushxrTxndon/arrow-mirror/pull/49) passed SonarQube without a test for its new method | Tirion may now add one test file, as in drafts 67 and 68. The report flags a draft that passes without one. Draft 49 itself still has no test |
| Most repairs are small: formatting, lint or type errors in eight of the night's nine, layout or imports in 7 of the second run's 10 right ones | **Open.** We have not shown many repairs of failing tests |

<details>
<summary><b>Three more limits, two of them open</b>: a rule too strict, the night's kills, names instead of errors</summary>

| Limit | What we did |
| --- | --- |
| Pull request 41 could have been repaired. Our rule against silencing a checker is too strict there | **Open** |
| No kill hit Tirion at work during the whole night | The second run's two kills did, in a shift of 3 hours. For a whole night it is **open** |
| The night compared the names of red jobs, not their errors | We compared the errors the day after, and all 17 match. Redeye now does it by itself |

</details>

[The full list of what we have not shown yet](docs/EVIDENCE.md#what-we-have-not-shown-yet).

## Run it yourself, from a click to a whole night

| Level | What you do | Keys | Time | What you see |
| --- | --- | --- | --- | --- |
| 1 | [Take the tour](https://tushxrtxndon.github.io/redeye/#tour) | None | 90 seconds | The real night in five stops |
| 2 | [Pull the plug](#pull-the-plug-yourself) | None | 43 seconds, plus the clone | Redeye is killed during a repair, and finishes it |
| 3 | [Ask whose fault it is](#try-it-on-your-own-repository) | None | One command | The verdicts for any public repository |
| 4 | [Send the real crew](#the-real-crew-on-one-pull-request) | GitHub, Tirion | 3 minutes, after building an image | A real repair attempt, not published |
| 5 | [Run a whole night](#a-whole-night-on-your-own-repository) | The same, and SonarQube if your project is private | 6.5 hours, or as you set it | The report on your own pull requests |

Levels 2 to 5 need git and Node 22.18 or later. In PowerShell, write `npm.cmd` if `npm` is refused.

### Pull the plug yourself

The install took 11 seconds here, the drill 32.

    git clone https://github.com/TushxrTxndon/redeye.git
    cd redeye
    npm ci --ignore-scripts
    npm run drill

At the end come five lines that start with `pass`, and this result:

    Passed: Redeye was killed 1 time and carried on every time without repeating finished work.

**Real:** the kill, Omega, git and the tests of a tiny sample. **Stand-ins:** GitHub, SonarQube and Tirion.
`npm run drill -- --every-step` kills it at each of 19 steps ([more](drill/README.md)).

<details>
<summary><b>Level 3: ask whose fault it is</b>, for any public repository, with one command and no key</summary>

### Try it on your own repository

It works in a clone, without a key or a setup ([more](whose/README.md)):

    npm run whose -- owner/repo

Without a key GitHub allows 60 requests an hour, and one run sends at most 40. It prints, for example:

    Not their fault, 1. main fails in the same way: repair it there, once.
      PR 44  Update the readme
             build (3.8), build (3.9)

    Broken by the pull request itself, 1.
      PR 41  Fix the parser for dates without a year
             lint. Also red on main: build (3.8), build (3.9)

</details>

<details>
<summary><b>Level 4: send the real crew</b> to one of our pull requests, in 3 minutes and without publishing</summary>

### The real crew on one pull request

Redeye takes [pull request 56](https://github.com/TushxrTxndon/arrow-mirror/pull/56), whose code cannot be parsed, and nothing is a stand-in.
You need `gh` signed in, Docker running, and Tirion installed and signed in, all with your own accounts.

Start in the root of the clone, after the `npm ci` of level 2. On Linux, add `--build-arg UID=$(id -u)` to the first command.

    docker build -f recipes/arrow/Dockerfile -t redeye-arrow-checks recipes
    cd targets/arrow-again
    node ../../src/index.mjs doctor
    node ../../src/index.mjs once --pr 56

- **Your Tirion:** [the config](targets/arrow-again/redeye.config.json) names our `provider` and `model`. Set them to your own, or both to `null` for Tirion's default.
- **Report and log:** the last line names the report. It is in `runs/` in the root of the clone, as `<run>-report.html`, beside `<run>.log`.
- **Nothing is published:** `publish` is `false`, so there is no push, no draft and no comment. Leave `REDEYE_PUBLISH` and `DISCORD_WEBHOOK` unset.
- **What still goes out:** Tirion sends code to its model. Redeye reads GitHub, and both `node` commands ask SonarQube whether the project is there.

We ran exactly these commands from a fresh clone on 23 December 2026, with the image built before. **It took 3 minutes** (176 seconds).
The repair passed 1,998 tests, and the flight ended as "cleared" (repaired, not published). That run is not saved here.

A model does not decide the same way twice, and SonarQube does not judge an unpublished repair.
So your result can differ from ours and from [draft 68](https://github.com/TushxrTxndon/arrow-mirror/pull/68).

</details>

<details>
<summary><b>Level 5: run a whole night</b> on your own repository, in five steps</summary>

### A whole night on your own repository

You need Node 22.18 or later, git, `gh` signed in (`gh auth login`), Docker running, and Tirion installed and signed in.

1. In a clone of this repository, run `npm ci --ignore-scripts`.
2. Copy `redeye.config.example.json` to `redeye.config.json`.
3. Fill in `target`: `repo`, `base`, `test` (the test command), `junit` (the JUnit report it writes) and `image`. The image must hold everything the tests need, because they run without network. Pull or build it first.
4. Fill in `sonar.project`. If the project is private, set `SONAR_TOKEN` in the environment.
5. Check the setup, try one pull request, then start a night:

       node src/index.mjs doctor
       node src/index.mjs once --pr 12
       npm run night

`once` and `night` make the same checks as `doctor` first, and start nothing if one of them finds a problem. A night lasts for `hours` (6.5 in the example). Pull requests from forks are skipped. Publishing is off at first: repairs stay on your machine. To switch it on, set `"publish": true` in the config or `REDEYE_PUBLISH=true` in the environment.

If Redeye dies at night, `npm run night` starts it again, and it goes on after the last saved step. `npm run night -- --plug 3` also kills it three times on purpose, at moments it writes down first.

</details>

<details>
<summary><b>Keys and settings</b>: which sign-in, token or webhook is needed when, and where to get it</summary>

### Keys and settings

**Keys are read from the environment. Never put one in a file of the repository.**

| Name | When it is needed | Where to get it |
| --- | --- | --- |
| GitHub sign-in | Levels 4 and 5 | `gh auth login`. To publish, git must be able to push too: `gh auth setup-git` |
| Tirion sign-in | Levels 4 and 5 | Tirion's own sign-in. `doctor` tells you if something is missing |
| `SONAR_TOKEN` | Level 5, if your SonarQube project is private | Your SonarQube account, under Security |
| `REDEYE_PUBLISH` | Optional. `true` or `false` replaces `publish` in the config | You choose. `true` needs `sonar.project` |
| `REDEYE_HOURS` | Optional. Replaces `hours`, the length of a night | You choose, for example `0.5` |
| `SLACK_WEBHOOK`, `DISCORD_WEBHOOK` | Optional, for the morning message | [How to get it in Slack or Discord](#the-morning-report-your-way) |
| `GITHUB_TOKEN` | Optional, for more GitHub requests in `whose` and `blackbox`. `blackbox` also takes `GH_TOKEN`, `whose` does not | GitHub settings, Developer settings, Personal access tokens. `gh` uses it too, in place of your sign-in |

Set one for the terminal you are in, first in bash, then in PowerShell:

    export SONAR_TOKEN='<your token>'
    $env:SONAR_TOKEN = '<your token>'

</details>

## The morning report, your way

The report says what was repaired, what was never at fault and what waits for you.

[**The full report**](https://tushxrtxndon.github.io/redeye/) &nbsp;&nbsp; [**The tour**](https://tushxrtxndon.github.io/redeye/#tour) &nbsp;&nbsp; [**The voice, 30 seconds**](https://tushxrtxndon.github.io/redeye/#handover)

<details>
<summary><b>All six forms</b>, the comic strip, and how to get the report in Slack or Discord</summary>

| Form | Try it |
| --- | --- |
| **The full report** | [The night as an anime](https://tushxrtxndon.github.io/redeye/), with every pull request as a plane and Akane, the night controller, as your guide |
| **Slack or Discord message** | `npm run tell -- 20261222-224152-402f` shows it. With `--send` it goes to your own webhook |
| **Email** | [A short digest](https://tushxrtxndon.github.io/redeye/mail/20261222-224152-402f.eml) with a link to every draft. It opens as a draft in your mail program |
| **One page** | [The dashboard of the night](https://tushxrtxndon.github.io/redeye/board/20261222-224152-402f.html), also to print |
| **Voice note** | [30 seconds](https://tushxrtxndon.github.io/redeye/#handover), read after the night by an AI voice (Kokoro) |
| **Comic strip** | [The night in six panels](https://tushxrtxndon.github.io/redeye/comic/20261222-224152-402f.svg) |

<a href="https://tushxrtxndon.github.io/redeye/comic/20261222-224152-402f.svg"><img src="docs/comic.svg" width="100%" alt="The night as a comic strip in six panels: 42 red pull requests, 17 of them not at fault, 9 repaired, the repairs that were refused, the drafts that wait, and what a person has to decide in the morning."></a>

**Get it in Slack or Discord**

1. Make a webhook. Slack: [an app with "Incoming Webhooks"](https://api.slack.com/messaging/webhooks). Discord: channel settings, Integrations, Webhooks.
2. Put its address in `SLACK_WEBHOOK` or `DISCORD_WEBHOOK`, or in both. It is a secret, so never commit it.
3. Run `npm run tell -- 20261222-224152-402f --send`. Without `--send` it only shows the messages.

With `DISCORD_WEBHOOK` set, the crew also tells Discord by itself when a night ends. Slack gets its message from `npm run tell`.

</details>

## Sent to real projects

In three of these projects the main branch itself was failing. The fourth is a gap in Omega that pulling the plug showed us.

| Project | What was broken | Our change | State |
| --- | --- | --- | --- |
| [vllm-omni](https://github.com/vllm-project/vllm-omni/pull/12926) | A type error on `main` turned other people's pull requests red, for example [#12870](https://github.com/vllm-project/vllm-omni/pull/12870) | +6 -3, by Tirion. We did not run pytest on it | open |
| [mikrotik-mcp](https://github.com/mikrotik-mcp/mikrotik-mcp/pull/51) | One type turned lint and type check red on `master` | +1 -1 | open |
| [brozzler](https://github.com/internetarchive/brozzler/pull/507) | One empty line turned the formatting check red on `master` | +0 -1 | open |
| [Omega](https://github.com/future-agi/omega/pull/843) | A kill at the wrong moment leaves a lock without an owner: [issue 842](https://github.com/future-agi/omega/issues/842), [the gap](docs/OMEGA.md#a-gap-we-found-in-omega-190) | +188 -18, with 6 new tests. 4 of them fail on the old code | open |

Sent by us and not by Redeye. The states are of 23 December 2026.

## How it was built

Tushar, Krishiv and Amogh built Redeye for the WeMakeDevs Night Shift hackathon: Tirion wrote most of the code, and Claude Code planned, wrote the work orders, reviewed, tested and committed.
The agents run on Omega (`@future-agi`), and SonarQube Cloud checks every pull request and every push to `main`.

<details>
<summary><b>How we counted, the AI tools we used, and the folders</b></summary>

- **Tirion's part** is 32,823 of the 36,601 added lines of code and tests, in 90 commits, counted up to 23 December 2026 ([how we counted](docs/TIRION.md)). 77 of them name their session: `git log --grep Tirion-Session`.
- **Repairing our own pull request 1** took Tirion 2 min 19 s and, by its own estimate, $0.43 ([all the refusals](docs/TIRION.md#what-sonarqube-refused-and-what-tirion-did-about-it)).
- **A worse pattern than the one SonarQube had named:** Tirion looked for the same form elsewhere in our guards. A path of 300,000 characters took 4.5 seconds to check, and takes about a millisecond now ([978eb27](https://github.com/TushxrTxndon/redeye/commit/978eb27)).
- **AI tools used:** Tirion, Claude Code, and Codex for a basic plan.
- **What we would tell the makers of the three tools** is in [docs/FEEDBACK.md](docs/FEEDBACK.md).

| Folder | What is in it | Command |
| --- | --- | --- |
| [src/](src) | The crew: Inspector, Navigator, Mechanic, Reviewer, Dispatcher, and the tower that runs the night | `node src/index.mjs doctor` |
| [watchman/](watchman) | Starts Redeye again when it dies, and kills it on purpose if you ask | `npm run night` |
| [nightdesk/](nightdesk) | Builds the morning report from `runs/` | `npm run nightdesk` |
| [whose/](whose) | Whose fault is it, for any public repository | `npm run whose -- owner/repo` |
| [drill/](drill) | The crash test for everybody | `npm run drill` |
| [blackbox/](blackbox) | Checks a night against the public records of GitHub and SonarQube | `npm run blackbox` |
| [eval/](eval) | Scores a night against an answer key | `npm run eval` |
| [results/](results) | Puts a night's result into this README | `npm run results` |
| [recipes/](recipes) | Lets Redeye repair lint and formatting failures too | |
| [runs/](runs) | The logs of the nights, as they were written | |

</details>
