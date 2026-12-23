import { httpsUrl } from '../nightdesk/text.mjs';
import { readJson } from './files.mjs';
import { checkDiff, isTestPath } from './guards.mjs';

const DEFAULTS = {
  target: {
    repo: null,
    base: 'main',
    test: ['node', '--test'],
    junit: '.redeye-junit.xml',
    format: null, // the command that lays out the files at its end
    newTest: null, // where Tirion may add one test file when SonarQube asks for more coverage
    sandbox: 'docker',
    image: null,
    trustedAuthors: [],
    only: null,
  },
  sonar: { project: null, host: 'https://sonarcloud.io' },
  hours: 6.5,
  pollMinutes: 10,
  maxRepairs: 2,
  budget: { flightUsd: 5, nightUsd: 30 },
  publish: false,
  tirion: { command: ['tirion'], provider: null, model: null, effort: null, timeoutSeconds: 600 },
  stateDir: '.state',
  workDir: '.work',
  runsDir: 'runs',
  voice: false,
  reportUrl: null,
};

const FLAGS = new Map([['true', true], ['1', true], ['false', false], ['0', false]]);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value !== '';
const isTextList = (value) => Array.isArray(value) && value.every(isText);
const isPositive = (value) => Number.isFinite(value) && value > 0;
const isNumberList = (value) => Array.isArray(value) && value.length > 0 && value.every((number) => Number.isSafeInteger(number) && number > 0);
const isLimit = (value) => value === null || isPositive(value);

/** Whether this names one test file for each pull request, at a place that the guards leave open. */
function isNewTest(value) {
  if (!isText(value) || value.split('{number}').length !== 2) return false;
  const path = value.replace('{number}', '1');
  const isPlain = /^[\w./-]+$/.test(path) && !path.split('/').some((part) => ['', '.', '..'].includes(part));
  const file = { path, oldPath: null, added: [], removed: [], binary: false, mode: null };
  return isPlain && isTestPath(path) && checkDiff([file], { allowTests: true }).length === 0;
}

function merge(file, problems) {
  const config = { ...structuredClone(DEFAULTS), ...file };
  for (const name of ['target', 'sonar', 'budget', 'tirion']) {
    const section = file[name] ?? {};
    if (!isObject(section)) problems.push(`${name} must be an object`);
    config[name] = { ...structuredClone(DEFAULTS[name]), ...(isObject(section) ? section : {}) };
  }
  return config;
}

function applyEnv(config, env) {
  if (env.REDEYE_HOURS) config.hours = Number(env.REDEYE_HOURS);
  if (env.REDEYE_PUBLISH) config.publish = FLAGS.get(env.REDEYE_PUBLISH.toLowerCase()) ?? env.REDEYE_PUBLISH;
  config.sonar.token = env.SONAR_TOKEN || null;
  // Whoever has the address can post there, so it is a secret like the token.
  config.discord = { webhook: env.DISCORD_WEBHOOK || null };
}

function targetProblems({ repo, test, format, newTest, sandbox, image, trustedAuthors, only }) {
  const checks = [
    [isText(repo) && /^[\w-]+\/[\w.-]+$/.test(repo) && !/\/\.{1,2}$/.test(repo), 'target.repo must be "owner/name"'],
    [isTextList(test) && test.length > 0, 'target.test must be a non-empty array of strings'],
    [format === null || (isTextList(format) && format.length > 0), 'target.format must be null or a non-empty array of strings'],
    [newTest === null || isNewTest(newTest), 'target.newTest must be null or the relative path of a test file with {number} in it once'],
    [sandbox === 'docker' || sandbox === 'host', 'target.sandbox must be "docker" or "host"'],
    [sandbox !== 'docker' || isText(image), 'target.image is required when target.sandbox is "docker"'],
    [isTextList(trustedAuthors), 'target.trustedAuthors must be an array of logins'],
    [sandbox !== 'host' || trustedAuthors?.length > 0, 'target.trustedAuthors must not be empty when target.sandbox is "host"'],
    [only === null || isNumberList(only), 'target.only must be null or a non-empty array of pull request numbers'],
  ];
  return checks.filter(([ok]) => !ok).map(([, problem]) => problem);
}

function runProblems({ hours, pollMinutes, maxRepairs, budget, publish, sonar, voice, reportUrl }) {
  const checks = [
    [isPositive(hours), 'hours must be a positive number'],
    [isPositive(pollMinutes), 'pollMinutes must be a positive number'],
    [Number.isInteger(maxRepairs) && maxRepairs >= 0 && maxRepairs <= 3, 'maxRepairs must be an integer from 0 to 3'],
    [isLimit(budget.flightUsd), 'budget.flightUsd must be a positive number, or null for no limit'],
    [isLimit(budget.nightUsd), 'budget.nightUsd must be a positive number, or null for no limit'],
    [typeof publish === 'boolean', 'publish (or REDEYE_PUBLISH) must be true or false'],
    // Without a quality gate nothing vouches for a fix PR.
    [publish !== true || isText(sonar.project), 'publishing needs sonar.project'],
    [typeof voice === 'boolean', 'voice must be true or false'],
    [reportUrl === null || httpsUrl(reportUrl) !== null, 'reportUrl must be null or an https address'],
  ];
  return checks.filter(([ok]) => !ok).map(([, problem]) => problem);
}

function tirionProblems({ command, effort, timeoutSeconds }) {
  const checks = [
    [isTextList(command) && command.length > 0, 'tirion.command must be a non-empty array of strings'],
    [effort === null || isText(effort), 'tirion.effort must be null or a non-empty string'],
    [isPositive(timeoutSeconds), 'tirion.timeoutSeconds must be a positive number'],
  ];
  return checks.filter(([ok]) => !ok).map(([, problem]) => problem);
}

export function loadConfig({ env = process.env, file = 'redeye.config.json' } = {}) {
  const raw = readJson(file, {});
  if (!isObject(raw)) throw new Error(`invalid config ${file}: it must hold a JSON object`);
  const problems = [];
  const config = merge(raw, problems);
  applyEnv(config, env);
  problems.push(...targetProblems(config.target), ...runProblems(config), ...tirionProblems(config.tirion));
  if (problems.length > 0) throw new Error(`invalid config ${file}:\n- ${problems.join('\n- ')}`);
  return config;
}
