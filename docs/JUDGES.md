# Redeye in five minutes

Redeye watches a repository at night, looks for pull requests with failing checks, tries to repair them, and offers each
repair as a draft pull request that a person has to merge.

The proof for each claim, and what we have not shown yet, is in [EVIDENCE.md](EVIDENCE.md).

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

The night will be recorded on 23 December 2026. **It is not there yet.** Until then `npm run blackbox` only says that there is
no night to read. Afterwards it compares our log with the public records of GitHub and SonarQube, and gives each claim one word:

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
