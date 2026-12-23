<a href="https://tushxrtxndon.github.io/redeye/#tour"><img src="art/banner.svg" width="100%" alt="An anime title page with two large red eyes, the night controller Akane and three small planes."></a>

# Redeye in five minutes

**Short on time? [Take the tour](https://tushxrtxndon.github.io/redeye/#tour).** Five stops in your browser, nothing to install, and every number in it is counted from the log of the real night.

Redeye watches a repository at night, looks for pull requests with failing checks, tries to repair them, and offers each
repair as a draft pull request that a person has to merge.

The proof for each claim, and what we have not shown yet, is in [EVIDENCE.md](EVIDENCE.md).

## Where to look for what

| You judge | Look at |
| --- | --- |
| Tirion and SonarQube in our own work | [What SonarQube refused and how Tirion repaired it, where Tirion fell short, and every session](TIRION.md). [Pull request 1](https://github.com/TushxrTxndon/redeye/pull/1), where the gate refused our code first. [The project on SonarQube Cloud](https://sonarcloud.io/project/overview?id=TushxrTxndon_redeye) |
| Omega | [What each part does, with the numbers of the night](OMEGA.md), and [the crash test](https://github.com/TushxrTxndon/redeye/actions/workflows/crash-test.yml) |
| All three together | [One repair of a failing test](https://github.com/TushxrTxndon/arrow-mirror/pull/32): Omega ran it, Tirion wrote it, and the author heard of it only after the gate had passed. [Another one](https://github.com/TushxrTxndon/arrow-mirror/pull/49) was refused by SonarQube first. It passed on the second try without a new test, so read [what we say about it](../README.md#the-night-of-23-december-2026) |
| Would a team leave it running? | [What it may not do, with the test for each rule](TRUST.md). [How well it tells an honest repair from one that cheats](REVIEWER.md). Or ask about [a repository of your own](../README.md#try-it-on-your-own-repository), without any setup |
| The morning report | [The last night](https://tushxrtxndon.github.io/redeye/). Press "The night in 20 seconds", or [take the tour](https://tushxrtxndon.github.io/redeye/#tour). Click the eyes to go back to the night |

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

The night lasted 8 hours: [the result](../README.md#the-night-of-23-december-2026), [the log](../runs/20261222-224152-402f.log),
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
