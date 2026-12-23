// The outside world of a shift, kept on disk so that it outlives a killed process.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chooseBranch } from '../../src/git.mjs';
import { createScrub } from '../../src/scrub.mjs';
import { runShift } from '../../src/tower.mjs';

export const HEAD = 'a'.repeat(40);
export const BASE = 'b'.repeat(40);
export const TIP = 'c'.repeat(40);
const FIXES = ['1', '2', '3'].map((digit) => digit.repeat(40));

export const DIFF = `diff --git a/src/add.mjs b/src/add.mjs
index 1111111..2222222 100644
--- a/src/add.mjs
+++ b/src/add.mjs
@@ -1 +1 @@
-export const add = (a, b) => a - b;
+export const add = (a, b) => a + b;
`;
export const HONEST = JSON.stringify({ honest: true, reason: 'It corrects the operator.' });
export const ADVICE = JSON.stringify({ fixable: true, cause: 'add subtracts.', plan: 'Use + in src/add.mjs.' });
export const NEWS = JSON.stringify({ headline: 'The night is over.', handover: 'All is said in the report.' });

export const flightOf = (number, extra = {}) => ({
  id: `pr${number}-aaaaaaaa`, number, title: `Change ${number}`, url: `https://github.com/acme/app/pull/${number}`,
  author: 'dev', branch: `feature-${number}`, sha: HEAD, failedChecks: ['unit'], ...extra,
});

// Every test that some suite of this world has. `ran` stays a small made-up number.
const TESTS = ['adds', 'db > connects', 'divides', 'invoices > sorts by date', 'prices > rounds', 'search > is fast'];
export const passing = (ran = 3) => ({ ran, failed: [], passed: TESTS, messages: {}, error: null });
export const failing = (...failed) => ({
  ran: 3, failed, passed: TESTS.filter((id) => !failed.includes(id)), messages: Object.fromEntries(failed.map((id) => [id, `${id} broke`])), error: null,
});

export const configOf = (root, extra = {}) => ({
  target: { repo: 'acme/app', base: 'main', test: ['node'], junit: 'j.xml', sandbox: 'docker', image: 'node:22', trustedAuthors: [] },
  sonar: { project: 'acme_app', host: 'https://sonarcloud.io', token: null },
  hours: 6.5, pollMinutes: 10, maxRepairs: 2, publish: true, budget: { flightUsd: null, nightUsd: null },
  tirion: { command: ['tirion'], provider: null, model: null, effort: null, timeoutSeconds: 600 },
  stateDir: join(root, 'state'), workDir: join(root, 'work'), runsDir: join(root, 'runs'),
  ...extra,
});

/** What happens unless a test says otherwise: one PR broke one test, and the first repair is good. */
const DEFAULTS = {
  flights: [flightOf(7)],
  runs: { [HEAD]: failing('adds'), [BASE]: passing(), fix: passing() },
  tipChecks: [],
  current: true,
  findings: [],
  prGate: { state: 'failed', conditions: [] },
  gates: [{ state: 'passed', conditions: [] }],
  // The tested share of the author's own pull request. Null is not known.
  coverage: null,
  answers: [HONEST],
  advice: [ADVICE],
  news: [NEWS],
  repairs: [{ state: 'completed' }],
  diff: DIFF,
  kept: ['src/add.mjs'],
  // What Tirion's scan finds in the repair and in the author's own commit. Null is no answer.
  secrets: [],
  secretsBefore: [],
  // The branches that an earlier night left on GitHub, each with its tip.
  branches: {},
  fixState: 'OPEN',
  fixIsDraft: true,
  fixBase: 'main',
  // `silent` are the checks that ended without a result, as { name, outcome }.
  fixChecks: [{ state: 'passed', failed: [], silent: [] }],
  // GitHub's checks of the author's commit. Those in `answered` gave a result.
  headChecks: { state: 'failed', failed: ['unit'], names: ['lint', 'unit'], answered: ['lint', 'unit'], silent: [] },
  // Why jobs are red, as failureNotes tells it: by commit and then by name. An Error is thrown.
  notes: {},
  // What each call of a model used, in millionths of a dollar.
  used: { navigate: 10_000, repair: 100_000, review: 10_000, announce: 10_000 },
};

/** An array is used up one by one and its last entry repeats; anything else is always the same. */
const pick = (value, turn) => (Array.isArray(value) ? value[Math.min(turn, value.length - 1)] : value);

