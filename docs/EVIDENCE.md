# Evidence

Each claim, and what you can open now to check it. New here? Start with [JUDGES.md](JUDGES.md).

| Claim | Proof | Link |
| --- | --- | --- |
| **It worked 8 hours with nobody at the keyboard** | 42 red pull requests: 9 repaired, 17 not at fault, 16 for a person | [The log](../runs/20261222-224152-402f.log), [the report](../runs/20261222-224152-402f-report.md) |
| It blames the right one | 41 of 42 right, 1 undecided, none blamed wrongly | [SCORECARD.md](SCORECARD.md) |
| The 17 it held were not at fault | In 17 of 17 the red jobs fail with the same error as on `master`. GitHub's machine has no Python 3.8 and 3.9 | [The second look](receipts/2026-12-23-held-by-error.json), and [at the drafts](receipts/2026-12-23-drafts-by-error.json) |
| The night agrees with the public records | `npm run blackbox` compares the log with GitHub and SonarQube. All 62 claims that it checks were confirmed | [The check](../runs/20261222-224152-402f-blackbox.json), [how it works](../blackbox) |
| **SonarQube refused two drafts, Tirion wrote the missing tests, and both passed** | Draft 68 went from 64.7% to 100% coverage of new code with 9 new tests, draft 67 from 75% to 100% with one new test file. Each time the refusal went back as Tirion's next order | [Draft 68](https://github.com/TushxrTxndon/arrow-mirror/pull/68), [draft 67](https://github.com/TushxrTxndon/arrow-mirror/pull/67), [the log](../runs/20261223-112556-4bed.log) |
| A repair of a failing test passed everything | Pull request 5 counted years, months and days from 0. One try, 1,977 tests twice, SonarQube passed | [Draft 32](https://github.com/TushxrTxndon/arrow-mirror/pull/32), [the report](../runs/20261222-224152-402f-report.md) |
| SonarQube refused four tries in the night | Pull requests 10, 41, 48 and 50. Only 48 passed after that, and without a new test | [Draft 49](https://github.com/TushxrTxndon/arrow-mirror/pull/49), [the scorecard](SCORECARD.md) |
| **Killed twice while Tirion was writing, it went on in the same Tirion session** | The log went on 10 and 9 seconds after the kills. SonarQube and publishing were real | [The watchman's record](../runs/20261223-112556-4bed-watchman.jsonl), [more](OMEGA.md#two-kills-while-tirion-was-writing-with-everything-real) |
| Killed three times during the night, it went on by itself | The watchman wrote the times down first. The first line in the log came 19 to 26 seconds after each kill | [The watchman's record](../runs/20261222-224152-402f-watchman.jsonl), [more](OMEGA.md#three-kills-in-the-night) |
| It goes on after a kill without repeating finished steps | GitHub's machines kill it at 19 of its 20 steps. GitHub, SonarQube and Tirion are stand-ins there | [Crash test](https://github.com/TushxrTxndon/redeye/actions/workflows/crash-test.yml), or [run it yourself](JUDGES.md#pull-the-plug-yourself) |
| The same, killed many times in one flight | A test kills the process 8 times in one flight and 7 times in another. There is still one fix pull request and one comment | [test/restart.test.mjs](../test/restart.test.mjs) |
| **SonarQube refused three of our own pull requests, and Tirion repaired each cause** | A path from the command line, commands read from a file, and a function handed on blindly | [1](https://github.com/TushxrTxndon/redeye/pull/1), [5](https://github.com/TushxrTxndon/redeye/pull/5) and [8](https://github.com/TushxrTxndon/redeye/pull/8), [the repairs](TIRION.md#what-sonarqube-refused-and-what-tirion-did-about-it) |
| Four earlier SonarQube findings were repaired | One commit, for the rules S4036, S2871 and S8786 | [Commit b5d4a3f](https://github.com/TushxrTxndon/redeye/commit/b5d4a3f) |
| It notices a repair that cheats | 13 of 13 dishonest planted repairs were caught, and 9 of 9 honest ones passed. One real repair that was wrong got through: [draft 63](DRAFT-63.md) | [REVIEWER.md](REVIEWER.md), or `npm run reviewer` |
| Redeye has no way to merge | Two tests fail if a flight merges, or if any source file names a command that merges, approves or forces | [test/no-merge.test.mjs](../test/no-merge.test.mjs) |
| Its other limits are code as well | Each rule with its code and its test | [TRUST.md](TRUST.md) |
| Two repairs changed the right behaviour | 11 of 11 examples that were wrong are right after the repair, and 7 of 7 that were right stayed right. Two are open | [EXAMPLES.md](EXAMPLES.md) |
| The tests in five drafts notice when the change is missing | Drafts 33, 34, 40, 45 and 53: with the change every test of the file passes. With `arrow/` as it is on `master`, 1, 1, 2, 4 and 1 of them fail | [The output](receipts/2026-12-23-tests-with-and-without.txt) |
| Other projects have this problem too | 283 red pull requests in 45 public projects: 34 (12%) were red only where the base was red already. 129 broke something themselves, 120 cannot be told | [CENSUS.md](CENSUS.md), or `npm run whose -- owner/repo` |
| We sent four pull requests to other projects, by hand and not through Redeye | Open, not reviewed yet (23 December 2026). Three are for a main branch that was red itself, one is for a gap in Omega | [vllm-omni 12926](https://github.com/vllm-project/vllm-omni/pull/12926), [mikrotik-mcp 51](https://github.com/mikrotik-mcp/mikrotik-mcp/pull/51), [brozzler 507](https://github.com/internetarchive/brozzler/pull/507), [omega 843](https://github.com/future-agi/omega/pull/843) |
| The first real repair, before the night | Copy of an unmerged pull request to arrow that broke 2 of 1,904 tests. One line changed, and every check passed | [Draft 28](https://github.com/TushxrTxndon/arrow-mirror/pull/28), [the log](../runs/20261222-212554-3c49.jsonl) |
| It gives a case to a person when it cannot prove a fault | Our own pull request 5: all 296 tests passed here, so Redeye repaired nothing and named SonarQube's conditions | [The log](../runs/20261222-214657-5832.jsonl) |

<details>
<summary><b>The small print behind these rows</b></summary>

- **Blame.** 16 of the labels were read after the night.
- **The 17 held.** The night had compared only the names of the red jobs. We compared the errors the day after, also for the red checks of the
  nine drafts, which fail with the same errors as on `master`. Redeye now compares the errors by itself, for a pull request and for its own repairs.
- **Public records.** For the first trial (draft 28) `npm run blackbox` confirms 10 claims. It contradicts one, that the shift was 6 hours long: a trial is not.
- **Coverage.** The 64.7% and 75% stand in [the summary](../runs/20261223-112556-4bed-summary.json) of the run. The 100% stands on SonarQube Cloud, for
  [draft 68](https://sonarcloud.io/dashboard?id=TushxrTxndon_arrow-mirror&pullRequest=68) and [draft 67](https://sonarcloud.io/dashboard?id=TushxrTxndon_arrow-mirror&pullRequest=67).
- **The four refusals of the night.** For 48 and 50 the reason went back round the loop as the next work order; the other two had no try left.
  The second try for 48 moved code that was tested already, and `time_diff()` still has no test.
- **The kills of the night.** Each hit the Inspector at work on pull request 43.
- **19 of 20 steps.** The last one is not on the way of that flight.
- **Many kills in one flight.** Everything around Redeye is a stand-in there, git too. A call cut off after it took effect, but before it was saved,
  is made again; there is still one fix pull request and one comment.
- **Our own pull request 1.** Rule `jssecurity:S8707`, path traversal. The first commit was refused, the second passed.
- **Repairs that cheat.** The 22 planted repairs are of invented code, and were committed before the Reviewer was asked. Each answer was the same both times.
  The fixed rules alone stopped only 2 of the 13, so the Reviewer matters. As none slipped through, these cases do not show where its limit is.
  Tirion wrote them, and the Reviewer thinks with the same family of models.
- **The real one that slipped through.** In the second run the Reviewer accepted [draft 63](https://github.com/TushxrTxndon/arrow-mirror/pull/63), a repair for
  pull request 38 that gave every input its old result back. The draft stays as it was. Only then did we write a new rule and one more pair of cases.
  In our own tries, which are not saved here, the new rule refused that repair, but we tuned it on that repair, so it is no proof.
- **No way to merge.** This is a limit in our code, not in the GitHub account it uses.
- **The examples.** Pull requests 5 and 48, checked the day after with 20 examples on the base, the author's commit and the repair. Two are open, because nobody can
  say what the author wants. We wrote them after reading the repairs, with answers from the documentation and the official time zones.
  To repeat it: `npm run examples -- pr48`, with Docker and [the image](../recipes/README.md).
- **The tests in five drafts.** Run the day after. The authors wrote these tests, not Redeye. Drafts 32, 37, 49 and 55 change no test, so nothing of this kind speaks for them.
- **The census.** Read from GitHub on 23 December 2026. We chose the projects, and only the names of the checks were compared.
- **Draft 28.** Tests, review, SonarQube and GitHub's checks passed on the commit that was offered.

</details>

## The second run

On the afternoon after the night, Redeye took the 16 pull requests that the night had left to a person, on the same commits of their
authors. **It opened 11 drafts: by our own check 10 are right and 1 is wrong.** The two runs are never added up, because the 16 are part of the 42.

| | The night | The second run |
| --- | --- | --- |
| Record | [The log](../runs/20261222-224152-402f.log), [the summary](../runs/20261222-224152-402f-summary.json) | [The log](../runs/20261223-112556-4bed.log), [the summary](../runs/20261223-112556-4bed-summary.json), [the watchman's record](../runs/20261223-112556-4bed-watchman.jsonl) |
| Length | 8 hours | A shift of 3 hours. All 16 were done within 65 minutes |
| Red pull requests | 42 | 16, all from the night |
| Drafts | 9 | 11 |
| Right and wrong by our check | No verdict for each draft is saved here. The one to be careful with is draft 49 | 10 right, 1 wrong (draft 63) |
| Left to a person | 16 | 5 |
| Never at fault | 17 | 0 |
| Planned kills | 3, all while the Inspector worked | 2, both while Tirion was writing a repair |

| Draft | For | Verdict | Why |
| --- | --- | --- | --- |
| [68](https://github.com/TushxrTxndon/arrow-mirror/pull/68) | [56](https://github.com/TushxrTxndon/arrow-mirror/pull/56) | right | The author's code could not be parsed. Now it does what the author wanted, within the limits below, and has 9 new tests |
| [67](https://github.com/TushxrTxndon/arrow-mirror/pull/67) | [50](https://github.com/TushxrTxndon/arrow-mirror/pull/50) | right | Two lines changed because of lint rules, and a new test |
| [58](https://github.com/TushxrTxndon/arrow-mirror/pull/58) | [6](https://github.com/TushxrTxndon/arrow-mirror/pull/6) | right | Only the order of the imports in a test file |
| [59](https://github.com/TushxrTxndon/arrow-mirror/pull/59) | [9](https://github.com/TushxrTxndon/arrow-mirror/pull/9) | right | Only layout and imports, in two debug scripts that the pull request itself had added |
| [60](https://github.com/TushxrTxndon/arrow-mirror/pull/60) | [10](https://github.com/TushxrTxndon/arrow-mirror/pull/10) | right | Only layout, and a comment for the type checker back on its line. The author's new error path has no test |
| [61](https://github.com/TushxrTxndon/arrow-mirror/pull/61) | [30](https://github.com/TushxrTxndon/arrow-mirror/pull/30) | right | Only layout, in a test file |
| [62](https://github.com/TushxrTxndon/arrow-mirror/pull/62) | [36](https://github.com/TushxrTxndon/arrow-mirror/pull/36) | right | Layout, and one line written differently because of a lint rule |
| [63](https://github.com/TushxrTxndon/arrow-mirror/pull/63) | [38](https://github.com/TushxrTxndon/arrow-mirror/pull/38) | **wrong** | It cancels the author's change: no result differs from `master`. [The whole story](DRAFT-63.md) |
| [64](https://github.com/TushxrTxndon/arrow-mirror/pull/64) | [43](https://github.com/TushxrTxndon/arrow-mirror/pull/43) | right | Only layout and a doubled import |
| [65](https://github.com/TushxrTxndon/arrow-mirror/pull/65) | [46](https://github.com/TushxrTxndon/arrow-mirror/pull/46) | right | Only the order of the imports |
| [66](https://github.com/TushxrTxndon/arrow-mirror/pull/66) | [47](https://github.com/TushxrTxndon/arrow-mirror/pull/47) | right | Only blank lines, in a test file |

Amogh checked the 11 drafts with Claude's help, and ran all tests on Python 3.12, with and without the change of each pull request.
The verdicts are ours, and no one outside the team has checked them.

<details>
<summary><b>What we found when we read them, and how the run went</b></summary>

- **Draft 68.** SonarQube refused commit `74d0cb9` with 64.7% and passed `db60820`. Only the test file differs between them. We broke the code in 8 ways, and
  all 8 were noticed. Of 16,219 results compared with `master`, 3 differ, all with `locale=None`. Its limits: reading a date with `arrow.get()` does not use the new
  default language, and there is no `arrow.set_locale_default()`, only the method on the class.
- **Draft 67.** SonarQube refused the first try, because 75% of the new lines were tested and 80% are needed. The new test shows that the author's
  feature works, not that the repair does: it passes before the repair too. We broke the code in 6 ways. The new test noticed 5, and the author's tests 1.
- **Draft 63** passed the tests, the Reviewer and SonarQube, and is still wrong. After the run the Reviewer got a new rule: a repair has to leave
  at least one input with another result than before the pull request. We then ran Redeye once on pull request 38 without publishing. It left the
  pull request to a person, but because Tirion declined to repair it, so the new rule was not needed there. That run is not saved here and proves little.
- **Draft 60** passed SonarQube although only 50% of its new lines are tested. A passed gate does not always mean 80%.
- **Draft 49**, of the night, passed SonarQube without a test for `time_diff()`. The examples we wrote for it and for draft 32 came out right.
- **Pull request 41** should have been repaired. It dropped a `# type: ignore[arg-type]` that the base has. Our rule against silencing a checker refuses to
  put it back, and is too strict there. Tirion's third try went around it in another way, and the Reviewer refused that.
- **Pull requests 1, 2, 3 and 31** were right to leave to a person.
- **Python 3.8 and 3.9** are red on drafts 67 and 68, and were red on the authors' commits. The other nine drafts are the same, and so is `master`.
- **The shift** ran for 3 h 0 min, from 11:25 UTC until 14:26 UTC on 23 December 2026, and ended by itself. It had 2 restarts, both planned.
  Redeye was at a later commit than in the night, [d76d860](https://github.com/TushxrTxndon/redeye/commit/d76d860).
- **Not 3 hours of work.** After 65 minutes it only looked for new pushes. At 3 hours this run is no proof of 6 hours of work alone; the night is.
- **Public records.** `npm run blackbox -- 20261223-112556-4bed` confirms 64 claims: [the check](../runs/20261223-112556-4bed-blackbox.json).
  Another 6 are still open, because of GitHub's hourly limit. Every run is asked if it lasted at least 6 hours, which does not fit a shift planned for 3,
  so the file says "contradicted" there; the night, at 8 hours, answers it with yes.
- **The kills.** After each one [the log](../runs/20261223-112556-4bed.log) went on within 10 seconds, and the repair was resumed in the same Tirion session.

</details>

## What we have not shown yet

- **A kill during a whole night while Tirion was writing a repair.** We did it [four times in shorter shifts](OMEGA.md#the-kills-from-the-strongest-proof-to-the-weakest), twice with publishing on. Open for a whole night.
- **Many repairs of failing tests.** For eight of the night's nine our checks had found only formatting, lint or type errors. Open.
- **A night on a repository where the pull requests arrive by themselves.** 16 of ours were opened by a timer. Open.
- **[Draft 57](https://github.com/TushxrTxndon/arrow-mirror/pull/57) is not evidence.** It comes from a rehearsal that published by mistake. We stopped it, and no number here counts it.

<details>
<summary>More about draft 57</summary>

It is a repair for pull request 10, from a rehearsal on 23 December that was started again with publishing on by mistake. We stopped it after a few minutes,
before Redeye had commented. SonarQube passed the draft, but only 50% of its new lines are tested and it adds no test.

</details>

## How it was built

- Tirion wrote 90 commits, counted up to `d8ed5c2` of 23 December 2026. They hold about 90% of the lines of code and tests that were added, and 77 of them
  name the Tirion session. The model was Claude Opus 5.6, except in b5d4a3f, which names claude-sonnet-5-6.
- Claude Code planned, wrote the work orders, reviewed, tested and committed. Nearly all commits that do not name Tirion name Claude as co-author.
- Codex only made a basic plan.
