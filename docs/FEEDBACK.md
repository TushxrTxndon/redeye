# Feedback: Tirion, SonarQube and Omega

What helped and what got in the way while we built Redeye and ran it. Each point comes from something that happened to us.

## Tirion

**What helped**
- `--format result-json` with `--result-file` gives a supervisor one file to read: outcome, session, model, tokens and a cost estimate.
- `--deny-tool`, `--mode` and `--no-subagents` let us give the repairing session no shell and the reviewing session no tools at all.
- `--session-id` with `--resume-existing` lets a repair go on after Redeye was killed in the middle of it.
- It says what it did not check. Two gaps in our own code came to light that way.
- A short new session is cheap. A repair with a clear order took 2 minutes and $0.43, a whole new tool about 13 minutes and $3.

**What got in the way**
- With `--prompt-permission-mode fail-on-ask`, one refused command ends the whole session. It ended two of our builds after 14 and 15 minutes. Better: refuse that one command, tell the model, go on, and list the refusals in the result.
- The secrets scan takes files but no folders, so we list the changed files ourselves.
- On a Claude plan it once said "Claude Code is signed in to another Claude account", although there was only one. Trying again helped.
  Better: say which two records differ.
- An alias from `--session-id` is only found from the worktree it was made in. We delete worktrees, so we keep Tirion's own id instead.
- If stdin is not empty, it is put in front of the prompt. That surprised us; we pass an empty one.
- A refused permission names the file or address it was about. A file called `rate-limit.js` can then look like a rate limit to a program
  that reads the text. We read `exit_classification` first. It deserves a prominent place in the documentation.

## SonarQube Cloud

**What helped**
- It refused real mistakes of ours: a path traversal, commands read from a data file, packages without a lock. See [TIRION.md](TIRION.md).
- The gate of a pull request can be read through the public API, so Redeye and our `blackbox` can wait for it and check it later.

**What got in the way**
- The status of a pull request's gate does not say which commit it belongs to. We compare the analysed commit ourselves before we believe a
  green gate. A commit id in that answer would save every tool the same work.

## Omega

**What helped**
- Checkpoints and the task journal: Redeye is killed at 19 of its 20 steps on GitHub's machines, and no finished step runs again.
- The side-effect ledger shows a second push or comment, which is what we were most afraid of after a restart.
- `SubagentSupervisor` runs Tirion as a supervised worker. A small provider of our own lets an Omega agent think through Tirion.

**What got in the way**
- `FileSubagentSessionStore` makes its lock folder first and signs it a moment later. If the process is killed in between, nobody can start for a
  while: the next start waits 5 seconds and fails with "Timed out acquiring subagent session store lock", because an unsigned lock only counts as
  left behind after 30 seconds. A signed lock of a dead process is taken over at once. We saw it on 1.9.0 and remove such a lock ourselves.
  Better: sign the lock in the same step that makes it, or give up on an unsigned one before the 5 seconds are over.
- The errors of tools and agents are masked, so we keep the original aside to tell an outage from a real failure. Better: pass on its kind.
- Memory in files needs the right to make symbolic links, which Windows gives to few accounts. The SQLite store works everywhere.
