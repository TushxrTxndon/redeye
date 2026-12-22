import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { go, refuse } from './flight.mjs';
import { checkDiff, parseDiff } from './guards.mjs';
import { MAX_REVIEW_DIFF, workOrder } from './orders.mjs';
import { ProviderUnavailable } from './tirion.mjs';

/** The steps around the Mechanic, which is Tirion editing a checkout. */
export function createRepairs({ config, git, mechanic }) {
  /** Starts every attempt from a clean tree: the PR's head, or the fix that is already published. */
  async function order(file) {
    const { id, sha } = file.flight;
    await git.checkout(id, file.fix?.sha ?? sha);
    const text = workOrder({ ...file, changes: await git.changes(file.base, sha) });
    return go(file, 'repair', { order: text, commit: null, diff: null, request: null });
  }

  const treeOf = ({ flight }) => resolve(config.workDir, 'trees', flight.id);

  async function repair(file) {
    const dir = treeOf(file);
    const attempt = file.repairs.length + 1;
    const { state, session, seconds, tokens } = await mechanic.repair({ flight: file.flight, attempt, dir, order: file.order });
    if (state === 'unavailable') throw new ProviderUnavailable('Tirion could not reach its model');
    const diff = await git.diff(dir);
    const changed = parseDiff(diff);
    const lines = changed.reduce((sum, { added, removed }) => sum + added.length + removed.length, 0);
    const entry = { attempt, session, state, files: changed.length, lines, seconds, tokens, reasons: [] };
    return go(file, 'guard', { order: null, diff, repairs: [...file.repairs, entry] });
  }

  /** `git.commit` has nothing to commit when a run that was killed got that far; the worktree's HEAD is then that commit. */
  async function commitOnce(dir, id, message) {
    const sha = await git.commit(dir, message);
    return sha ?? (await readFile(resolve(config.workDir, 'mirror', 'worktrees', id, 'HEAD'), 'utf8')).trim();
  }

  async function guard(file) {
    const { id, number, sha } = file.flight;
    if (file.repairs.at(-1).state !== 'completed') return refuse(file, 'Mechanic', []);
    const reasons = checkDiff(parseDiff(file.diff));
    if (reasons.length > 0) return refuse(file, 'Mechanic', reasons);

    const commit = await commitOnce(treeOf(file), id, `Repair the failing checks of #${number}`);
    // All that the fix PR adds to the author's commit, which after a red gate is more than this attempt.
    const { text } = await git.changes(sha, commit);
    const whole = checkDiff(parseDiff(text));
    if (whole.length > 0) return refuse(file, 'Mechanic', whole);
    if (text.length > MAX_REVIEW_DIFF) return refuse(file, 'Mechanic', ['The diff is too long to be reviewed.']);
    return go(file, 'proof', { commit, diff: text });
  }

  return { order, repair, guard };
}
