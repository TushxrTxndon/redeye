import { readJson, writeAtomic } from './files.mjs';
import { failuresLeft, go } from './flight.mjs';
import { isTestPath, parseDiff } from './guards.mjs';
import { checkFix } from './layout.mjs';
import { clip, MAX_PR_DIFF, MAX_REVIEW_DIFF, nameSome } from './orders.mjs';
import { describeChange } from './repairs.mjs';

const COMPLAINT = /^lint\.(?:black|isort) > (.+)$/;

/** The tests that a formatter complains about. */
function testsToLayOut(failures) {
  const paths = failures.flatMap((id) => COMPLAINT.exec(id)?.[1] ?? []);
  return [...new Set(paths)].filter(isTestPath);
}

/** Why what the formatter did cannot be used, or null. */
function faultIn(files, paths) {
  if (files.length === 0) return 'it changed nothing';
  const others = files.flatMap(({ path, oldPath }) => [path, oldPath]).filter((path) => path !== null && !paths.includes(path));
  if (others.length > 0) return `it changed ${nameSome([...new Set(others)])} too`;
  return checkFix(files, paths).laid.length === files.length ? null : 'it changed more than the layout';
}

/**
 * The step before the first repair, in which the project's own formatter lays out the tests of the pull request, so that
 * Tirion never has to touch one. Without a usable result the flight goes on as if there were no formatter.
 * `noteOf` names the file that keeps the commit for a restart in the middle of the step.
 */
export function createFormatter({ config, log, git, runTests, formatFiles, budget, noteOf }) {
  /** Resolves to the commit as { sha, paths }, or to { why } there is none. */
  async function commitLayout(flight, paths) {
    const { id, number, sha } = flight;
    const known = readJson(noteOf(flight), null);
    if (known) return known;
    const dir = await git.checkout(id, sha);
    const { error } = await formatFiles(dir, paths);
    if (error) return { why: `it failed: ${error}` };
    const files = parseDiff(await git.diff(dir));
    const why = faultIn(files, paths);
    if (why) return { why };
    const made = { sha: await git.commit(dir, `Lay out the tests of #${number}`), paths: files.map(({ path }) => path) };
    const { text } = await git.changes(sha, made.sha);
    // It would be part of every later repair, and none of them could be reviewed.
    if (text.length > MAX_REVIEW_DIFF) return { why: 'its diff is too long to be reviewed' };
    writeAtomic(noteOf(flight), JSON.stringify(made));
    return made;
  }

  /** Runs the tests on the commit. Resolves to it with the failures it solved, or to { why } it cannot be used. */
  async function tryLayout({ flight, failures, head, rerun }, made) {
    const { error, failed, passed } = await runTests(await git.checkout(flight.id, made.sha));
    if (error) return { why: `the tests could not be run on its commit: ${error}` };
    const added = failed.filter((id) => !head.failed.includes(id) && !rerun.failed.includes(id));
    if (added.length > 0) return { why: `newly failing: ${nameSome(added)}` };
    const gone = new Set(passed);
    const solved = failures.filter((id) => gone.has(id));
    return solved.length > 0 ? { ...made, solved } : { why: 'no failure is gone' };
  }

  /** Nothing is left for Tirion, so the layout is the repair. It gets an entry like any other, without a session. */
  async function asRepair(file) {
    const { base, flight: { sha }, layout } = file;
    const { text } = await git.changes(sha, layout.sha);
    const pullRequest = await git.changes(base, sha);
    const entry = {
      attempt: 1, by: 'formatter', session: null, state: 'completed', ...describeChange(text),
      seconds: 0, // of Tirion's work
      tokens: null, reasons: [], commit: layout.sha,
    };
    return go(file, 'proof', { commit: layout.sha, diff: text, prDiff: clip(pullRequest.text, MAX_PR_DIFF), repairs: [entry] });
  }

  async function candidatesOf({ flight, base, failures }) {
    const paths = config.target.format ? testsToLayOut(failures) : [];
    // With a budget that is used up, the brief ends the flight.
    if (paths.length === 0 || budget.refusal(flight.id)) return [];
    const changed = await git.changes(base, flight.sha);
    return paths.filter((path) => changed.paths.includes(path));
  }

  return async function layOut(file) {
    const { flight } = file;
    const paths = await candidatesOf(file);
    if (paths.length === 0) return go(file, 'brief');
    const made = await commitLayout(flight, paths);
    const layout = made.why ? made : await tryLayout(file, made);
    if (layout.why) {
      log('inspector', 'layout-refused', { flight: flight.id, why: `The formatter was no help: ${layout.why}` });
      return go(file, 'brief');
    }
    log('inspector', 'layout', { flight: flight.id, sha: layout.sha, paths: layout.paths, solved: layout.solved.length });
    const laidOut = { ...file, layout };
    return failuresLeft(laidOut).length > 0 ? go(laidOut, 'brief') : asRepair(laidOut);
  };
}
