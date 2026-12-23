import { setTimeout as delay } from 'node:timers/promises';
import { oneLine } from './orders.mjs';

const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/[\w.-]+$/;
const SHA = /^[0-9a-f]{40}$/i;
const MARKER = /^[\w.:-]+$/;
const RED_CONCLUSIONS = new Set(['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED']);
const RED_STATES = new Set(['FAILURE', 'ERROR']);
const PENDING_STATES = new Set(['PENDING', 'EXPECTED']);
const MAX_NOTE = 500;
const PR_FIELDS = 'number,title,url,author,headRefName,headRefOid,isDraft,isCrossRepository,statusCheckRollup';

function ensure(ok, message) {
  if (!ok) throw new Error(message);
}

function validRepo(repo) {
  if (typeof repo !== 'string' || !REPO.test(repo)) return false;
  const name = repo.split('/')[1];
  return name !== '.' && name !== '..';
}

// A check is either a CheckRun (name, status, conclusion) or a StatusContext (context, state).
const isContext = (check) => check.context !== undefined;
const upper = (value) => String(value ?? '').toUpperCase();

function isRed(check) {
  return isContext(check) ? RED_STATES.has(upper(check.state)) : RED_CONCLUSIONS.has(upper(check.conclusion));
}

function isPending(check) {
  return isContext(check) ? PENDING_STATES.has(upper(check.state)) : upper(check.status) !== 'COMPLETED';
}

const nameOf = (check) => (isContext(check) ? check.context : check.name);
const outcomeOf = (check) => (isContext(check) ? check.state : check.conclusion);

function namesOf(checks) {
  return [...new Set(checks.map(nameOf))].sort((a, b) => a.localeCompare(b));
}

/** The checks of two apps are two checks, also under one name. */
const kindOf = (check) => JSON.stringify([isContext(check), check.app?.id ?? null, nameOf(check)]);

/** Whether `a` is a later run than `b`. Without two different starts the higher id tells. */
function isLater(a, b) {
  const [start, other] = [a, b].map((check) => Date.parse(check.started_at ?? check.created_at));
  return start > other || start < other ? start > other : a.id > b.id;
}

/** Of several runs of one check only the newest, as far as GitHub's answer shows which one that is. */
function newestOf(checks) {
  const kinds = [...Map.groupBy(checks, kindOf).values()];
  return kinds.flatMap((runs) => runs.filter((one) => !runs.some((other) => isLater(other, one))));
}

/** Which checks gave a result, and which ended without one, such as a job that was cancelled or skipped. */
function resultsOf(checks) {
  const answered = namesOf(checks.filter((check) => isRed(check) || upper(outcomeOf(check)) === 'SUCCESS'));
  const ended = checks.filter((check) => !isPending(check) && !answered.includes(nameOf(check)));
  const outcomes = new Map(ended.map((check) => [nameOf(check), String(outcomeOf(check) ?? '').toLowerCase()]));
  return { answered, silent: namesOf(ended).map((name) => ({ name, outcome: outcomes.get(name) })) };
}

const redNames = (checks) => namesOf(checks.filter(isRed));

function toFlight(pr) {
  return {
    id: `pr${pr.number}-${pr.headRefOid.slice(0, 8)}`,
    number: pr.number,
    title: pr.title,
    url: pr.url,
    author: pr.author?.login ?? null,
    branch: pr.headRefName,
    sha: pr.headRefOid,
    failedChecks: redNames(pr.statusCheckRollup ?? []),
  };
}

function isCandidate(pr, forks) {
  if (pr.headRefName.startsWith('redeye/') || (pr.isCrossRepository && !forks)) return false;
  const checks = pr.statusCheckRollup ?? [];
  return checks.some(isRed) && !checks.some(isPending);
}

function checkState(checks) {
  if (checks.length === 0) return 'none';
  if (checks.some(isPending)) return 'pending';
  return checks.some(isRed) ? 'failed' : 'passed';
}

/**
 * What a job said went wrong. Anyone who can change a workflow can write this text, so `line`, which is shown, is cut to one
 * short line. `whole` and `where` are for comparing it with another note.
 */
function toNote({ message, title, path }) {
  const [first] = String(message ?? '').trim().split(/[\r\n]/);
  return { line: oneLine(first, MAX_NOTE), whole: oneLine(message), where: oneLine(`${title ?? ''} ${path ?? ''}`) };
}

const notesIn = (annotations) =>
  annotations.filter(({ annotation_level: level }) => level === 'failure').map(toNote).filter(({ line }) => line !== '');

const normalise = (text) => text.replaceAll('\r\n', '\n').trimEnd();

