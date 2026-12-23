# The drill: pull the plug yourself

The drill stops Redeye in the middle of a job, starts it again, and checks that it goes on without repeating finished work.
After `git clone` and `npm ci` it needs no account, no key, no Docker and no network. Git has to be installed.

**Real:** Redeye's steps, saved state, checks and report; Omega; git, on a tiny repository made for the drill; the tests of
that repository; the process, which is killed with SIGKILL.

**Stand-ins:** GitHub and the SonarQube gate are files on your disk; the gate and GitHub's checks are always green on a repair. Tirion is a small program with one known edit and one
known review. With `--tirion` the installed Tirion does that work, which needs its account and the network.

## Commands

| Command | What it does |
| --- | --- |
| `npm run drill` | One clean flight, then one that is killed during the repair and started again |
| `npm run drill -- --every-step` | One flight for every step, each killed at its own step, four at a time |
| `npm run drill -- --at <step>` | Kills at this step; the clean flight shows the names |
| `npm run drill -- --by-hand` | One slow flight that you stop yourself |
| `npm run drill -- --tirion` | Uses the installed Tirion; goes with each of the others |

The exit code is 0 only if every check passed. After a failed check the flights are kept, and the drill prints where.

## Pull the plug by hand

1. Run `npm run drill -- --by-hand`. A clean flight comes first; then the drill names the process to stop.
2. Press Ctrl+C, close the window, or end that process, for example in the task manager.
3. Run the same command again. It goes on with your flight and then prints the checks. You can stop it more than once.

## Pull the plug on a real night

`npm run night` runs `watch` with your config and starts it again when it dies: after 10 seconds, then after longer pauses of up
to 10 minutes. It stops when the night is over or at Ctrl+C, and when Redeye ends three times in a row without ever opening a
shift. Once a shift is open, an outage does not end the night: the watchman tries until its hours are over.

`npm run night -- --plug 3` also kills Redeye three times with SIGKILL. The moments are drawn when the shift opens, in the first
third of the night, and written down before the first one comes. Each kill waits until a step is running in a flight that
was not killed yet, and is skipped if there is none any more. Here nothing is a stand-in: GitHub, SonarQube and Tirion are the ones in your config.

`runs/<runId>-watchman.jsonl` holds one line for everything the watchman did. An `ended` with `"planned": false` and a code
other than 0 was an accident.

## Read the receipt

Each finished drill writes `drill-receipt.json` in the folder you started it from. Git ignores it.

- `verdict` and `passed`: the result. `versions`: the Redeye commit, Omega, Node and system. `standIns`: what was not real.
- `clean`: the flight nobody stopped, with its steps.
- `kills`: one entry for each kill, with times and process ids. `kept` are the steps that were finished, `cut` is the one
  that was cut off, `repeated` is what ran again. Good is when `repeated` holds nothing but the step in `cut`.
- `checks`: the five checks of that kill, each with `passed` and a `detail` in words.
