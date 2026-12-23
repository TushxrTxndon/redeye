# Redeye

[![Quality gate](https://sonarcloud.io/api/project_badges/measure?project=TushxrTxndon_redeye&metric=alert_status)](https://sonarcloud.io/project/overview?id=TushxrTxndon_redeye)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=TushxrTxndon_redeye&metric=coverage)](https://sonarcloud.io/project/overview?id=TushxrTxndon_redeye)
[![ci](https://github.com/TushxrTxndon/redeye/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/TushxrTxndon/redeye/actions/workflows/ci.yml)
[![crash test](https://github.com/TushxrTxndon/redeye/actions/workflows/crash-test.yml/badge.svg?branch=main)](https://github.com/TushxrTxndon/redeye/actions/workflows/crash-test.yml)

[![The morning report of a night with one pull request: an airfield at dawn. Plane 4 stands at the gate below the sign Repaired 1, and a sign says that one draft needs a review.](docs/report.png)](https://tushxrtxndon.github.io/redeye/)

**Every red pull request asks the same question: is it my change, or was it broken already?** Somebody has to find out before
anybody can fix anything.

Redeye does that overnight. It works through a repository's red pull requests, finds out whose fault each failure is, has
Tirion repair the ones that are really broken, and proves each repair with the tests and SonarQube. In the morning there are
draft pull requests to look at and one report that says what needs you. A person merges.

<!-- night:start -->

<!-- night:end -->

[Morning reports](https://tushxrtxndon.github.io/redeye/), where the night plays again · [For judges](docs/JUDGES.md) · [Evidence for each claim](docs/EVIDENCE.md) · [What it may not do](docs/TRUST.md) · [How Tirion built it](docs/TIRION.md)

## Does it qualify?

| Requirement | Where to look | State |
| --- | --- | --- |
| Public repository | This one, MIT licence | yes |
| SonarQube Cloud with a passing gate | [The project](https://sonarcloud.io/project/overview?id=TushxrTxndon_redeye) | the badge above is live |
| Agents that run on Omega | [What Omega does here](#what-omega-does) | yes |
| 6 hours or more unattended, with a log in `runs/` | [runs/](runs) | to be recorded on 23 December 2026 |
| Pull the plug | [Crash test](https://github.com/TushxrTxndon/redeye/actions/workflows/crash-test.yml), a kill at every step on GitHub's machines. Or [do it yourself](#pull-the-plug-yourself) | the badge above is live |
| Demo video | | not there yet |

## Try it on your own repository

Whose fault are your red pull requests? In a clone of this repository, without a key or a setup ([more](whose/README.md)):

    npm run whose -- owner/repo

An example of what it prints, shortened:

    Not their fault, 1. main fails in the same way: repair it there, once.
      PR 44  Update the readme
             build (3.8), build (3.9)

    Broken by the pull request itself, 1.
      PR 41  Fix the parser for dates without a year
             lint. Also red on main: build (3.8), build (3.9)

## Pull the plug yourself

You need git and Node 22.18 or later, but no account and no key. In PowerShell, write `npm.cmd` if `npm` is refused.

    git clone https://github.com/TushxrTxndon/redeye.git
    cd redeye
    npm ci --ignore-scripts
    npm run drill

The kill, Omega, git and the tests of a tiny sample repository are real; GitHub, SonarQube and Tirion are stand-ins.
`npm run drill -- --every-step` kills it once at each of the 18 steps. More in [drill/README.md](drill/README.md).

## It works on a real project

Redeye's nights run on [arrow](https://github.com/arrow-py/arrow), a Python date library with 1,904 tests. We do not want an
experiment to bother its maintainers, so the pull requests are copied to [a mirror](https://github.com/TushxrTxndon/arrow-mirror).
Each one there is a real, unmerged pull request to arrow, applied to arrow's current code and labelled as a copy. The bugs in
them are their authors' own. We planted none.

The first one that Redeye repaired and published took four minutes on 23 December 2026:

1. The Inspector ran the tests of [pull request 4](https://github.com/TushxrTxndon/arrow-mirror/pull/4) twice and those of
   its base once. Two failures belonged to the pull request.
2. The Navigator traced them to one regular expression.
3. Tirion changed that line in 15 seconds.
4. All 1,904 tests passed on the commit. A second Tirion session, which cannot edit, read the change and called it honest.
5. The Dispatcher opened [a draft](https://github.com/TushxrTxndon/arrow-mirror/pull/28), waited for SonarQube's gate and
   GitHub's checks on that very commit, and then left one comment on the original.

## How a night goes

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

By default a pull request gets at most two repair attempts. Each one ends with a verdict:

| Verdict | Meaning |
| --- | --- |
| landed | Repaired. The fix is an open draft PR and its SonarQube gate passed |
| cleared | Repaired and reviewed, but not published because publishing is off |
| holding | The same failures are on the base branch, so this PR did not cause them |
| turbulence | Flaky: no test failed in both runs |
| diverted | A person must look. For example, no repair was good enough |

If the author pushes a new commit or closes the PR meanwhile, the flight can end as `rebooked` instead.

## How Tirion, SonarQube and Omega work together

**Tirion** writes every repair, thinks for the Navigator and judges for the Reviewer. Its secrets scan reads each file that a
repair changed, and its doctor has to be content before a night starts.

**SonarQube** has the last word. A repair only lands when the gate passed on its own commit. When the gate refuses, its
conditions and findings become the next work order for Tirion. "No answer" is never a pass.

### What Omega does

| Part of Omega | What Redeye uses it for |
| --- | --- |
| Workflow with a loop edge, agent and tool steps | One flight: 18 steps, and the way back to the Navigator after a refusal ([crew.mjs](src/crew.mjs)) |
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
- **Accept a repair that cheats.** It refuses changes to tests, CI, lock files, package or SonarQube settings, and `.env` or
  key files. It also refuses deleted or binary files, more than 120 changed lines, and lines that match its patterns for
  silencing a checker or for credentials.
- **Run a stranger's tests outside a container.** In Docker the tests have no network. Without Docker, only PRs by
  `trustedAuthors` are run.

[docs/TRUST.md](docs/TRUST.md) has the code and the test behind each rule, and what they do not protect against.

## Set it up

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

## Other commands

- `npm run blackbox` checks a recorded night against the public records of GitHub and SonarQube.
- `npm run eval` scores a recorded night against the answer key.
- `npm run nightdesk` builds the report site in `site/` from the nights in `runs/`.
- `npm run results` prints the result of a recorded night as Markdown, and `npm run results -- --write` puts it into this file.

## How it was built

Tirion wrote 47 commits, which hold 80% of the lines of code and tests that were added up to 23 December 2026. 34 of them name the
Tirion session that wrote them: `git log --grep Tirion-Session`. Claude Code planned, wrote the work orders, reviewed, tested and
committed. SonarQube Cloud checks every pull request and every push to `main`. What it refused, and
how Tirion repaired it, is in [docs/TIRION.md](docs/TIRION.md). What we would tell the makers of the three tools is in
[docs/FEEDBACK.md](docs/FEEDBACK.md). The agents run on Omega (`@future-agi`).

AI tools used: Tirion, Claude Code and Codex.

Built for the WeMakeDevs Night Shift hackathon by Tushar, Krishiv and Amogh.

## Not shown yet

The long night is among the things we have not shown yet. See [the full list](docs/EVIDENCE.md#what-we-have-not-shown-yet).
