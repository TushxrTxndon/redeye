import { isTestPath } from '../src/guards.mjs';
import { readJobs, redNames } from './jobs.mjs';
import { unread } from './verdict.mjs';

const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/[\w.-]+$/;
const SHA = /^[0-9a-f]{40}$/;

const isNumber = (value) => Number.isSafeInteger(value) && value > 0;
const isSha = (value) => typeof value === 'string' && SHA.test(value);
const isRepo = (value) => typeof value === 'string' && REPO.test(value) && !/\/\.{1,2}$/.test(value);

/** The parts of a flight's claim that can be asked for. What is not usable is null, so it never gets into a URL. */
export function claimOf(flight, shift) {
  return {
    id: flight.id,
    repo: isRepo(shift.repo) ? shift.repo : null,
    project: typeof shift.sonarProject === 'string' && shift.sonarProject !== '' ? shift.sonarProject : null,
    number: isNumber(flight.number) ? flight.number : null,
    sha: isSha(flight.sha) ? flight.sha : null,
    base: isSha(flight.base) ? flight.base : null,
    fixNumber: isNumber(flight.fix?.number) ? flight.fix.number : null,
    fixSha: isSha(flight.fix?.sha) ? flight.fix.sha : null,
    newTest: typeof flight.fix?.newTest === 'string' && isTestPath(flight.fix.newTest) ? flight.fix.newTest : null,
    alsoRedOnBase: Array.isArray(flight.ci?.alsoRedOnBase) ? flight.ci.alsoRedOnBase : [],
  };
}

/** Built here and not taken from the summary, which may say anything. */
export function linksOf({ repo, project, number, fixNumber }) {
  const links = {};
  if (repo && number) links.pr = `https://github.com/${repo}/pull/${number}`;
  if (repo && fixNumber) links.fix = `https://github.com/${repo}/pull/${fixNumber}`;
  if (project && fixNumber) links.gate = `https://sonarcloud.io/dashboard?${new URLSearchParams({ id: project, pullRequest: fixNumber })}`;
  return links;
}

/** The commit that a ground stop was compared with. */
export const baseLinkOf = ({ repo, base }) => (repo && base ? { base: `https://github.com/${repo}/commit/${base}` } : {});

const NAMES = {
  repo: 'repository', project: 'SonarQube project', number: 'number for the original PR', sha: 'commit for the original PR',
  base: 'base commit', fixNumber: 'fix PR', fixSha: 'fix commit',
};

/** Asks only when the summary names all that the question needs. */
export function asker(claim) {
  return (needs, ask) => {
    const missing = needs.find((name) => claim[name] === null);
    return missing ? unread(`The summary names no usable ${NAMES[missing]}.`) : ask();
  };
}

/** Everything the public record says about one landed flight, each part as `read` or `unread`. */
export async function gatherFacts(claim, { github, sonar }) {
  const ask = asker(claim);
  const { repo, project, number, sha, fixNumber, fixSha } = claim;
  const root = `/repos/${repo}`;

  const fixPr = await ask(['repo', 'fixNumber'], () => github.get(`${root}/pulls/${fixNumber}`));
  const commits = await ask(['repo', 'fixNumber', 'fixSha'], () => github.list(`${root}/pulls/${fixNumber}/commits`));
  const listed = commits.ok && commits.data.some((commit) => commit?.sha === fixSha);
  // Only the PR's history knows a commit that a later push replaced.
  const history = commits.ok && !listed ? await github.list(`${root}/issues/${fixNumber}/timeline`) : null;
  // Against the author's commit: the fix PR's own diff shows the author's changes as well, and those may touch tests.
  const diff = await ask(['repo', 'sha', 'fixSha'], () =>
    github.get(`${root}/compare/${sha}...${fixSha}`, 'application/vnd.github.diff'));

  const analyses = await ask(['project', 'fixNumber', 'fixSha'], () => sonar.get('/api/project_pull_requests/list', { project }));
  const gate = await ask(['project', 'fixNumber', 'fixSha'], () =>
    sonar.get('/api/qualitygates/project_status', { projectKey: project, pullRequest: fixNumber }));

  const fixRuns = await ask(['repo', 'fixSha'], () => readJobs({ github, repo, sha: fixSha }));
  // The base matters only when something is red on the fix.
  const isFixRed = fixRuns.ok && redNames(fixRuns.data).length > 0;
  const baseRuns = isFixRed ? await ask(['repo', 'base'], () => readJobs({ github, repo, sha: claim.base })) : null;

  const comments = await ask(['repo', 'number'], () => github.list(`${root}/issues/${number}/comments`));
  const originalPr = await ask(['repo', 'number', 'sha'], () => github.get(`${root}/pulls/${number}`));
  const head = originalPr.ok ? originalPr.data?.head?.sha : null;
  const newHead = isSha(head) && head !== sha ? await github.get(`${root}/commits/${head}`) : null;

  return { claim, fixPr, commits, history, diff, analyses, gate, fixRuns, baseRuns, comments, originalPr, newHead };
}
