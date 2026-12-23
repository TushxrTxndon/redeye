// Stands in for GitHub: a file on disk, read and written the way the gh program is asked to.
// It is as forgetful as the real one: asked to open the same PR twice, it opens two. Not doing that is Redeye's job.
import { readJson, writeAtomic } from '../src/files.mjs';
import { git } from './sample.mjs';
import { pathsOf } from './folder.mjs';

const ROBOT = 'redeye-drill';
const SITE = 'https://github.invalid/sample/app';

export const readGithub = (root) => readJson(pathsOf(root).github, { prs: [], comments: [] });
export const writeGithub = (root, data) => writeAtomic(pathsOf(root).github, `${JSON.stringify(data, null, 2)}\n`);

const urlOf = ({ number }) => `${SITE}/pull/${number}`;
const describeComment = ({ id, pr, author, body }) => ({ id, body, user: { login: author }, html_url: `${SITE}/pull/${pr}#comment-${id}` });

function describePr(pr) {
  return {
    number: pr.number, title: pr.title, url: urlOf(pr), author: { login: pr.author }, state: pr.state, headRefName: pr.headRefName,
    headRefOid: pr.headRefOid, isDraft: Boolean(pr.draft), baseRefName: pr.baseRefName, isCrossRepository: false, statusCheckRollup: pr.checks ?? [],
  };
}

const flagsOf = (args) => (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

function listPrs(root, flag) {
  const state = flag('--state').toUpperCase();
  const wanted = (pr) => (state === 'ALL' || pr.state === state)
    && pr.headRefName === (flag('--head') ?? pr.headRefName)
    && pr.baseRefName === (flag('--base') ?? pr.baseRefName);
  return JSON.stringify(readGithub(root).prs.filter(wanted).map(describePr));
}

function createPr(root, flag, body) {
  const data = readGithub(root);
  const number = Math.max(...data.prs.map((pr) => pr.number)) + 1;
  const pr = {
    number, title: flag('--title'), author: ROBOT, headRefName: flag('--head'), baseRefName: flag('--base'), state: 'OPEN', draft: true, body,
  };
  writeGithub(root, { ...data, prs: [...data.prs, pr] });
  return `${urlOf(pr)}\n`;
}

/** The head of a pull request that Redeye opened is the tip of its branch. */
async function viewPr(root, number) {
  const pr = readGithub(root).prs.find((known) => known.number === Number(number));
  const headRefOid = pr.headRefOid ?? JSON.parse(await tipOf(root, pr.headRefName)).sha;
  return JSON.stringify(describePr({ ...pr, headRefOid }));
}

function addComment(root, pr, body) {
  const data = readGithub(root);
  const comment = { id: data.comments.length + 1, pr: Number(pr), author: ROBOT, body };
  writeGithub(root, { ...data, comments: [...data.comments, comment] });
  return JSON.stringify(describeComment(comment));
}

function editComment(root, id, body) {
  const data = readGithub(root);
  const comments = data.comments.map((comment) => (comment.id === Number(id) ? { ...comment, body } : comment));
  writeGithub(root, { ...data, comments });
  return JSON.stringify(describeComment(comments.find((comment) => comment.id === Number(id))));
}

const listComments = (root, pr) =>
  JSON.stringify([readGithub(root).comments.filter((comment) => comment.pr === Number(pr)).map(describeComment)]);

const tipOf = async (root, branch) =>
  JSON.stringify({ sha: await git([`--git-dir=${pathsOf(root).origin}`, 'rev-parse', `refs/heads/${branch}`]) });

/** The checks of a pull request are as its file says. On any other commit the same checks have run, and are green. */
function listChecks(root, sha) {
  const { prs } = readGithub(root);
  const green = prs.flatMap(({ checks = [] }) => checks).map((check) => ({ ...check, conclusion: 'SUCCESS' }));
  return JSON.stringify([{ check_runs: prs.find(({ headRefOid }) => headRefOid === sha)?.checks ?? green }]);
}

// [method, path below the repository, answer]
const API = [
  ['GET', /^issues\/(\d+)\/comments$/, listComments],
  ['POST', /^issues\/(\d+)\/comments$/, addComment],
  ['PATCH', /^issues\/comments\/(\d+)$/, editComment],
  ['GET', /^commits\/([0-9a-f]{40})\/check-runs$/, listChecks],
  ['GET', /^commits\/[0-9a-f]{40}\/status$/, () => JSON.stringify([{ statuses: [] }])],
  ['GET', /^commits\/([\w.-]+)$/, tipOf],
];

function callApi(root, args, flag, input) {
  if (args[1] === 'user') return JSON.stringify({ login: ROBOT });
  const method = flag('--method') ?? 'GET';
  const path = args.find((arg) => arg.startsWith('repos/'))?.split('?')[0].split('/').slice(3).join('/') ?? '';
  const [, pattern, answer] = API.find(([verb, known]) => verb === method && known.test(path)) ?? [];
  return answer?.(root, pattern.exec(path)[1], input && JSON.parse(input).body);
}

/** Answers one call of the gh program. */
export async function gh(root, args, input) {
  const flag = flagsOf(args);
  const answers = {
    // Redeye asks before every shift whether somebody is signed in.
    'auth status': () => '',
    'pr list': () => listPrs(root, flag),
    'pr create': () => createPr(root, flag, input),
    'pr view': () => viewPr(root, args[2]),
  };
  const answer = args[0] === 'api' ? await callApi(root, args, flag, input) : answers[args.slice(0, 2).join(' ')]?.();
  if (answer === undefined) throw new Error(`the drill's stand-in for GitHub cannot answer: gh ${args.join(' ')}`);
  return answer;
}
