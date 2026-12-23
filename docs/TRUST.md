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
| Tirion may not touch a test that exists, not even its layout | [src/guards.mjs](../src/guards.mjs) | [formatter](../test/formatter.test.mjs): "Tirion may not touch a test, not even one that the formatter laid out" |
| Tirion may add one new test file, only at the path that `target.newTest` names, and only after SonarQube refused an earlier repair of the same flight for too little coverage | [src/layout.mjs](../src/layout.mjs), [src/repairs.mjs](../src/repairs.mjs) | [new-test](../test/new-test.test.mjs): "the path needs a gate that failed for coverage, in any earlier attempt" |
| A new test file of which no test runs is refused, and its tests have to pass twice | [src/inspector.mjs](../src/inspector.mjs) | [new-test](../test/new-test.test.mjs): "a new test file of which no test ran is refused, whatever the linters say of the files" |
| Only the project's own formatter may change a test that exists, one that the pull request changed itself, and only its layout. The syntax trees before and after have to be equal, except for the order of imports | [recipes/checks.py](../recipes/checks.py) | [recipes](../test/recipes-checks.test.mjs): "a formatter that changes more than the layout, or fails, leaves every file as it was" |
| A second look outside of the container compares the same change token by token | [src/layout.mjs](../src/layout.mjs) | [layout](../test/layout.test.mjs): "the check of a fix lets the layout of a test through, and nothing else in tests" |
| A repair may not touch CI, lock files, SonarQube's settings or an agent's instructions | [src/guards.mjs](../src/guards.mjs) | [guards](../test/guards.test.mjs): "refuses protected paths even when tests are allowed" |
| A repair may not silence a checker. A comment that was there may only move along with its code | [src/guards.mjs](../src/guards.mjs) | [guards](../test/guards.test.mjs): "refuses added lines that silence a checker, not removed ones" |
| A repair may not bring in a secret. Tirion's own scan looks as well | [src/tirion-checks.mjs](../src/tirion-checks.mjs) | [crew](../test/crew.test.mjs): "a secret that the repair brings in is refused, and its patch is not kept" |
| Undoing the author's work is no repair | [src/guards.mjs](../src/guards.mjs) | [crew](../test/crew.test.mjs): "a repair that only undoes the pull request is refused twice, then a person decides" |
| A repair that passes its tests once by luck does not count | [src/inspector.mjs](../src/inspector.mjs) | [crew](../test/crew.test.mjs): "a repair that passes only once is refused" |
| Without a green SonarQube gate on that very commit, nothing lands | [src/sonar.mjs](../src/sonar.mjs) | [crew](../test/crew.test.mjs): "a gate that stays red, or says nothing, never lands" |
| A check that is red on the fix alone sends it back | [src/dispatcher.mjs](../src/dispatcher.mjs) | [crew](../test/crew.test.mjs): "a check that is red on the fix alone refuses the repair, and the next order names it" |
| A check that is red on the fix and on the base, but for another reason, sends it back too. When the reasons cannot be compared, the comment says so | [src/dispatcher.mjs](../src/dispatcher.mjs) | [crew](../test/crew.test.mjs): "another error on the fix in a job that is red on the base too refuses the repair, and the next order names both errors" |
| A check that gave the author a result and was cancelled or skipped on the fix is no pass | [src/dispatcher.mjs](../src/dispatcher.mjs) | [crew](../test/crew.test.mjs): "a check that gave a result to the author and none on the fix ends the flight without a comment" |
| A draft that somebody changed after it was checked is not recommended | [src/dispatcher.mjs](../src/dispatcher.mjs) | [crew](../test/crew.test.mjs): "a draft that somebody changed after it was checked is not recommended, also after a restart" |
| A pull request is not cleared by a job that is red on the base for another reason. When the reasons cannot be compared, it says so | [src/inspector.mjs](../src/inspector.mjs) | [crew](../test/crew.test.mjs): "another error in a job that is red on the base too does not hold the flight, and both errors are named" |
| The coverage of another commit is not held against the author | [src/sonar.mjs](../src/sonar.mjs) | [sonar](../test/sonar.test.mjs): "coverage of another commit is not known, also when the analysis changes during the read" |
| When the gate passes without a new test after a refusal for coverage, the comment and the morning report say so | [src/decisions.mjs](../src/decisions.mjs) | [decisions](../test/decisions.test.mjs): "a landed draft without a new test says so when SonarQube had refused a try for its coverage" |
| No answer is never a pass | [src/repairs.mjs](../src/repairs.mjs) | [crew](../test/crew.test.mjs): "a secrets scan without an answer is no pass and no refusal" |
| When the author pushes again, the old repair is dropped | [src/dispatcher.mjs](../src/dispatcher.mjs) | [crew](../test/crew.test.mjs): "a PR that moved on before publishing is rebooked" |
| A flight and a night have a spending limit | [src/budget.mjs](../src/budget.mjs) | [budget](../test/budget.test.mjs): "a limit that is reached refuses, and one that is not does not" |
| After a crash there is still one draft and one comment | [src/github.mjs](../src/github.mjs) | [github](../test/github.test.mjs): "openFix returns an existing PR in any state without creating" |

## What this does not protect against

- **A GitHub account that can do more than Redeye.** The limits are in our code, so give it an account with few rights and protect your main branch.
- **A repair that passes every check and is still wrong.** [It has happened](DRAFT-63.md), so every repair is a draft and a person merges.
- **A new test that checks nothing.** Code sees only that it runs and passes, and the Reviewer, a model, judges the rest. It is off until `target.newTest` names a file.
- **A formatter that changes the meaning.** Our recipe compares the syntax trees; a command of your own has to do that itself. It is off until `target.format` names one.
- **What the second look at a layout cannot see:** indentation, and what a comma or a bracket meant. Our recipe's syntax trees cover both.
- **A new order of imports.** It is allowed, and in rare cases it matters. Open: read it in the draft.
- **Tirion outside of Docker.** It runs on this computer, so it may edit only the checkout it was given and gets no shell.
- **A bill above the limit.** The limit uses Tirion's estimate at list prices, and a started attempt is finished. After that no new one starts.
