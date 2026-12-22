# Evidence

Each claim, and what you can open now to check it. New here? Start with [JUDGES.md](JUDGES.md).

| Claim | Proof | Link |
| --- | --- | --- |
| SonarQube refused our own code, Tirion repaired it, and the gate passed | Rule `jssecurity:S8707`, path traversal. The first commit was refused, the second passed | [Pull request 1](https://github.com/TushxrTxndon/redeye/pull/1) |
| Four earlier SonarQube findings were repaired | One commit, for the rules S4036, S2871 and S8786 | [Commit b5d4a3f](https://github.com/TushxrTxndon/redeye/commit/b5d4a3f) |
| Redeye goes on after a real kill without repeating finished steps | The drill. On 22 December 2026 it killed Redeye at each of its 17 steps on Windows, and no finished step was repeated. GitHub, SonarQube and Tirion were stand-ins | [Run it yourself](JUDGES.md#pull-the-plug-yourself) |
| The same, killed many times in one flight | A test kills the process 8 times in one flight and 7 times in another. Everything around Redeye is a stand-in there, git too. A call cut off after it took effect, but before it was saved, is made again; there is still one fix pull request and one comment | [test/restart.test.mjs](../test/restart.test.mjs) |
| Redeye has no way to merge | See below: the code and two tests, but no single test that proves it | [src/github.mjs](../src/github.mjs) |

## Redeye cannot merge: what shows it

- [src/github.mjs](../src/github.mjs) is Redeye's only way to change something on GitHub besides `git push`. It can open a
  draft pull request and write or edit its own comment. It has no function that merges or approves.
- [test/github.test.mjs](../test/github.test.mjs): "openFix creates a draft with the body on stdin" checks that a fix is opened as a draft.
- [test/git.test.mjs](../test/git.test.mjs): "push only creates redeye branches, is repeatable and never forces" checks that a push
  to `main` is refused.

This is a limit in our code, not in the GitHub account it uses. No test yet fails if somebody adds a merge function.

## What we have not shown yet

- The long night. It is to be recorded on 23 December 2026.
- A repair of a copied pull request that SonarQube refused first.
- A real kill with the real Tirion. In the drill runs named above, Tirion was a stand-in.

## How it was built

- Tirion wrote the code of the commits that say "Written by Tirion". Ten of them name the model claude-opus-5-6. One, b5d4a3f,
  names claude-sonnet-5-6.
- Claude Code planned, reviewed, tested and committed.
- Not every commit says who wrote it. Up to commit 251045d there are 23 commits besides merges, and 12 of them have no such line.
  Eleven of those 12 name Claude Opus 5.6 as co-author; 251045d names nobody.