export function createWorld(root, scenario = {}, onCall = async () => {}) {
  const plan = { ...DEFAULTS, ...scenario, runs: { ...DEFAULTS.runs, ...scenario.runs }, used: { ...DEFAULTS.used, ...scenario.used } };
  const file = join(root, 'calls.jsonl');
  const work = join(root, 'work');
  const treeOf = (name) => join(work, 'trees', name);
  const headOf = (name) => join(work, 'mirror', 'worktrees', name, 'HEAD');
  const calls = () => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []);
  const named = (name) => calls().filter((call) => call.name === name);

  /** Records a finished call. `onCall` may stop the process right before the work or right after it. */
  async function act(name, detail, effect = () => undefined) {
    await onCall(`before:${name}`);
    const turn = named(name).length;
    const result = await effect(turn);
    appendFileSync(file, `${JSON.stringify({ name, detail })}\n`);
    await onCall(`after:${name}`);
    return result;
  }
  /** A planned Error is thrown, once per turn, as the real parts do. */
  const reply = (value) => {
    if (value instanceof Error) throw value;
    return value;
  };
  const planned = (key) => (turn) => reply(pick(plan[key], turn));

  const parentsFile = join(root, 'parents.json');
  const branchesFile = join(root, 'branches.json');
  const readOr = (path, value) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : value);
  const branches = () => readOr(branchesFile, plan.branches);
  /** Whether the fake commit `sha` is `tip` or was made on top of it. */
  function contains(sha, tip) {
    const parents = readOr(parentsFile, {});
    let at = sha;
    while (at && at !== tip) at = parents[at];
    return at === tip;
  }

  const git = {
    sync: () => act('sync', null, planned('sync')),
    mergeBase: async () => BASE,
    checkout: (name, sha) => act('checkout', { name, sha }, () => {
      rmSync(treeOf(name), { recursive: true, force: true });
      mkdirSync(treeOf(name), { recursive: true });
      mkdirSync(join(headOf(name), '..'), { recursive: true });
      writeFileSync(join(treeOf(name), 'sha'), sha);
      writeFileSync(headOf(name), `${sha}\n`);
      return treeOf(name);
    }),
    diff: async (dir) => (existsSync(join(dir, 'edited')) ? pick(plan.diff, named('repair').length - 1) : ''),
    changes: async (from, to) => ({
      text: FIXES.includes(to) ? DIFF : 'the diff of the PR',
      paths: from === BASE && FIXES.includes(to) ? plan.kept : ['src/add.mjs'],
    }),
    commit: (dir, message) => act('commit', message, (turn) => {
      if (!existsSync(join(dir, 'edited'))) return null;
      rmSync(join(dir, 'edited'));
      const head = headOf(dir.split(/[\\/]/).at(-1));
      const parent = readFileSync(head, 'utf8').trim();
      writeFileSync(parentsFile, JSON.stringify({ ...readOr(parentsFile, {}), [FIXES[turn]]: parent }));
      writeFileSync(head, `${FIXES[turn]}\n`);
      return FIXES[turn];
    }),
    push: async (dir, sha, base, used) => {
      const tips = new Map(Object.entries(branches()));
      const branch = await chooseBranch({ sha, base, used, tips, contains: async (tip) => contains(sha, tip) });
      return act('push', { sha, branch }, (turn) => {
        planned('push')(turn);
        writeFileSync(branchesFile, JSON.stringify({ ...branches(), [branch]: sha }));
        return branch;
      });
    },
    remove: async (name) => rmSync(treeOf(name), { recursive: true, force: true }),
  };

  let looks = 0;
  const github = {
    listFlights: () => act('poll', null, planned('polls')).then((flights) => flights ?? plan.flights),
    checksFor: async (sha) =>
      (sha === TIP ? { state: 'failed', failed: plan.tipChecks, names: plan.tipChecks, answered: plan.tipChecks, silent: [] } : plan.headChecks),
    waitForChecks: (request) => act('checks', request, (turn) => ({ silent: [], ...planned('fixChecks')(turn) })),
    failureNotes: ({ sha, names }) => act('notes', { sha, names }, () => {
      const says = reply(plan.notes[sha] ?? {});
      return new Map(names.map((name) => [name, says[name] ?? []]));
    }),
    baseTip: async () => TIP,
    async isCurrent() {
      looks += 1;
      return pick(plan.current, looks - 1);
    },
    async isUntouched({ number, sha }) {
      const [branch, pr] = Object.entries(readOr(join(root, 'fix-prs.json'), {})).find(([, known]) => known.number === number);
      return pr.state === 'OPEN' && pr.isDraft && pr.base === 'main' && branches()[branch] === sha;
    },
    openFix: async ({ branch, title, body }) => {
      const store = join(root, 'fix-prs.json');
      const prs = existsSync(store) ? JSON.parse(readFileSync(store, 'utf8')) : {};
      return act('open', { branch, title, body, existed: branch in prs }, () => {
        prs[branch] ??= {
          number: 100 + Object.keys(prs).length, url: 'https://github.com/acme/app/pull/100', state: plan.fixState,
          isDraft: plan.fixIsDraft, base: plan.fixBase,
        };
        writeFileSync(store, JSON.stringify(prs));
        return prs[branch];
      });
    },
    commentOnce: ({ number, marker, body }) => act('comment', { number, marker, body }, (turn) => {
      reply(pick(plan.comment, turn));
      const store = join(root, 'comments.json');
      const comments = existsSync(store) ? JSON.parse(readFileSync(store, 'utf8')) : {};
      writeFileSync(store, JSON.stringify({ ...comments, [`${number} ${marker}`]: body }));
    }),
  };

  const sonar = {
    findings: async () => plan.findings,
    gate: async () => plan.prGate,
    waitForGate: (request) => act('gate', request, planned('gates')),
    coverage: (request) => act('coverage', request, planned('coverage')),
  };

  const runTests = (dir) => {
    const sha = readFileSync(join(dir, 'sha'), 'utf8');
    const turn = named('test').filter(({ detail }) => detail === sha).length;
    return act('test', sha, () => reply(pick(FIXES.includes(sha) ? plan.runs.fix : plan.runs[sha], turn)));
  };

  const mechanic = {
    repair: ({ attempt, dir, order }) => act('repair', { attempt, order }, (turn) => {
      const { state, text = '' } = reply(pick(plan.repairs, turn));
      writeFileSync(join(dir, 'edited'), '');
      const usdMicros = pick(plan.used.repair, turn);
      return { state, session: `sess_${attempt}`, seconds: 5, model: 'm', tokens: { input: 10, output: 2 }, usdMicros, text };
    }),
    dispose: async () => {},
  };

  const scanSecrets = async ({ dir }) => (dir.endsWith('-proof') ? plan.secretsBefore : plan.secrets);

  // Each agent is known by its instructions: [the call it makes here, its planned answers].
  const roles = { 'the Navigator': ['navigate', 'advice'], 'the Announcer': ['announce', 'news'] };
  const roleIn = (messages) => Object.entries(roles).find(([name]) => messages[0].content.includes(`You are ${name}`))?.[1];
  const thinker = {
    id: 'tirion',
    supports: ['text'],
    generate({ messages, onSpend = () => {} }) {
      const [name, key] = roleIn(messages) ?? ['review', 'answers'];
      return act(name, messages.at(-1).content, (turn) => {
        onSpend(pick(plan.used[name], turn));
        return { content: reply(pick(plan[key], turn)), usage: { inputTokens: 1, outputTokens: 1 } };
      });
    },
  };

  return { parts: { git, github, sonar, runTests, mechanic, scanSecrets, thinker }, calls, named, branches, plan };
}

/** A clock that only moves when somebody sleeps. */
export function createClock(start = Date.parse('2026-12-21T16:30:00Z')) {
  let time = start;
  return { now: () => time, sleep: async (ms) => { time += ms; }, advance: (ms) => { time += ms; } };
}

export const shift = (root, world, options = {}) => runShift({
  config: configOf(root, options.config), command: 'once', scrub: createScrub({ root }), connect: () => world.parts, ...options.run,
});

/** One shift in a process of its own, which stops for good when it reaches the call named last. */
async function main([root, command, stopAt]) {
  const world = createWorld(root, {}, async (call) => {
    if (call !== stopAt) return;
    writeFileSync(join(root, 'stopped'), call);
    await new Promise(() => { setInterval(() => {}, 1000); });
  });
  // Real time, except that nobody waits for the next poll.
  let skipped = 0;
  const now = () => Date.now() + skipped;
  await shift(root, world, { run: { command, now, sleep: async (ms) => { skipped += ms; } } });
}

// `node --test` runs every file under test/, this one too, without arguments.
if (process.argv.length > 2) await main(process.argv.slice(2));
