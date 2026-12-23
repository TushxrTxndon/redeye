# What Redeye may not do, and what stops it

Redeye runs while nobody watches, on code written by strangers, with a model that can be wrong. So the rules below are
code, not prompts. Each one names the file that enforces it and a test that fails without it. `test/trust.test.mjs` fails
when a test named here no longer exists.

| Rule | Enforced in | Test |
| --- | --- | --- |
| It never merges, approves or marks a pull request ready | [src/github.mjs](../src/github.mjs) has no such call | [no-merge](../test/no-merge.test.mjs): "a flight that lands merges nothing, approves nothing and pushes only to a branch of its own" |
| Nobody can add such a call unnoticed | | [no-merge](../test/no-merge.test.mjs): "no source file names a command that merges, approves, marks ready or forces" |
| It pushes only to new `redeye/` branches, and never by force | [src/git.mjs](../src/git.mjs) | [git](../test/git.test.mjs): "push only creates redeye branches, is repeatable and never forces" |
| Publishing is off until the config or `REDEYE_PUBLISH` turns it on | [src/config.mjs](../src/config.mjs) | [crew](../test/crew.test.mjs): "without publishing the flight is cleared, and nothing leaves this machine" |
| A stranger's tests run in Docker, without network and with limits | [src/sandbox.mjs](../src/sandbox.mjs) | [sandbox](../test/sandbox.test.mjs): "docker mode isolates the run and names each container" |
| A program that a pull request plants in the checkout is not started | [src/tirion.mjs](../src/tirion.mjs) | [mechanic](../test/mechanic.test.mjs): "a program planted in the checkout is never started" |
| A repair may not touch tests, unless the config allows it | [src/guards.mjs](../src/guards.mjs) | [guards](../test/guards.test.mjs): "refuses test paths unless allowed" |
| A repair may not touch CI, lock files, SonarQube's settings or an agent's instructions | [src/guards.mjs](../src/guards.mjs) | [guards](../test/guards.test.mjs): "refuses protected paths even when tests are allowed" |
| A repair may not silence a checker. A comment that was there may only move along with its code | [src/guards.mjs](../src/guards.mjs) | [guards](../test/guards.test.mjs): "refuses added lines that silence a checker, not removed ones" |
| A repair may not bring in a secret. Tirion's own scan looks as well | [src/tirion-checks.mjs](../src/tirion-checks.mjs) | [crew](../test/crew.test.mjs): "a secret that the repair brings in is refused, and its patch is not kept" |
| Undoing the author's work is no repair | [src/guards.mjs](../src/guards.mjs) | [crew](../test/crew.test.mjs): "a repair that only undoes the pull request is refused twice, then a person decides" |
| A repair that passes its tests once by luck does not count | [src/inspector.mjs](../src/inspector.mjs) | [crew](../test/crew.test.mjs): "a repair that passes only once is refused" |
| Without a green SonarQube gate on that very commit, nothing lands | [src/sonar.mjs](../src/sonar.mjs) | [crew](../test/crew.test.mjs): "a gate that stays red, or says nothing, never lands" |
| A check that is red on the fix alone sends it back | [src/dispatcher.mjs](../src/dispatcher.mjs) | [crew](../test/crew.test.mjs): "a check that is red on the fix alone refuses the repair, and the next order names it" |
| No answer is never a pass | [src/repairs.mjs](../src/repairs.mjs) | [crew](../test/crew.test.mjs): "a secrets scan without an answer is no pass and no refusal" |
| When the author pushes again, the old repair is dropped | [src/dispatcher.mjs](../src/dispatcher.mjs) | [crew](../test/crew.test.mjs): "a PR that moved on before publishing is rebooked" |
| A flight and a night have a spending limit | [src/budget.mjs](../src/budget.mjs) | [budget](../test/budget.test.mjs): "a limit that is reached refuses, and one that is not does not" |
| After a crash there is still one draft and one comment | [src/github.mjs](../src/github.mjs) | [github](../test/github.test.mjs): "openFix returns an existing PR in any state without creating" |

## What this does not protect against

- The limits are in Redeye's code, not in the GitHub account it uses. Give it an account that can do no more than it needs,
  and protect your main branch.
- The guards know common tricks, not all of them. A repair that passes every check can still be wrong. That is why it is a
  draft, and why a person merges it.
- Tirion runs on this computer, not in Docker. It may edit the checkout it was given and gets no shell.
- The spending limit uses Tirion's own estimate at list prices. An attempt that has started is finished.
