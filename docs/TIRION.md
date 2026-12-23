# How Tirion and SonarQube built Redeye

- **Tirion wrote 90 commits.** 77 of them name their Tirion session, 81 sessions in all.
- **They hold about 90% of the lines of code and tests** that were added up to `d8ed5c2` of 23 December 2026.
- **SonarQube refused three of our own pull requests, and Tirion repaired each cause.** The table below links all three.
- **The same loop runs inside Redeye.** SonarQube refused [draft 68](https://github.com/TushxrTxndon/arrow-mirror/pull/68) at 64.7% coverage of new code, Tirion added 9 tests, and it passed at 100%.

Count the commits yourself: `git log --no-merges --oneline -E --grep "Built-with: Tirion|Tirion-Session|Written by Tirion" d8ed5c2`.

How we counted the lines: `git log --no-merges --numstat d8ed5c2`, added lines in `.mjs`, `.js` and `.py` files outside `runs/`.
Tirion's 90 commits hold 32,823 of 36,601, which is 89.7%. Most of the rest is the base of the first evening, whose commits name Claude as co-author.

Tirion is Sonar's coding agent. Claude Code wrote its work orders, reviewed the result, ran the tests and committed.
SonarQube Cloud checks every pull request and every push to `main`.

## What SonarQube refused, and what Tirion did about it

You can open each of these.

| SonarQube said | Where | What it was | What Tirion changed |
| --- | --- | --- | --- |
| Gate failed | [Pull request 1](https://github.com/TushxrTxndon/redeye/pull/1), rule S8707 | `blackbox` opened any path it was given on the command line | Only a night's id is read from the command line now. The file that is opened comes from the listing of `runs/` ([d28d9c2](https://github.com/TushxrTxndon/redeye/commit/d28d9c2), 2 min 19 s, $0.43) |
| Gate failed | [Pull request 5](https://github.com/TushxrTxndon/redeye/pull/5), rules S2076, S6350, S6549, S8541, S8544 | The lint recipe read its commands from a data file, and its image installed packages that were not locked | The commands are constants, and the image installs packages by their hashes ([7fdbdb2](https://github.com/TushxrTxndon/redeye/commit/7fdbdb2)). Pull request 5 was closed, and the repaired recipe went to `main` |
| Gate failed | [Pull request 8](https://github.com/TushxrTxndon/redeye/pull/8), rule S7727 | The new morning report handed a drawing function straight to `map`, which also passes it a position. Harmless that day, a trap for the next change | The position is passed on purpose now, there and in one more place. The pages stayed the same to the byte ([452ed19](https://github.com/TushxrTxndon/redeye/commit/452ed19), 1 min 30 s, $0.47) |
| Four issues | [b5d4a3f](https://github.com/TushxrTxndon/redeye/commit/b5d4a3f), rules S4036, S2871, S8786 | A system program was looked up through PATH, ids were sorted without a fixed order, and one pattern could take very long | All repaired in one session |
| One issue on `main` | rule S8786 in [guards.mjs](../src/guards.mjs) | A pattern that could take very long | Rewritten ([978eb27](https://github.com/TushxrTxndon/redeye/commit/978eb27)). Tirion then looked for the same form elsewhere and found a worse one that SonarQube had not named: a path of 300,000 characters took 4.5 seconds, and takes about a millisecond now |

On 23 December 2026 SonarQube's public record of `main` listed no finding that somebody had accepted or marked as a false positive.

## Where Tirion was wrong or left a gap, and how we noticed

| What happened | How it was noticed | What changed |
| --- | --- | --- |
| In [1fef3a2](https://github.com/TushxrTxndon/redeye/commit/1fef3a2) the "Tests" line behind each repair would always read "not checked" | Tirion said so itself | [The long night](../runs/20261222-224152-402f-report.md) has the numbers. The two short trials before it do not, so there the line stays "not checked" |
| Tirion could not finish its own crash drill, because its sandbox blocks the process list of Windows | It called the drill "not proven" instead of weakening a check | We ran it outside the sandbox, and all 17 kills passed |
| Our guards let a repair write `# fmt: off`, which turns the formatter green without repairing anything. That was still so in the night | Tirion pointed it out while it built the lint recipe | The guards refuse it since [pull request 10](https://github.com/TushxrTxndon/redeye/pull/10). All repairs that landed that night also pass the stricter guards |

## Sessions

List them yourself: `git log --grep Tirion-Session`.

<details>
<summary><b>The 77 commits that carry a <code>Tirion-Session</code> line, newest last</b></summary>

| Commit | What it built | Tirion session |
| --- | --- | --- |
| [15dbe8a](https://github.com/TushxrTxndon/redeye/commit/15dbe8a) | state: room for notes, checks, refused patches and the image id | `sess_c992955106ff2b8d` |
| [e40144b](https://github.com/TushxrTxndon/redeye/commit/e40144b) | config: check everything a night needs before it starts | `sess_c992955106ff2b8d` |
| [46e81b3](https://github.com/TushxrTxndon/redeye/commit/46e81b3) | voice: read the morning handover aloud after a chime | `sess_fc826f3eb804c58c` |
| [44da1ff](https://github.com/TushxrTxndon/redeye/commit/44da1ff) | notify: one Discord message with what needs a person | `sess_fc826f3eb804c58c` |
| [bfcb067](https://github.com/TushxrTxndon/redeye/commit/bfcb067) | sonar: diagnose one exact commit | `sess_9c8d20311a1535b4` |
| [323a759](https://github.com/TushxrTxndon/redeye/commit/323a759) | ci: SonarQube in a job of its own | `sess_9c8d20311a1535b4` |
| [1940a0e](https://github.com/TushxrTxndon/redeye/commit/1940a0e) | drill: find Omega's version where Node finds the package | `sess_e254582c6eff88bc` |
| [a12ac9a](https://github.com/TushxrTxndon/redeye/commit/a12ac9a) | targets: run Redeye on its own repository | `sess_9c8d20311a1535b4` |
| [2c82021](https://github.com/TushxrTxndon/redeye/commit/2c82021) | guards: know when a repair takes the pull request back | `sess_eaa92dfb8d5afa96` |
| [e92db99](https://github.com/TushxrTxndon/redeye/commit/e92db99) | repairs: refuse a repair that takes the pull request back | `sess_eaa92dfb8d5afa96` |
| [1dc0a78](https://github.com/TushxrTxndon/redeye/commit/1dc0a78) | eval: score the verdicts against GitHub's own results | `sess_7c16ae5cff7f706c` |
| [0470bc3](https://github.com/TushxrTxndon/redeye/commit/0470bc3) | github: read why a red check failed, in GitHub's own words | `sess_4eaececfaf0922d9` |
| [a6deaf9](https://github.com/TushxrTxndon/redeye/commit/a6deaf9) | inspector: a held pull request says what broke the base | `sess_4eaececfaf0922d9` |
| [1ad201a](https://github.com/TushxrTxndon/redeye/commit/1ad201a) | decisions: name the one cause behind many held pull requests | `sess_4eaececfaf0922d9` |
| [93d58e2](https://github.com/TushxrTxndon/redeye/commit/93d58e2) | verdict: a test that disappears is not a repair | `sess_db582a0393a04f90` |
| [14aad10](https://github.com/TushxrTxndon/redeye/commit/14aad10) | report: say first what is broken, whose fault it is and what to do | `sess_9985f1bac5a9f710` |
| [d7deeb2](https://github.com/TushxrTxndon/redeye/commit/d7deeb2) | sonar: act only on a failed analysis of this commit, and keep every verdict | `sess_809c3e573d1621dc` |
| [034387c](https://github.com/TushxrTxndon/redeye/commit/034387c) | effects: one row in Omega's ledger for every write to GitHub | `sess_ac9d8ce95cb2eede` |
| [675f19f](https://github.com/TushxrTxndon/redeye/commit/675f19f) | blackbox: check the headline against GitHub's public record | `sess_4696e4f30be01afe` |
| [fc72082](https://github.com/TushxrTxndon/redeye/commit/fc72082) | dispatcher: land only what is safe to announce | `sess_cf2f98c8eac23c1c` |
| [185bb07](https://github.com/TushxrTxndon/redeye/commit/185bb07) | effects: keep Omega's rows with each flight, and count them in the report | `sess_ac9d8ce95cb2eede` |
| [cd344b5](https://github.com/TushxrTxndon/redeye/commit/cd344b5) | doctor: find the test image by its id when Docker loses its name | `sess_148c8e83c79720ee` |
| [631c9a0](https://github.com/TushxrTxndon/redeye/commit/631c9a0) | trace: Omega's own trace of a night, that anyone may read | `sess_9187434155c7a173` |
| [16a28f8](https://github.com/TushxrTxndon/redeye/commit/16a28f8) | guards: Tirion's own scanner and doctor watch the night too | `sess_8402f7ceabd634c6` |
| [84cf226](https://github.com/TushxrTxndon/redeye/commit/84cf226) | budget: no new repair attempt once a flight or the night is used up | `sess_7e66ff42059fe25a` |
| [aa84ca2](https://github.com/TushxrTxndon/redeye/commit/aa84ca2) | inspector: a repair of failing tests has to pass twice | `sess_d5fa73319b82e483` |
| [ec21013](https://github.com/TushxrTxndon/redeye/commit/ec21013) | watchman: start Redeye again when it dies, and pull the plug on purpose | `sess_e3b183ea3a5cade5` |
| [1fef3a2](https://github.com/TushxrTxndon/redeye/commit/1fef3a2) | report: how each published repair was checked | `sess_ae0dce7e16f8a6d3` |
| [7fdbdb2](https://github.com/TushxrTxndon/redeye/commit/7fdbdb2) | recipes: constant commands, locked packages and type checks | `sess_3832ee82194c87f6` |
| [304e769](https://github.com/TushxrTxndon/redeye/commit/304e769) | repairs: when Tirion changes nothing, pass on its reason | `sess_64ee504641914820` |
| [9757a80](https://github.com/TushxrTxndon/redeye/commit/9757a80) | nightdesk: the night as an airfield, from dark to dawn | `sess_cc99bdda4265ecee` |
| [a2dad91](https://github.com/TushxrTxndon/redeye/commit/a2dad91) | nightdesk: half as long, one time zone, and SonarQube in plain words | `sess_ceaca8e3577526d6` |
| [452ed19](https://github.com/TushxrTxndon/redeye/commit/452ed19) | nightdesk: pass the index on purpose, not because map does | `sess_6ba90ccb2775238e` |
| [74ed6f8](https://github.com/TushxrTxndon/redeye/commit/74ed6f8) | results: the night's result as Markdown, straight from its files | `sess_16f8999955fcf193` |
| [f4ea6f2](https://github.com/TushxrTxndon/redeye/commit/f4ea6f2) | whose: ask about the red pull requests of any public repository | `sess_8e0bc13dc2d352ac`, `sess_8157e7ff7695b7df` |
| [8c553af](https://github.com/TushxrTxndon/redeye/commit/8c553af) | docs: an animated drawing of how a repair goes | `sess_4cdca2e48f9fb3d2` |
| [154cb1a](https://github.com/TushxrTxndon/redeye/commit/154cb1a) | guards: a repair may not switch a formatter or a type checker off | `sess_46acc9db33b3f5b8` |
| [5196746](https://github.com/TushxrTxndon/redeye/commit/5196746) | test: a sample night in the shape of the long one | `sess_009e1ccb8eec70ad` |
| [6293870](https://github.com/TushxrTxndon/redeye/commit/6293870) | report: say each reason once, and call the review what it is | `sess_78eea04ef637d361` |
| [06d1161](https://github.com/TushxrTxndon/redeye/commit/06d1161) | nightdesk: the cases that need a person as a few questions | `sess_3f8d97cc99cd937d` |
| [d27c7d5](https://github.com/TushxrTxndon/redeye/commit/d27c7d5) | nightdesk: what a reader should know before trusting the page | `sess_4af0b2744f237400` |
| [83b610f](https://github.com/TushxrTxndon/redeye/commit/83b610f) | nightdesk: half as long, with the story of the night | `sess_8f9b92eed7a8cf12` |
| [4c4816f](https://github.com/TushxrTxndon/redeye/commit/4c4816f) | nightdesk: the whole night in 20 seconds | `sess_55d659f7d32c3366` |
| [f4b57f7](https://github.com/TushxrTxndon/redeye/commit/f4b57f7) | nightdesk: the radio of the tower, from the log | `sess_cfedd758f7185524` |
| [4af22ce](https://github.com/TushxrTxndon/redeye/commit/4af22ce) | nightdesk: a voice, a picture for links, and the fuel bill | `sess_81faf977daa7db43` |
| [4b8eb5c](https://github.com/TushxrTxndon/redeye/commit/4b8eb5c) | nightdesk: say how the second try passed, and what a person thinks of it | `sess_b7c2ddb495f3c5f8`, `sess_8696802f18c60ecb` |
| [3a7623f](https://github.com/TushxrTxndon/redeye/commit/3a7623f) | guards: a comment that moves along with its code is no new silencer | `sess_4cd9f1f6a937a254` |
| [02a22a9](https://github.com/TushxrTxndon/redeye/commit/02a22a9) | recipes: a file that is not valid Python is the pull request's fault | `sess_4cd9f1f6a937a254` |
| [7492743](https://github.com/TushxrTxndon/redeye/commit/7492743) | watchman: planned kills while Tirion is at work, each in another flight | `sess_81a2598309479798`, `sess_d0d42e12b12ef129` |
| [58ffc34](https://github.com/TushxrTxndon/redeye/commit/58ffc34) | tower: a night of chosen pull requests, and the report says so | `sess_81a2598309479798` |
| [4b16af0](https://github.com/TushxrTxndon/redeye/commit/4b16af0) | formatter: lay out the pull request's own tests with the project's formatter | `sess_105bb0fa7b8f0c55` |
| [ac49b21](https://github.com/TushxrTxndon/redeye/commit/ac49b21) | sonar: tell the author's missing tests from the repair's | `sess_9cdc5075d3c70e97` |
| [767a104](https://github.com/TushxrTxndon/redeye/commit/767a104) | git: a later night can repair a pull request that still has a refused draft | `sess_0eccbbee68e63c36` |
| [a0a039a](https://github.com/TushxrTxndon/redeye/commit/a0a039a) | repairs: Tirion may add one test file when SonarQube asks for coverage | `sess_a51c0c0c28b92faf` |
| [dd6b219](https://github.com/TushxrTxndon/redeye/commit/dd6b219) | nightdesk: a briefing that says what to do first | `sess_9ed93eebb34eca0c`, `sess_b25c582ec794dce5` |
| [2336b52](https://github.com/TushxrTxndon/redeye/commit/2336b52) | guards: a refusal names what silences the checker | `sess_1488aada2ff7c438` |
| [3109391](https://github.com/TushxrTxndon/redeye/commit/3109391) | examples: check with independent examples what a repair changed | `sess_8bb436dcf68f9c03` |
| [5dff513](https://github.com/TushxrTxndon/redeye/commit/5dff513) | inspector: compare the errors, not only the names of the jobs | `sess_2f9ba7b4381c345b` |
| [a90b0e3](https://github.com/TushxrTxndon/redeye/commit/a90b0e3) | whose: a census of the red pull requests in 45 projects | `sess_585ff893b9ff8710`, `sess_3855c1f6c71e4460` |
| [978eb27](https://github.com/TushxrTxndon/redeye/commit/978eb27) | guards: find a name and a test path without backtracking | `sess_9765e861155e50d9` |
| [e3863e3](https://github.com/TushxrTxndon/redeye/commit/e3863e3) | eval: planted repairs that measure the rules and the Reviewer | `sess_ee32964662c1a1ca` |
| [40274bb](https://github.com/TushxrTxndon/redeye/commit/40274bb) | nightdesk: what was checked after the shift | `sess_f071262c6d8c5890` |
| [50322d9](https://github.com/TushxrTxndon/redeye/commit/50322d9) | dispatcher: compare the errors of a red check, not only its name | `sess_ff535ba380cb8310` |
| [203cf6a](https://github.com/TushxrTxndon/redeye/commit/203cf6a) | report: the voice and the two drafts to look at first come at the top | `sess_06a7399361ea2cd9`, `sess_fb1466a8acf3acb1` |
| [e72e733](https://github.com/TushxrTxndon/redeye/commit/e72e733) | eval: a planted repair that cancels the pull request in other words | `sess_a3ab7494c4dde06a` |
| [76d61f7](https://github.com/TushxrTxndon/redeye/commit/76d61f7) | reviewer: a repair has to show that the pull request's change survives | `sess_2f5c942a8a7ff96c` |
| [e11c603](https://github.com/TushxrTxndon/redeye/commit/e11c603) | reviewer: only what the caller gets back counts as a result | `sess_9ca3bb13c53d95c4` |
| [e46d88b](https://github.com/TushxrTxndon/redeye/commit/e46d88b) | docs: 22 planted repairs, and the real one that the Reviewer let through | `sess_797b154dbbe0ffb7` |
| [9d02c2d](https://github.com/TushxrTxndon/redeye/commit/9d02c2d) | docs: the second run, ten repairs right and one wrong | `sess_26b7a6c5eff57ff6` |
| [b19812e](https://github.com/TushxrTxndon/redeye/commit/b19812e) | report: the morning report is an anime with a tour for a first visit | `sess_2c3fc16206982452`, `sess_c72cb74f665837a1`, `sess_a369e8859938b570`, `sess_7925102fb3b9dd4d`, `sess_9be15fd3d68bb348`, `sess_4129855981d8ac8d`, `sess_58baa4209a1275f7`, `sess_8d3378ea4c500d02`, `sess_a1385a78c01b8ed4` |
| [d038e39](https://github.com/TushxrTxndon/redeye/commit/d038e39) | docs: the drawing of a repair in the anime look | `sess_3ca4e9f12d7a6727` |
| [77fb048](https://github.com/TushxrTxndon/redeye/commit/77fb048) | report: hand the drawing functions only what they take | `sess_75c4dec3edd50b58` |
| [28734fc](https://github.com/TushxrTxndon/redeye/commit/28734fc) | report: the browser tab says Redeye first and shows a red eye | `sess_9a9cb3f496623bd8` |
| [4302a2b](https://github.com/TushxrTxndon/redeye/commit/4302a2b) | report: the plane on the flight path turns when the reader scrolls up | `sess_0cf8097277d32597` |
| [6e86720](https://github.com/TushxrTxndon/redeye/commit/6e86720) | report: a second recording has a length and names its AI voice | `sess_24fff238c65a313c` |
| [912f940](https://github.com/TushxrTxndon/redeye/commit/912f940) | docs: the second run has ended, with links to its record | `sess_8479562a9c962948` |
| [d8ed5c2](https://github.com/TushxrTxndon/redeye/commit/d8ed5c2) | runs: the announcement of the night in a natural AI voice, beside the first one | `sess_8d9cb141eefc0bc9` |

</details>

<details>
<summary><b>Three earlier commits without that line, with their time and cost</b></summary>

The 13 other commits name Tirion without a session. For three of them we still have the ids from Tirion's own result files:

| Commit | What it built | Tirion session | Time and Tirion's own cost estimate |
| --- | --- | --- | --- |
| [796bf38](https://github.com/TushxrTxndon/redeye/commit/796bf38) | `blackbox`, the check of a night against public records | `sess_4f659ec252cace0a` | 13 min 4 s, $2.92 |
| [d28d9c2](https://github.com/TushxrTxndon/redeye/commit/d28d9c2) | The repair that SonarQube asked for | `sess_411dd606e461836a` | 2 min 19 s, $0.43 |
| [b9c2235](https://github.com/TushxrTxndon/redeye/commit/b9c2235) | `drill`, the crash test for everybody | `sess_a035d14070ec477b`, `sess_26f4fdc280eeda31` | 30 min 16 s, $5.58 |

These rows were copied by hand from files outside this repository, so they are our word and not a proof.

</details>