export function createGithub({ repo, base, run, sleep = delay, now = Date.now }) {
  ensure(validRepo(repo), `repo must be owner/name, got ${JSON.stringify(repo)}`);

  const gh = (args, input) => run('gh', args, input === undefined ? {} : { input });
  const ghJson = async (args, input) => JSON.parse(await gh(args, input));
  const pages = (path) => ghJson(['api', '--paginate', '--slurp', `repos/${repo}/${path}?per_page=100`]);
  const send = (method, path, body) =>
    ghJson(['api', '--method', method, `repos/${repo}/${path}`, '--input', '-'], JSON.stringify({ body }));

  async function listFlights({ forks = false } = {}) {
    const prs = await ghJson([
      'pr', 'list', '--repo', repo, '--state', 'open', '--base', base, '--limit', '100', '--json', PR_FIELDS,
    ]);
    return prs
      .filter((pr) => isCandidate(pr, forks))
      .sort((a, b) => a.number - b.number)
      .map(toFlight);
  }

  async function openFix({ branch, title, body }) {
    const found = await ghJson([
      'pr', 'list', '--repo', repo, '--head', branch, '--state', 'all',
      '--json', 'number,url,state,isDraft,baseRefName,isCrossRepository',
    ]);
    // --head matches the branch name alone, so a fork's branch of the same name shows up too.
    const existing = found.find((pr) => !pr.isCrossRepository);
    if (existing) {
      const { number, url, state, isDraft, baseRefName } = existing;
      return { number, url, state, isDraft, base: baseRefName };
    }

    const output = await gh(
      ['pr', 'create', '--repo', repo, '--draft', '--base', base, '--head', branch, '--title', title, '--body-file', '-'],
      body,
    );
    const url = output.trim().split('\n').at(-1).trim();
    const number = Number(url.split('/').at(-1));
    ensure(Number.isInteger(number) && number > 0, `gh pr create returned no PR URL: ${JSON.stringify(output)}`);
    return { number, url, state: 'OPEN', isDraft: true, base };
  }

  async function commentOnce({ number, marker, body }) {
    ensure(Number.isInteger(number) && number > 0, `number must be a positive integer, got ${number}`);
    ensure(MARKER.test(marker), `invalid marker ${JSON.stringify(marker)}`);
    const header = `<!-- redeye:${marker} -->`;
    const text = `${header}\n${body}`;
    const me = (await ghJson(['api', 'user'])).login;
    const comments = (await pages(`issues/${number}/comments`)).flat();
    const mine = comments.find((comment) => comment.user?.login === me && comment.body?.startsWith(header));

    if (!mine) return (await send('POST', `issues/${number}/comments`, text)).html_url;
    if (normalise(mine.body) === normalise(text)) return mine.html_url;
    return (await send('PATCH', `issues/comments/${mine.id}`, text)).html_url;
  }

  async function runsOf(sha) {
    ensure(SHA.test(sha), `sha must be 40 hex characters, got ${JSON.stringify(sha)}`);
    return (await pages(`commits/${sha}/check-runs`)).flatMap((page) => page.check_runs);
  }

  async function checksFor(sha) {
    const runs = await runsOf(sha);
    const statuses = (await pages(`commits/${sha}/status`)).flatMap((page) => page.statuses);
    const checks = newestOf([...runs, ...statuses]);
    return { state: checkState(checks), failed: redNames(checks), names: namesOf(checks), ...resultsOf(checks) };
  }

  /** Waits until every check of `sha` has finished, and each one that is `expected` is among them. */
  async function waitForChecks({ sha, expected, timeoutMs = 900_000, everyMs = 15_000 }) {
    const deadline = now() + timeoutMs;
    for (;;) {
      const { state, failed, names, silent } = await checksFor(sha);
      const isSettled = state === 'passed' || state === 'failed';
      if (isSettled && expected.every((name) => names.includes(name))) return { state, failed, silent };
      const left = deadline - now();
      if (left <= 0) return { state: 'timeout', failed };
      await sleep(Math.min(everyMs, left));
    }
  }

  /** Why the red jobs with these names failed on `sha`, in GitHub's words, as a Map by name. A commit status has no such notes. */
  async function failureNotes({ sha, names }) {
    const red = newestOf((await runsOf(sha)).filter(isRed));
    const notes = new Map(names.map((name) => [name, []]));
    // In the order of the names, because GitHub lists the jobs in another order each time.
    for (const { id, name } of names.flatMap((wanted) => red.filter((job) => job.name === wanted))) {
      const annotations = (await pages(`check-runs/${id}/annotations`)).flat();
      notes.set(name, [...notes.get(name), ...notesIn(annotations)]);
    }
    return notes;
  }

  /** The commit at the tip of the base branch. */
  async function baseTip() {
    const { sha } = await ghJson(['api', `repos/${repo}/commits/${encodeURIComponent(base)}`]);
    ensure(SHA.test(sha), `gh api returned no commit for ${base}`);
    return sha;
  }

  async function view(number, fields) {
    ensure(Number.isInteger(number) && number > 0, `number must be a positive integer, got ${number}`);
    return ghJson(['pr', 'view', String(number), '--repo', repo, '--json', fields]);
  }

  /** Whether the PR is still open with `sha` as its head, so that a fix for `sha` is still wanted. */
  async function isCurrent({ number, sha }) {
    const pr = await view(number, 'state,headRefOid');
    return pr.state === 'OPEN' && pr.headRefOid === sha;
  }

  /** Whether the fix PR is still what was checked: an open draft on our base branch with `sha` as its head. */
  async function isUntouched({ number, sha }) {
    const pr = await view(number, 'state,isDraft,baseRefName,headRefOid');
    return pr.state === 'OPEN' && pr.isDraft && pr.baseRefName === base && pr.headRefOid === sha;
  }

  return { listFlights, openFix, commentOnce, checksFor, waitForChecks, failureNotes, baseTip, isCurrent, isUntouched };
}
