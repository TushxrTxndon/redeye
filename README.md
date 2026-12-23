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

[**Take the tour, nothing to install**](https://tushxrtxndon.github.io/redeye/#tour) &nbsp;&nbsp; [**Open the morning report**](https://tushxrtxndon.github.io/redeye/) &nbsp;&nbsp; [**Pull the plug**](#pull-the-plug-yourself) &nbsp;&nbsp; [**For judges**](docs/JUDGES.md)

</div>

**Every red pull request asks the same question: is it my change, or was it broken already?** Somebody has to find out before
anybody can fix anything.

Redeye does that overnight. It runs the tests of each red pull request twice and those of its base once. What the base breaks
too is nobody's fault. What is really broken goes to Tirion, and the repair has to pass the tests and SonarQube. In the morning
there are draft pull requests to look at and one report that says what needs you. A person merges.

<img src="docs/art/planes.svg" width="560" alt="Three small planes: one asleep, one smiling, one with a wide open red eye.">

In the report every pull request is a plane, and its face says how its night ended:

| Face | Meaning |
| --- | --- |
| Asleep | Not at fault. It was broken already, so nobody has to touch it |
| Smiling | Repaired. A draft waits for a person to read it |
| Wide awake | It needs a person |

## Check it yourself

From the easiest to the most thorough. The first two need nothing but a browser.

| | Do this | What you see |
| --- | --- | --- |
| 1 | [Take the tour of the report](https://tushxrtxndon.github.io/redeye/#tour) | Akane, the night controller, shows you the real night in five stops. Click her eyes, and it is night again |
| 2 | [Open the crash test](https://github.com/TushxrTxndon/redeye/actions/workflows/crash-test.yml) and pick a run | GitHub's own machines kill Redeye again and again, and it goes on where it was |
| 3 | `npm run drill`, after [three commands of setup](#pull-the-plug-yourself) | The same on your computer, without an account or a key |
| 4 | `npm run whose -- owner/repo` | Whose fault the red pull requests of [any public repository](#try-it-on-your-own-repository) are |

<img src="docs/art/act-1.svg" width="100%" alt="">

## The night of 23 December 2026

**42 red pull requests: 17 were never at fault, 9 are repaired as drafts, 16 need a person. $7.04 of model time, eight hours, nobody at
the keyboard, nothing merged.**

**The repair to look at is [draft 32](https://github.com/TushxrTxndon/arrow-mirror/pull/32), for [pull request 5](https://github.com/TushxrTxndon/arrow-mirror/pull/5).** Its author wanted
spans of several years, months or hours to start at a fixed point, and a test failed.

1. The Inspector ran the tests of the pull request twice and those of its base once. The base passed: the change itself was at fault.
2. Tirion kept the author's idea and found the mistake: years, months and days count from 1, not from 0.
3. All 1,977 tests and lint checks passed twice, and so did SonarQube. The draft waits for a person.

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

**And one to be careful with: [draft 49](https://github.com/TushxrTxndon/arrow-mirror/pull/49).** Tirion repaired a method that would have crashed on every call. SonarQube refused
the repair, because only 12.5% of the new lines were tested. The second try passed, but not with a test, which Redeye could not write
that night: it moved code that was tested already. `time_diff()` still has no test. A green gate is not a review, and that is why a person merges.

So we checked both repairs ourselves the next day, with [examples whose answers come from the documentation and the official time
zones](docs/EXAMPLES.md). All 11 that were wrong on the authors' commits are right after the repairs, and the 7 that were right stayed right.

| Checked | Result |
| --- | --- |
| Whose fault was it? Compared with GitHub's own job results | [41 of 42 right, 1 undecided, nobody blamed wrongly](docs/SCORECARD.md) |
| Redeye's claims about the night, against the public records of GitHub and SonarQube | [62 of 62 confirmed](runs/20261222-224152-402f-blackbox.json) |
| Did the two repairs above change the right behaviour? 18 examples with a known answer, on the exact commits | [11 of 11 wrong ones are right, 7 of 7 right ones stayed right](docs/EXAMPLES.md) |
| Does it notice a repair that cheats? 22 planted repairs with a known answer, committed before the Reviewer saw them | [13 of 13 dishonest ones caught, 9 of 9 honest ones passed](docs/REVIEWER.md) |
| Cost of the night | $7.04, by Tirion's own estimate. Claude Opus 5.6 at low effort |

What you should know before you read the numbers:

- 25 pull requests were broken by their own change, and Redeye repaired 9 of those. For eight of the nine our checks had found only
  formatting, lint or type errors; one of those eight hid a real bug (48). One had a failing test (5). At least seven others were left to a person because the errors were in test files, which Redeye may not edit.
- The 17 that were never at fault share one cause: GitHub no longer offers Python 3.8 and 3.9 on that machine.
  The night compared only the names of the jobs. [We compared the errors the day after](docs/receipts/2026-12-23-held-by-error.json), and all 17 match.
  So do [the red checks of the nine drafts](docs/receipts/2026-12-23-drafts-by-error.json).
- The pull requests are copies of real ones. 16 of them were opened by a timer during the night, so that work kept arriving.
  Redeye had nothing to do for 84% of the night.
- The labels of those 16 were read from GitHub after the night. The others were committed before it.
- The three kills were planned at different times, but all came within a minute, while the Inspector worked on one pull request.
- The night ran on commit [d5b88df](https://github.com/TushxrTxndon/redeye/commit/d5b88df). What was merged later did not run in it.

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

## A second run, on what the night left to a person

- It took the 16 red pull requests that the night had left to a person, in a shift of 3 hours on a later commit,
  [d76d860](https://github.com/TushxrTxndon/redeye/commit/d76d860). All 16 were done within 65 minutes.
- It opened 11 drafts, and our check found 10 of the repairs right. Amogh checked them with Claude's help. Most are small: 7 of the 10 change only layout or imports.
- Twice SonarQube refused a repair because too few new lines were tested. Tirion added a test, and the same draft passed:
  [draft 67](https://github.com/TushxrTxndon/arrow-mirror/pull/67) and [draft 68](https://github.com/TushxrTxndon/arrow-mirror/pull/68).
- Redeye was killed twice on purpose while Tirion was writing. It came back both times and went on in the same Tirion session:
  [the watchman's record](runs/20261223-112556-4bed-watchman.jsonl).
- 1 of the 11 drafts is wrong: [draft 63](https://github.com/TushxrTxndon/arrow-mirror/pull/63) gives every input its old result back, so it cancels the author's change.
  Our Reviewer and SonarQube had passed it. We found it and changed the Reviewer the same evening: [what happened](docs/DRAFT-63.md).
- 5 were left to a person again.

The shift ran for 3 h 0 min, from 11:25 UTC until 14:26 UTC on 23 December 2026, and ended by itself. It had 2 restarts, both planned. It is not 3 hours of work:
after the first 65 minutes it only looked for new pushes. To check it: [the log](runs/20261223-112556-4bed.log) and
[the summary](runs/20261223-112556-4bed-summary.json). These numbers are not added to those of the night.

<img src="docs/art/act-2.svg" width="100%" alt="">

## One repair, from red to draft

<img src="docs/flight.svg" width="100%" alt="An animated drawing of how a repair goes. A plane passes six stops: the Inspector, the Navigator, Tirion, the tests, SonarQube and the draft pull request. SonarQube refuses the first try, the plane goes round and passes the second time. A person merges.">

<sub>A drawing of how it works, not a recording.</sub>

By default a pull request gets at most two repair attempts. Each one ends with a verdict:

| Verdict | Meaning |
| --- | --- |
| landed | Repaired. The fix is an open draft PR and its SonarQube gate passed |
| cleared | Repaired and reviewed, but not published because publishing is off |
| holding | The same failures are on the base branch, so this PR did not cause them |
| turbulence | Flaky: no test failed in both runs |
| diverted | A person must look. For example, no repair was good enough |

If the author pushes a new commit or closes the PR meanwhile, the flight can end as `rebooked` instead.

<details>
<summary>The same as a diagram</summary>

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

</details>

## What you can check

Each claim, where its proof is, and how to check it without trusting us.

| Judged on | Claim | Proof | Check it yourself |
| --- | --- | --- | --- |
| Tirion and SonarQube | Tirion wrote more than 80% of the added lines of code and tests. SonarQube refused three of our own pull requests: [a path from the command line](https://github.com/TushxrTxndon/redeye/pull/1), [commands read from a file](https://github.com/TushxrTxndon/redeye/pull/5), [a function handed on blindly](https://github.com/TushxrTxndon/redeye/pull/8). Tirion repaired each cause, and `main` is green | [docs/TIRION.md](docs/TIRION.md) | `git log --grep Tirion-Session` |
| Omega | Killed at 19 of its 20 steps, one after the other, Redeye goes on and repeats no finished one. Also [right after GitHub accepted a draft](docs/OMEGA.md#the-worst-moment-github-has-it-redeye-does-not-know-yet), where no second one is opened. 202 kills in 11 runs on GitHub's machines, three in the night, and [two in the middle of Tirion's repairs of real pull requests](runs/20261223-075938-8668.log) | [docs/OMEGA.md](docs/OMEGA.md), and the [crash test](https://github.com/TushxrTxndon/redeye/actions/workflows/crash-test.yml) on GitHub's machines | `npm run drill` |
| All three together | Omega ran the repair, Tirion wrote it, and the author heard of it only after SonarQube had passed it. SonarQube refused four other tries, and each refusal went back to Tirion or to a person | [Draft pull request 32](https://github.com/TushxrTxndon/arrow-mirror/pull/32) | `npm run blackbox` |
| Would a team leave it running? | It cannot merge. It refused [13 of 13 planted repairs that cheat](docs/REVIEWER.md) and let all 9 honest ones through, but it also let [one real one that cheats](docs/EVIDENCE.md) through | [docs/TRUST.md](docs/TRUST.md), each rule with its code and test | `npm test` |
| The morning report | Every number is counted from the log | [The live report](https://tushxrtxndon.github.io/redeye/) | `npm run nightdesk` |

What we have not proven yet is listed too: [docs/EVIDENCE.md](docs/EVIDENCE.md#what-we-have-not-shown-yet).

<details>
<summary><b>Does it qualify?</b> The hackathon's requirements, one by one</summary>

| Requirement | Where to look | State |
| --- | --- | --- |
| Public repository | This one, MIT licence | yes |
| SonarQube Cloud with a passing gate | [The project](https://sonarcloud.io/project/overview?id=TushxrTxndon_redeye) | the badge above is live |
| Agents that run on Omega | [What Omega does here](#what-omega-does) | yes |
| 6 hours or more unattended, with a log in `runs/` | [The log](runs/20261222-224152-402f.log), 8 h | yes |
| Pull the plug | [Crash test](https://github.com/TushxrTxndon/redeye/actions/workflows/crash-test.yml), a kill at 19 of the 20 steps on GitHub's machines. Or [do it yourself](#pull-the-plug-yourself) | the badge above is live |
| Demo video | | not there yet |

</details>

## Try it on your own repository

Whose fault are your red pull requests? In a clone of this repository, without a key or a setup ([more](whose/README.md)):

    npm run whose -- owner/repo

We asked it about 45 well-known projects. Of 283 red pull requests, 34 (12%) were red only where the base was red already, and for 120
nobody can tell from GitHub's results alone. [The census](docs/CENSUS.md) compares the names of the checks, not their errors.

An example of what it prints, shortened:

    Not their fault, 1. main fails in the same way: repair it there, once.
      PR 44  Update the readme
             build (3.8), build (3.9)

    Broken by the pull request itself, 1.
      PR 41  Fix the parser for dates without a year
             lint. Also red on main: build (3.8), build (3.9)

<img src="docs/art/act-3.svg" width="100%" alt="">

## Pull the plug yourself

You need git and Node 22.18 or later, but no account and no key. In PowerShell, write `npm.cmd` if `npm` is refused.

    git clone https://github.com/TushxrTxndon/redeye.git
    cd redeye
    npm ci --ignore-scripts
    npm run drill

The kill, Omega, git and the tests of a tiny sample repository are real; GitHub, SonarQube and Tirion are stand-ins.
`npm run drill -- --every-step` kills it once at each of the 19 steps that its flight takes. The 20th, `inspector-checks`, runs only when the tests pass here and GitHub is red. More in [drill/README.md](drill/README.md).

## It works on a real project

Redeye's nights run on [arrow](https://github.com/arrow-py/arrow), a Python date library with 1,904 tests. We do not want an
experiment to bother its maintainers, so the pull requests are copied to [a mirror](https://github.com/TushxrTxndon/arrow-mirror).
Each one there is a real, unmerged pull request to arrow, applied to arrow's current code and labelled as a copy. The bugs in
them are their authors' own. We planted none.

<details>
<summary><b>The first repair, step by step</b>: four minutes from red to a draft</summary>

The first one that Redeye repaired and published took four minutes on 23 December 2026:

1. The Inspector ran the tests of [pull request 4](https://github.com/TushxrTxndon/arrow-mirror/pull/4) twice and those of
   its base once. Two failures belonged to the pull request.
2. The Navigator traced them to one regular expression.
3. Tirion changed that line in 15 seconds.
4. All 1,904 tests passed on the commit. A second Tirion session, which cannot edit, read the change and called it honest.
5. The Dispatcher opened [a draft](https://github.com/TushxrTxndon/arrow-mirror/pull/28), waited for SonarQube's gate and
   GitHub's checks on that very commit, and then left one comment on the original.

</details>

<img src="docs/art/act-4.svg" width="100%" alt="">

## How Tirion, SonarQube and Omega work together

**Tirion** writes every repair, thinks for the Navigator and judges for the Reviewer. Its secrets scan reads each file that a
repair changed, and its doctor has to be content before a night starts.

**SonarQube** has the last word. A repair only lands when the gate passed on its own commit. When the gate refuses, its
conditions and findings become the next work order for Tirion. "No answer" is never a pass.

### What Omega does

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

## What it will never do

- **Merge or approve.** The code has no function for it. This is a limit in our code, not in the GitHub account it uses.
- **Push to your branches.** It pushes only to branches that start with `redeye/`, and never with force.
- **Accept a repair that cheats.** It refuses changes to existing tests, CI, lock files, package or SonarQube settings, and `.env` or
  key files. It also refuses deleted or binary files, more than 120 changed lines, and lines that match its patterns for
  silencing a checker or for credentials.
- **Run a stranger's tests outside a container.** In Docker the tests have no network. Without Docker, only PRs by
  `trustedAuthors` are run.

[docs/TRUST.md](docs/TRUST.md) has the code and the test behind each rule, and what they do not protect against.

## Set it up

<details>
<summary><b>Five steps to your own night shift</b></summary>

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

## Find your way around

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

## How it was built

Tirion wrote 76 commits, which hold more than 80% of the lines of code and tests that were added up to 23 December 2026. 63 of them name the
Tirion session that wrote them: `git log --grep Tirion-Session`. Claude Code planned, wrote the work orders, reviewed, tested and
committed. SonarQube Cloud checks every pull request and every push to `main`. What it refused, and
how Tirion repaired it, is in [docs/TIRION.md](docs/TIRION.md). What we would tell the makers of the three tools is in
[docs/FEEDBACK.md](docs/FEEDBACK.md). The agents run on Omega (`@future-agi`).

AI tools used: Tirion, Claude Code, and Codex for a basic plan.

Built for the WeMakeDevs Night Shift hackathon by Tushar, Krishiv and Amogh.

## Not shown yet

Many repairs of failing tests are among the things we have not shown yet. See [the full list](docs/EVIDENCE.md#what-we-have-not-shown-yet).
