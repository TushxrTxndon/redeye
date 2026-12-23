import { join } from 'node:path';
import { clip as cut, sentence } from '../nightdesk/text.mjs';
import { readJson, writeAtomic } from './files.mjs';
import { end, go, refuse, remote } from './flight.mjs';
import { parseDiff } from './guards.mjs';
import { clip, describeCondition, describeIssue, MAX_ISSUES, nameSome, reviewRequest } from './orders.mjs';
import { addedTest } from './repairs.mjs';
import { judge, proves } from './verdict.mjs';

const MAX_MESSAGES = 20;
const MAX_PATHS = 100;
const MAX_NOTES = 5;
const MAX_QUOTE = 110; // so that a report, which cuts a reason at 300 characters, still shows both errors
const SONAR_CHECK = /sonar/i;
const CLEAN = { ran: 0, failed: [], passed: [], messages: {}, error: null };
// Goes up when saved test results get another form, so that older ones are not used. 2: with the passed tests.
const RESULTS_VERSION = 2;
// Why there is nothing to repair when the analysis of this commit did not fail.
const NOT_FAILED = {
  pending: 'SonarQube has no finished analysis of this commit, so its findings were not checked.',
  passed: 'The SonarQube check is red, but the gate passed for this commit.',
};
const NO_VERDICT = 'SonarQube gave no verdict on this commit.';
const NO_PROBLEM = 'The SonarQube check is red, but SonarQube names no problem.';
const FATES = { inherited: 'holding', flaky: 'turbulence', 'cannot-run': 'diverted' };

