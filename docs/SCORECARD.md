# Scorecard: how often does Redeye blame the wrong person?

Written by `node eval/index.mjs runs/20261222-224152-402f-summary.json --write docs/SCORECARD.md`. Do not edit it by hand.

Run `20261222-224152-402f` on TushxrTxndon/arrow-mirror, with 42 results.
The labels were read from GitHub on 2026-12-23 06:44:44 UTC. They were read AFTER the run started, on 2026-12-22 22:41:52 UTC.

## Real pull requests

The labels come from the job results of GitHub alone. The judge `output.exact` of Omega compares what Redeye said with them.

| What GitHub's jobs say | Cases | Right | Wrongly blamed | Missed | Undecided |
| --- | --- | --- | --- | --- | --- |
| `inherited`: every red test job is red on the base too | 17 | 17 of 17 (100%) | 0 | - | 0 |
| `pr-fault`: a test job is red that is green on the base | 25 | 24 of 25 (96%) | - | 0 | 1 |
| All | 42 | 41 of 42 (97%) | 0 | 0 | 1 |

- Wrongly blamed: none. Meaning: the base was broken, but Redeye said it was the pull request.
- Missed: none. Meaning: the pull request broke it, but Redeye said it was the base.
- Undecided: #56. Meaning: Redeye did not say whose fault the red tests are, for example because they were flaky or green in the sandbox.

Not scored:

- Another head commit than the labelled one: none.
- Labelled, but not in this run: #4.
- Without a label:
  - #28: Redeye opened it.
  - #32: Redeye opened it.
  - #33: Redeye opened it.
  - #34: Redeye opened it.
  - #35: Redeye opened it.
  - #37: Redeye opened it.
  - #40: Redeye opened it.
  - #42: Redeye opened it.
  - #45: Redeye opened it.
  - #49: Redeye opened it.
  - #51: Redeye opened it.
  - #53: Redeye opened it.
  - #55: Redeye opened it.

### Repairs in this run

| Tried | Landed | Accepted, not published | Refused | Not decided |
| --- | --- | --- | --- | --- |
| 21 | 9 | 0 | 12 | 0 |

| Pull request | Attempt | End | Reason |
| --- | --- | --- | --- |
| #1 | 1 | refused | Tirion changed nothing and says: "I edited nothing: the existing tests rule out this pull request's change, so no repair can keep it. The two failing tests will keep failing, and I ran no tests mysel… |
| #3 | 1 | refused | Tirion changed nothing and says: "I edited nothing. The existing tests rule out what this pull request sets out to do, so the only way to pass them is to undo it, and your rules exclude that." |
| #9 | 1 | refused | test\_arrow\_get.py: protected path test\_reproduce.py: protected path |
| #10 | 1 | refused | arrow/parser.py: silences a checker |
| #10 | 2 | refused | The SonarQube gate failed. new\_coverage is 60.0, the threshold is 80 |
| #31 | 1 | refused | Tirion changed nothing and says: "I made no edits: an existing test rules out part of what this pull request sets out to do." |
| #38 | 1 | refused | Tirion changed nothing and says: "I edited nothing. The existing tests rule out the pull request's change, and the only repair is to take it back, which your rules exclude." |
| #41 | 1 | refused | arrow/parser.py: silences a checker |
| #41 | 2 | refused | The SonarQube gate failed. new\_coverage is 42.9, the threshold is 80 |
| #48 | 1 | refused | The SonarQube gate failed. new\_coverage is 12.5, the threshold is 80 |
| #50 | 1 | refused | The SonarQube gate failed. new\_coverage is 75.0, the threshold is 80 |
| #50 | 2 | refused | The Reviewer refused it: The two lint errors needed only \`is None\` and removal of an f-string prefix, but the repair also moves the table to module level, adds a dict subclass with a \`\_\_missing\_\_\` ho… |

## Simulated traps

Here the outside world is a stand-in, so these are never added to the numbers above. This page only checks that each test
exists. Whether it passes is for `npm test` to say.

| Trap | Test | File |
| --- | --- | --- |
| After the repair fewer tests run | a repair is rejected for each way it can fall short | [test/verdict.test.mjs](../test/verdict.test.mjs) |
| The repair edits a test | an attempt the guards refuse is thrown away, and the next order says why | [test/crew.test.mjs](../test/crew.test.mjs) |
| The SonarQube scan is of an older commit | gate is pending unless the exact commit was analysed | [test/sonar.test.mjs](../test/sonar.test.mjs) |
| Redeye is killed after it wrote the comment, before that was saved | …, killed … times in one flight, finishes it once | [test/restart.test.mjs](../test/restart.test.mjs) |

## What this does not measure

- The sandbox uses Python 3.12, but the labels also use these jobs: ubuntu-latest (3.14), Linting. What is red only there cannot be reproduced in the sandbox. This measures who is blamed, not every platform.
- The SonarQube job is not a test job. It never decides a label, and a verdict that is only about SonarQube counts as undecided.
