import { join } from 'node:path';
import { readJson, writeAtomic } from './files.mjs';
import { end, go, refuse, remote } from './flight.mjs';
import { clip, describeCondition, describeIssue, MAX_ISSUES, reviewRequest } from './orders.mjs';
import { judge, proves } from './verdict.mjs';

const MAX_MESSAGES = 20;
const MAX_PATHS = 100;
const SONAR_CHECK = /sonar/i;
const CLEAN = { ran: 0, failed: [], messages: {}, error: null };
const FATES = { inherited: 'holding', flaky: 'turbulence', 'cannot-run': 'diverted' };

const messagesOf = (run, failures) =>
  Object.fromEntries(failures.slice(0, MAX_MESSAGES).map((id) => [id, clip(run.messages[id], 1000)]));

/** Finds out what is broken and who broke it, and later proves the repair. */
export function createInspector({ config, stateDir, log, git, github, sonar, runTests }) {
  const { base: baseBranch, test, junit, sandbox, image } = config.target;
  const recipe = JSON.stringify([test, junit, sandbox, image]);

  async function testCommit(name, sha) {
    return runTests(await git.checkout(name, sha));
  }

  function settle(file, { verdict, failures, why }) {
    const known = { verdict, failures, why };
    if (verdict !== 'pr-fault') return end(file, FATES[verdict], why, known);
    if (config.maxRepairs === 0) return end(file, 'diverted', `${why} Repairs are switched off.`, known);
    return go(file, 'brief', { ...known, messages: messagesOf(file.head, failures) });
  }

  async function head(file) {
    const { id, sha } = file.flight;
    await remote('git fetch', () => git.sync());
    const base = await git.mergeBase(sha, baseBranch);
    const { paths } = await git.changes(base, sha);
    const run = await testCommit(id, sha);
    const seen = { ...file, base, paths: paths.slice(0, MAX_PATHS), head: run, ran: run.error ? null : run.ran };
    if (run.error) return settle(seen, judge({ head: run }));
    return go(seen, run.failed.length > 0 ? 'rerun' : 'checks');
  }

  async function rerun(file) {
    const run = await testCommit(file.flight.id, file.flight.sha);
    // Against a clean base, only a failure that shows in both runs is left over; then the base has to be run.
    const early = judge({ head: file.head, rerun: run, base: CLEAN });
    return early.verdict === 'pr-fault' ? go(file, 'baseline', { rerun: run }) : settle(file, early);
  }

  async function runBase(sha) {
    const path = join(stateDir, 'bases', `${sha}.json`);
    const known = readJson(path, null);
    if (known?.recipe === recipe) return known.run;
    const name = `base-${sha.slice(0, 12)}`;
    const { ran, failed, error } = await testCommit(name, sha);
    await git.remove(name);
    const run = { ran, failed, error };
    // A run that could not be used may work next time.
    if (!error) writeAtomic(path, JSON.stringify({ recipe, run }));
    return run;
  }

  async function baseline(file) {
    return settle(file, judge({ head: file.head, rerun: file.rerun, base: await runBase(file.base) }));
  }

  async function sonarProblems({ number, sha }) {
    const found = await remote('SonarQube', () => sonar.findings({ pullRequest: number }));
    const { conditions = [] } = await remote('SonarQube', () => sonar.gate({ pullRequest: number, sha }));
    return [...conditions.map(describeCondition), ...found.map(describeIssue)].slice(0, MAX_ISSUES);
  }

  /** Why the same checks are red on the base. The flight holds without it too, so a failure costs only the cause. */
  async function notesOn(sha, { id, failedChecks }) {
    try {
      return await github.failureNotes({ sha, names: failedChecks });
    } catch (error) {
      log('inspector', 'notes-failed', { flight: id, error });
      return [];
    }
  }

  /** Our run is green and GitHub is red. */
  async function checks(file) {
    const { failedChecks } = file.flight;
    const tip = await remote('GitHub', () => github.baseTip());
    const { failed } = await remote('GitHub', () => github.checksFor(tip));
    const own = failedChecks.filter((name) => !failed.includes(name));
    if (own.length === 0) {
      const notes = await notesOn(tip, file.flight);
      const cause = notes.length > 0 ? `GitHub says: ${notes[0]}` : 'Only the names match; the cause was not checked.';
      const why = `Not this pull request. The same checks are red on ${baseBranch}: ${failedChecks.join(', ')}. ${cause}`;
      return end(file, 'holding', why, { verdict: 'inherited', base: tip, notes });
    }
    const unexplained = `The tests pass here, so the failure of ${own.join(', ')} could not be reproduced.`;
    if (!config.sonar.project || !own.every((name) => SONAR_CHECK.test(name))) {
      return end(file, 'diverted', unexplained, { verdict: 'green' });
    }
    const issues = await sonarProblems(file.flight);
    const known = { verdict: 'gate', issues, why: 'Only the SonarQube gate fails.' };
    if (issues.length === 0) return end(file, 'diverted', 'The SonarQube check is red, but SonarQube names no problem.', known);
    if (config.maxRepairs === 0) return end(file, 'diverted', `${known.why} Repairs are switched off.`, known);
    return go(file, 'brief', known);
  }

  /** Runs the tests on a fresh checkout of the commit that would be published, so nothing else can make them pass. */
  async function proof(file) {
    const { id } = file.flight;
    const after = await testCommit(`${id}-proof`, file.commit);
    const { ok, reasons } = proves({ before: file.head, after, target: file.failures });
    if (!ok) return refuse(file, 'Inspector', reasons);
    const request = reviewRequest({ ...file, title: file.flight.title, diff: file.diff });
    return go(file, 'review', { ran: after.ran, request });
  }

  return { head, rerun, baseline, checks, proof };
}