const UNCHECKED = 'Only the names match; the cause was not checked.';
// Notes that a job gives for any error.
const SAY_NOTHING = [
  /^(?:error: )?(?:the )?(?:process|command|script)(?: '[^']*')? (?:completed|failed|exited) with (?:exit )?(?:code|status) \d+\.?$/i,
  /^(?:error: )?the (?:operation|job|run|strategy configuration) was cancell?ed\b/i,
  /^(?:error|failed|failure)?[.!:]?$/i,
];
// What differs from run to run, and what takes its place when two notes are compared.
const PLACES = [
  [/(?<![\w.-])(?:\/private|\/var)?\/tmp\/[^\s/:'"),;\]]+(?:\/pytest-\d+)?/g, '<folder>'],
  [/\/var\/folders\/[^\s/]+\/[^\s/]+\/T\/[^\s/:'"),;\]]+/g, '<folder>'],
  [/[\\/]_temp[\\/]{1,2}[^\s\\/:'"),;\]]+/g, '<folder>'],
  [/[\\/]Local[\\/]{1,2}Temp[\\/]{1,2}[^\s\\/:'"),;\]]+/gi, '<folder>'],
  [/\bat 0x[0-9a-f]+/gi, '<address>'],
];
const MOMENTS = [
  [/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}[\d:.,]*(?:Z|[+-]\d{2}:?\d{2})?/g, '<time>'],
  [/\b\d{1,2}:\d{2}:\d{2}(?:[.,]\d+)?\b/g, '<time>'],
  [/(?<=^|[\s([=:,~]|\d[hm])\d+(?:\.\d+)?\s?(?:[mnu]?s|[hm])(?![a-z])/gi, '<duration>'],
  [/\b\d+(?:\.\d+)? (?:hour|min(?:ute)?|(?:milli)?sec(?:ond)?)s?\b/gi, '<duration>'],
  [/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '<id>'],
  // A commit, whole or short: letters and digits, so that neither a number nor a word is taken for one.
  [/\b(?=\d*[a-f])(?=[a-f]*\d)[0-9a-f]{7,64}\b/gi, '<commit>'],
  [/(?<![\w.])\d{8,}\b/g, '<id>'],
  [/\b(?:pid|id)[ #:=]{1,3}\d+\b/gi, '<id>'],
];
// In such a note a time or a number can be the very value that is wrong.
const COMPARES = /[=!]=|\b(?:expected|actual|assert|got|received|should be|to be|to equal|to match|not equal)\b/i;

const messagesOf = (run, failures) =>
  Object.fromEntries(failures.slice(0, MAX_MESSAGES).map((id) => [id, clip(run.messages[id], 1000)]));

/** In the second run after a repair, a target that still fails has passed once. */
const asFlaky = (reason) => reason.replace(/^Still failing:/, 'Passed once and failed once after the repair:');

/** Whether a test passed that the head did not have. What a linter says of a changed file has that file's name, and is no test. */
function hasNewTest({ before, after, diff }) {
  const known = new Set([...before.passed, ...before.failed]);
  const paths = parseDiff(diff).flatMap(({ path }) => path ?? []);
  return after.passed.some((id) => !known.has(id) && !paths.some((path) => id.endsWith(path)));
}

/** Why this run after a repair does not prove it. The list is empty when it does. */
function reasonsAgainst({ proven, turn, newTest, ...runs }) {
  if (!proven.ok) return turn === 1 ? proven.reasons : proven.reasons.map(asFlaky);
  return newTest && !hasNewTest(runs) ? [`No test of the new file ${newTest} ran.`] : [];
}

/** What the flight's file keeps of a run. The passed tests can be thousands, so they stay out of it. */
const withoutPassed = ({ ran, failed, messages, error }) => ({ ran, failed, messages, error });

const isTelling = ({ whole }) => !SAY_NOTHING.some((pattern) => pattern.test(whole));

/** A note without what differs from run to run. */
function essenceOf({ whole, where }) {
  const passing = COMPARES.test(whole) ? PLACES : [...PLACES, ...MOMENTS];
  return passing.reduce((text, [pattern, word]) => text.replaceAll(pattern, word), `${where} ${whole}`);
}

/**
 * Compares what one job says on the pull request and on the base. `cause` is what both say, or null when that is not known.
 * With `here` and `there` it is another error.
 */
function compareNotes(ours = [], theirs = []) {
  const mine = ours.filter(isTelling);
  const known = new Map(theirs.filter(isTelling).map((note) => [essenceOf(note), note]));
  if (mine.length === 0 || known.size === 0) return { cause: null };
  const other = mine.find((note) => !known.has(essenceOf(note)));
  if (other) return { cause: null, here: other, there: known.values().next().value };
  return { cause: known.get(essenceOf(mine[0])).line };
}

/** Why checks that are red on the base too are held. A job without a cause was compared by its name only. */
function causeOf(jobs) {
  const cause = jobs.find((job) => job.cause)?.cause;
  if (!cause) return UNCHECKED;
  const unchecked = jobs.filter((job) => !job.cause).map(({ name }) => name);
  return unchecked.length > 0 ? `${nameSome(unchecked)}: ${UNCHECKED} For the others GitHub says: ${cause}` : `GitHub says: ${cause}`;
}

/**
 * Finds out what is broken and who broke it, and later proves the repair. `imageId` names the Docker image that the
 * tests run in: what an older image said about a base is not used again.
 */
export function createInspector({ config, scrub, stateDir, imageId = null, log, git, github, sonar, runTests }) {
  const { base: baseBranch, test, junit, sandbox, image } = config.target;
  const recipe = JSON.stringify([RESULTS_VERSION, test, junit, sandbox, image, imageId]);

  async function testCommit(name, sha) {
    return runTests(await git.checkout(name, sha));
  }

  // What the jobs of a commit of the base say, by commit and then by name, so that a night asks for it once.
  const baseNotes = new Map();

  const evidenceOf = ({ id }) => join(stateDir, 'evidence', `${id}-head.json`);

  /** Runs the head and keeps which tests passed, for the proof of a repair. */
  async function testHead(name, flight) {
    const run = await testCommit(name, flight.sha);
    if (!run.error) writeAtomic(evidenceOf(flight), JSON.stringify({ recipe, passed: run.passed }));
    return run;
  }

  /** The head run with its passed tests. If they are not on disk the head is run again, outside the tree of the repair. */
  async function headBefore({ flight, head: known }) {
    const saved = readJson(evidenceOf(flight), null);
    if (saved?.recipe === recipe) return { ...known, passed: saved.passed };
    const { passed, error } = await testHead(`${flight.id}-proof`, flight);
    return { ...known, passed, error };
  }

  function settle(file, { verdict, failures, why }) {
    const known = { verdict, failures, why };
    if (verdict !== 'pr-fault') return end(file, FATES[verdict], why, known);
    if (config.maxRepairs === 0) return end(file, 'diverted', `${why} Repairs are switched off.`, known);
    return go(file, 'layout', { ...known, messages: messagesOf(file.head, failures) });
  }

  async function head(file) {
    const { id, sha } = file.flight;
    await remote('git fetch', () => git.sync());
    const base = await git.mergeBase(sha, baseBranch);
    const { paths } = await git.changes(base, sha);
    const run = await testHead(id, file.flight);
    const seen = { ...file, base, paths: paths.slice(0, MAX_PATHS), head: withoutPassed(run), ran: run.error ? null : run.ran };
    if (run.error) return settle(seen, judge({ head: run }));
    return go(seen, run.failed.length > 0 ? 'rerun' : 'checks');
  }

  async function rerun(file) {
    const run = withoutPassed(await testCommit(file.flight.id, file.flight.sha));
    // Against a clean base, only a failure that shows in both runs is left over; then the base has to be run.
    const early = judge({ head: file.head, rerun: run, base: CLEAN });
    return early.verdict === 'pr-fault' ? go(file, 'baseline', { rerun: run }) : settle(file, early);
  }

  async function runBase(sha) {
    const path = join(stateDir, 'bases', `${sha}.json`);
    const known = readJson(path, null);
    if (known?.recipe === recipe) return known.run;
    const name = `base-${sha.slice(0, 12)}`;
    const { ran, failed, passed, error } = await testCommit(name, sha);
    await git.remove(name);
    const run = { ran, failed, passed, error };
    // A run that could not be used may work next time.
    if (!error) writeAtomic(path, JSON.stringify({ recipe, run }));
    return run;
  }

  async function baseline(file) {
    return settle(file, judge({ head: file.head, rerun: file.rerun, base: await runBase(file.base) }));
  }

  /** What a failed analysis of this very commit found. Without one there are no issues, only the reason why. */
  async function sonarProblems({ number, sha }) {
    const { state, conditions, findings } = await remote('SonarQube', () => sonar.diagnose({ pullRequest: number, sha }));
    if (state !== 'failed') return { failed: false, issues: [], findings: [], why: NOT_FAILED[state] ?? NO_VERDICT };
    const issues = [...conditions.map(describeCondition), ...findings.map(describeIssue)].slice(0, MAX_ISSUES);
    return {
      failed: true,
      issues,
      // Rule and file only, to look for them again in the analysis of the fix.
      findings: findings.slice(0, MAX_ISSUES).map(({ rule, path }) => ({ rule, path })),
      why: issues.length > 0 ? `The SonarQube gate fails too: ${nameSome(issues, 3)}` : NO_PROBLEM,
    };
  }

  /** Only the SonarQube check is the pull request's own. */
  async function sonarOnly(file) {
    const { failed, issues, findings, why } = await sonarProblems(file.flight);
    if (!failed) return end(file, 'diverted', why, { verdict: 'green' });
    const known = { verdict: 'gate', issues, findings, why: 'Only the SonarQube gate fails.' };
    if (issues.length === 0) return end(file, 'diverted', why, known);
    if (config.maxRepairs === 0) return end(file, 'diverted', `${known.why} Repairs are switched off.`, known);
    return go(file, 'brief', known);
  }

  /** Why these checks are red on `sha`, by name. The flight holds without it too, so a failure costs only the cause. */
  async function notesOn(sha, names, id) {
    try {
      return await github.failureNotes({ sha, names });
    } catch (error) {
      log('inspector', 'notes-failed', { flight: id, error });
      return new Map();
    }
  }

  /** The same for the base. What could not be read is not kept, so the next flight asks again. */
  async function notesOnBase(tip, { id, failedChecks }) {
    const known = baseNotes.get(tip) ?? new Map();
    const missing = failedChecks.filter((name) => !known.has(name));
    const found = missing.length > 0 ? await notesOn(tip, missing, id) : [];
    const all = new Map([...known, ...found]);
    baseNotes.set(tip, all);
    return all;
  }

  /** Both errors of the first job that fails here for another reason than on the base. */
  function anotherReason([{ name, here, there }, ...others]) {
    // Their first lines can be the same.
    const part = ['line', 'whole', 'where'].find((key) => here[key] !== there[key]);
    const [ours, theirs] = [here, there].map((note) => sentence(cut(scrub(note[part]), MAX_QUOTE)));
    const more = others.length > 0 ? ` For another reason too: ${nameSome(others.map((job) => job.name))}.` : '';
    return `${name} is red on ${baseBranch} too, but for another reason. Here: ${ours} On ${baseBranch}: ${theirs}${more}`;
  }

  /** All red checks are red on the base too. That clears the pull request only when no job has an error of its own. */
  async function sameChecks(file, tip) {
    const { id, sha, failedChecks } = file.flight;
    const theirs = await notesOnBase(tip, file.flight);
    const ours = await notesOn(sha, failedChecks, id);
    const jobs = failedChecks.map((name) => ({ name, ...compareNotes(ours.get(name), theirs.get(name)) }));
    const others = jobs.filter(({ here }) => here);
    if (others.length > 0) return end(file, 'diverted', anotherReason(others), { verdict: 'green' });
    const lines = failedChecks.flatMap((name) => theirs.get(name) ?? []).map(({ line }) => line);
    const why = `Not this pull request. The same checks are red on ${baseBranch}: ${failedChecks.join(', ')}. ${causeOf(jobs)}`;
    return end(file, 'holding', why, { verdict: 'inherited', base: tip, notes: [...new Set(lines)].slice(0, MAX_NOTES) });
  }

  /** Our run is green and GitHub is red. */
  async function checks(file) {
    const { failedChecks } = file.flight;
    const tip = await remote('GitHub', () => github.baseTip());
    const { failed } = await remote('GitHub', () => github.checksFor(tip));
    const own = failedChecks.filter((name) => !failed.includes(name));
    if (own.length === 0) return sameChecks(file, tip);
    const others = config.sonar.project ? own.filter((name) => !SONAR_CHECK.test(name)) : own;
    if (others.length === 0) return sonarOnly(file);
    const unexplained = `The tests pass here, so the failure of ${others.join(', ')} could not be reproduced.`;
    if (others.length === own.length) return end(file, 'diverted', unexplained, { verdict: 'green' });
    const { issues, why } = await sonarProblems(file.flight);
    return end(file, 'diverted', `${unexplained} ${why}`, { verdict: 'green', issues });
  }

  /**
   * Runs the tests on a fresh checkout of the commit that would be published, so nothing else can make them pass.
   * A flaky test can pass once by luck, so a repair of failing tests, or with a new one, has to be proven twice.
   */
  async function proof(file) {
    const before = await headBefore(file);
    // Only a flight with failing tests has run its base. Its result is on disk, unless somebody deleted it.
    const base = file.verdict === 'pr-fault' ? await runBase(file.base) : CLEAN;
    const error = before.error ?? base.error;
    if (error) return end(file, 'diverted', `The repair could not be proven: ${error}.`);
    const tree = await git.checkout(`${file.flight.id}-proof`, file.commit);
    const newTest = addedTest(config, file);
    const proofs = file.failures.length > 0 || newTest ? 2 : 1;
    const stillRed = new Set();
    let ran;
    for (let turn = 1; turn <= proofs; turn += 1) {
      const after = await runTests(tree);
      const proven = proves({ before, after, target: file.failures, baseFailed: base.failed });
      const reasons = reasonsAgainst({ proven, turn, newTest, before, after, diff: file.diff });
      if (reasons.length > 0) return refuse(file, 'Inspector', reasons);
      for (const id of proven.stillRed) stillRed.add(id);
      ran = after.ran;
    }
    const request = reviewRequest({ ...file, newTest, title: file.flight.title, diff: file.diff });
    return go(file, 'review', { ran, proofs, stillRed: [...stillRed], request });
  }

  return { head, rerun, baseline, checks, proof };
}
