<a href="https://tushxrtxndon.github.io/redeye/#tour"><img src="art/banner.svg" width="100%" alt="An anime title page with two large red eyes, the night controller Akane and three small planes."></a>

# Redeye in five minutes

**Start here: [watch the demo, 2 min 56 s](https://www.youtube.com/watch?v=NDQpavFLEqk).** We kill Redeye in the middle of a repair, and it comes back.

**Prefer to click? [Take the tour](https://tushxrtxndon.github.io/redeye/#tour).** Five stops in your browser, nothing to install, and every number in it is counted from the log of the real night.

Redeye watches a repository at night, looks for pull requests with failing checks, tries to repair them, and offers each
repair as a draft pull request that a person has to merge.

The proof for each claim, and what we have not shown yet, is in [EVIDENCE.md](EVIDENCE.md).

## Where to look for what

| You judge | The strongest fact | Look at |
| --- | --- | --- |
| Tirion and SonarQube in our own work | **SonarQube refused three of our own pull requests, and Tirion repaired each cause.** Tirion wrote 90 commits, with about 90% of the lines of code and tests | [What was refused, what Tirion changed, where it fell short](TIRION.md). [Pull request 1](https://github.com/TushxrTxndon/redeye/pull/1), refused first and then passed. [The project on SonarQube Cloud](https://sonarcloud.io/project/overview?id=TushxrTxndon_redeye) |
| Omega | **Killed twice while Tirion was writing a repair, Redeye was back after 10 and 9 seconds, in the same Tirion session.** In the crash test on GitHub's machines, 202 kills in 11 runs repeated no finished step | [The kills, and what each part of Omega does](OMEGA.md). [The crash test](https://github.com/TushxrTxndon/redeye/actions/workflows/crash-test.yml) |
| All three together | **SonarQube refused [draft 68](https://github.com/TushxrTxndon/arrow-mirror/pull/68) at 64.7% coverage of new code. The reason went back as Tirion's next order, Tirion added 9 tests, and SonarQube passed the same draft at 100%.** Omega ran the loop | [Draft 67](https://github.com/TushxrTxndon/arrow-mirror/pull/67) went from 75% to 100% in the same way. [Draft 32](https://github.com/TushxrTxndon/arrow-mirror/pull/32) repaired a failing test in one try. [The log](../runs/20261223-112556-4bed.log) of drafts 67 and 68 |
| Would a team leave it running? | **It has no way to merge.** It caught 13 of 13 planted repairs that cheat and passed 9 of 9 honest ones. One real repair that was wrong got through, and [we changed the Reviewer](DRAFT-63.md) | [Each rule with its test](TRUST.md). [The planted repairs](REVIEWER.md). Or ask about [a repository of your own](../whose/README.md), without a key or a setup |
| The morning report | **42 red pull requests on one page, every number counted from the log.** It says what waits for you | [The last night](https://tushxrtxndon.github.io/redeye/). Press "The night in 20 seconds", or [take the tour](https://tushxrtxndon.github.io/redeye/#tour). Click the eyes to go back to the night. It also comes [as a chat message, an email, one page, a voice note and a comic strip](../README.md#the-morning-report-your-way) |

## Pull the plug yourself

You need git and Node 22.18 or later. You need no account and no key. Only the first two commands use the network.

    git clone https://github.com/TushxrTxndon/redeye.git
    cd redeye
    npm ci --ignore-scripts
    npm run drill

If PowerShell refuses to start `npm`, write `npm.cmd` instead.

What you will see: one flight (the repair of one pull request) that nobody stops. Then a second one, which is killed during
the repair and started again. Then five checks: was the process really killed, did the same shift go on, did any finished
step run again, did the flight end like the first one, was anything left behind.

| Command | What it does |
| --- | --- |
| `npm run drill -- --by-hand` | You stop the flight yourself. Run the same command again, and it goes on |
| `npm run drill -- --every-step` | One flight for every step, each killed at its own step. This takes longer |

**Real:** the kill, Omega (which runs the steps and saves them), git, and the tests of a tiny sample repository.
**Stand-ins:** GitHub and SonarQube are files on your disk. Tirion, which writes the repairs, is a small program with one
known edit and one known review. More in [drill/README.md](../drill/README.md).

## Check our night

The night lasted 8 hours, and all 62 claims were confirmed: [the report](../runs/20261222-224152-402f-report.md), [the log](../runs/20261222-224152-402f.log),
[the check](../runs/20261222-224152-402f-blackbox.json). To repeat the check, run `npm run blackbox -- 20261222-224152-402f`. Without a token in
`GH_TOKEN`, GitHub's limit leaves about 11 of the 62 claims "not checked".

`npm run blackbox` compares a log with the public records of GitHub and SonarQube, and gives each claim one word:

- **confirmed**: what it read agrees with the claim.
- **contradicted**: what it read disagrees with the claim.
- **not checked**: it could not read enough to decide. This is not a pass.

## Who hands what to whom

| From | To | What |
| --- | --- | --- |
| Inspector | Navigator | Failing tests or SonarQube findings to explain |
| Navigator | Mechanic | The likely cause, or the failure without advice |
| Mechanic | Inspector | A repair to prove |
| Inspector | Reviewer | A repair that passes the tests, to judge |
| Reviewer | Dispatcher | An honest repair to publish |
| Whoever refused the repair | Navigator | The reasons, for another try |

The list is in [src/handoffs.mjs](../src/handoffs.mjs).
