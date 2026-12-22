// Stands in for SonarQube: every pull request has been analysed at the tip of its branch, and its gate is green.
import { pathsOf } from './folder.mjs';
import { readGithub } from './github.mjs';
import { git } from './sample.mjs';

async function analyses(root) {
  const list = `--git-dir=${pathsOf(root).origin}`;
  return Promise.all(readGithub(root).prs.map(async ({ number, headRefName }) =>
    ({ key: String(number), commit: { sha: await git([list, 'rev-parse', `refs/heads/${headRefName}`]) } })));
}

/** Takes the place of `fetch`, so nothing in a flight can reach the network. */
export async function fetchSonar(root, address) {
  const { pathname, host } = new URL(address);
  const answers = {
    '/api/project_pull_requests/list': async () => ({ pullRequests: await analyses(root) }),
    '/api/qualitygates/project_status': () => ({ projectStatus: { status: 'OK', conditions: [] } }),
    '/api/issues/search': () => ({ issues: [], paging: { total: 0 } }),
  };
  const answer = answers[pathname];
  if (!answer) throw new Error(`the drill has no network, so ${host}${pathname} was not asked`);
  return Response.json(await answer());
}
