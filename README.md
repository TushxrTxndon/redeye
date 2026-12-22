# Redeye

Redeye works through a repository's red pull requests overnight, finds out whose fault each failure is, has Tirion repair the real ones, and opens draft fix PRs that a person merges.

[Report site](https://tushxrtxndon.github.io/redeye/) · [For judges](docs/JUDGES.md) · [Evidence for each claim](docs/EVIDENCE.md)

## Pull the plug yourself

You need git and Node 22.18 or later, but no account and no key. In PowerShell, write `npm.cmd` if `npm` is refused.

    git clone https://github.com/TushxrTxndon/redeye.git
    cd redeye
    npm ci --ignore-scripts
    npm run drill

The kill, Omega, git and the tests of a tiny sample repository are real; GitHub, SonarQube and Tirion are stand-ins.

## How a night goes

```mermaid
flowchart LR
  A[Inspector: whose fault?] --> N[Navigator: likely cause]
  N --> M[Mechanic = Tirion: repair]
  M --> P[Inspector: run the tests]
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

## What it will never do

- **Merge or approve.** The code has no function for it. This is a limit in our code, not in the GitHub account it uses.
- **Push to your branches.** It pushes only to branches that start with `redeye/`, and never with force.
- **Accept a repair that breaks these rules.** It refuses changes to tests, CI, lock files, package or SonarQube settings,
  and `.env` or key files. It also refuses deleted or binary files, more than 120 changed lines, and lines that match its
  patterns for silencing a checker or for credentials.
- **Run a stranger's tests outside a container.** In Docker the tests have no network. Without Docker, only PRs by
  `trustedAuthors` are run.

## Set it up

You need Node 22.18 or later, git, `gh` signed in (`gh auth login`), Docker running, and Tirion installed and signed in.

1. In a clone of this repository, run `npm ci --ignore-scripts`.
2. Copy `redeye.config.example.json` to `redeye.config.json`.
3. Fill in `target`: `repo`, `base`, `test` (the test command), `junit` (the JUnit report it writes) and `image`. The image must hold everything the tests need, because they run without network. Pull or build it first.
4. Fill in `sonar.project`. If the project is private, set `SONAR_TOKEN` in the environment.
5. Check the setup, try one pull request, then start a night:

       node src/index.mjs doctor
       node src/index.mjs once --pr 12
       node src/index.mjs watch

`once` and `watch` make the same checks as `doctor` first, and start nothing if one of them finds a problem. `watch` runs for `hours` (6.5 in the example). Pull requests from forks are skipped. Publishing is off at first: repairs stay on your machine. To switch it on, set `"publish": true` in the config or `REDEYE_PUBLISH=true` in the environment.

## Go on after a crash

Run the same command again. It goes on after the last saved step; a step that was cut off runs again. If the hours of a `watch` are over, it closes that night and starts a new one.

## Other commands

- `npm run blackbox` checks a recorded night against the public records of GitHub and SonarQube.
- `npm run nightdesk` builds the report site in `site/` from the nights in `runs/`.
- `npm run drill` kills Redeye during a repair and checks that it goes on. More in [drill/README.md](drill/README.md).

## How it was built

Tirion (Sonar) wrote the code of the commits that say so. Omega (`@future-agi`) runs the agents. SonarQube Cloud checks every pull request and every push to `main`. Claude Code planned, reviewed, tested and committed.

Built for the WeMakeDevs Night Shift hackathon by Tushar, Krishiv and Amogh.

## Not shown yet

The long night is among the things we have not shown yet. See [the full list](docs/EVIDENCE.md#what-we-have-not-shown-yet).
