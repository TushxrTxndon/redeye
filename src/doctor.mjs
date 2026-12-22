import { askDoctor } from './tirion-checks.mjs';

const OLDEST_NODE = [22, 18];
const TIMEOUT_MS = 30_000;

function isNewEnough(version) {
  const [major, minor] = version.replace(/^v/, '').split('.').map(Number);
  return major > OLDEST_NODE[0] || (major === OLDEST_NODE[0] && minor >= OLDEST_NODE[1]);
}

function check(name, fix, probe) {
  return { name, fix, probe };
}

/** One line per error: some checks find several problems at once. */
const problemOf = (error) => (error.errors ?? [error]).map(({ message }) => message.split('\n').join(' ')).join('\n');

/** The id of the image. Docker can fail to find an image by its name for minutes while it still lists it. */
async function findImage(image, tryRun) {
  try {
    return await tryRun('docker', ['image', 'inspect', '--format', '{{.Id}}', image]);
  } catch (error) {
    const list = await tryRun('docker', ['image', 'ls', '--no-trunc', '--quiet', image]).catch(() => '');
    const ids = new Set(list.split('\n').map((line) => line.trim()).filter(Boolean));
    if (ids.size !== 1) throw error;
    return [...ids][0];
  }
}

function dockerChecks({ target }, tryRun, onImage) {
  if (target.sandbox !== 'docker') return [];
  return [
    check('Docker', 'install Docker and start it', () => tryRun('docker', ['info', '--format', '{{.ServerVersion}}'])),
    check(`Docker image ${target.image}`, `run: docker pull ${target.image} (or build it)`, async () =>
      onImage(await findImage(target.image, tryRun))),
  ];
}

function sonarCheck({ sonar: { project }, publish }, sonar) {
  if (!project) {
    return check('SonarQube', 'set sonar.project in redeye.config.json, or turn publish off', () => {
      if (publish) throw new Error('publishing needs a quality gate, and no project is set');
    });
  }
  // No such PR exists, but the answer shows that the project is there and may be read.
  return check(`SonarQube project ${project}`, 'check sonar.project, and set SONAR_TOKEN if the project is private', () =>
    sonar.gate({ pullRequest: '0', sha: '0' }));
}

/**
 * Checks what a night needs. `loadConfig` and `connectSonar` are passed in, so a bad config is a finding like the others.
 * `onImage` gets the id of the Docker image as docker prints it.
 */
export async function examine({ loadConfig, connectSonar, run, env, version = process.version, onImage = () => {} }) {
  const tryRun = (command, args) => run(command, args, { timeoutMs: TIMEOUT_MS });
  let config;
  const first = [
    check('Node.js', 'install Node.js 22.18 or later', () => {
      if (!isNewEnough(version)) throw new Error(`this is ${version}`);
    }),
    check('Config', 'copy redeye.config.example.json to redeye.config.json and edit it', () => {
      config = loadConfig();
    }),
    check('Git', 'install Git and add it to PATH', () => tryRun('git', ['--version'])),
    check('GitHub sign-in', 'install the gh program, then run: gh auth login', () => tryRun('gh', ['auth', 'status'])),
  ];
  const findings = [];
  const probeAll = async (checks) => {
    for (const { name, fix, probe } of checks) {
      const problem = await Promise.resolve().then(probe).then(() => null, problemOf);
      findings.push({ name, problem, fix: problem === null ? null : fix });
    }
  };
  await probeAll(first);
  // The rest depends on the config.
  if (!config) return findings;
  await probeAll([
    ...dockerChecks(config, tryRun, onImage),
    check('Tirion', 'install Tirion or set tirion.command to its full path, then run: tirion doctor', () => askDoctor({ config, run, env })),
    sonarCheck(config, connectSonar(config)),
  ]);
  return findings;
}

export const isReady = (findings) => findings.every(({ problem }) => problem === null);

export function describeFindings(findings) {
  const lines = findings.flatMap(({ name, problem, fix }) =>
    (problem === null ? [`ok       ${name}`] : [`problem  ${name}: ${problem.split('\n').join('\n         ')}`, `         fix: ${fix}`]));
  const bad = findings.filter(({ problem }) => problem !== null).length;
  return [...lines, bad === 0 ? 'Ready for the night.' : `${bad} to fix.`].join('\n');
}
