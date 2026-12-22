import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { run } from '../src/exec.mjs';

const node = (script, options) => run(process.execPath, ['-e', script], options);

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test('resolves to stdout and passes input, env and cwd through', async () => {
  const script = 'process.stdin.on("data", (d) => process.stdout.write(`${d}|${process.env.X}|${process.cwd()}`))';
  const cwd = process.cwd();
  assert.equal(await node(script, { input: 'héllo', env: { X: 'y' }, cwd }), `héllo|y|${cwd}`);
});

test('arguments are not interpreted by a shell', async () => {
  const hostile = 'a b; echo $HOME && "x"';
  const out = await run(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', hostile]);
  assert.equal(out, hostile);
});

test('rejects with code and the tail of the output', async () => {
  const script = 'process.stdout.write("out"); process.stderr.write("a".repeat(5000) + "END"); process.exitCode = 3';
  await assert.rejects(node(script), (error) => {
    assert.equal(error.code, 3);
    assert.equal(error.stdout, 'out');
    assert.equal(error.stderr.length, 4000);
    assert.ok(error.stderr.endsWith('END'));
    return true;
  });
});

test('okCodes accepts other exit codes', async () => {
  assert.equal(await node('process.stdout.write("x"); process.exitCode = 1', { okCodes: [0, 1] }), 'x');
});

test('a missing program rejects with ENOENT', async () => {
  await assert.rejects(run('redeye-no-such-program', []), { code: 'ENOENT' });
});

test('onOutput sees both streams as they arrive, and its failure rejects the run', async () => {
  let seen = '';
  const script = 'process.stdout.write("out"); process.stderr.write("err")';
  assert.equal(await node(script, { onOutput: (chunk) => { seen += chunk; } }), 'out');
  assert.ok(seen.includes('out') && seen.includes('err'));
  const onOutput = () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); };
  await assert.rejects(node(script, { onOutput }), { code: 'ENOSPC' });
});

test('endless output is cut off long before the timeout', async () => {
  const script = 'const s = "x".repeat(1 << 20); const go = () => process.stdout.write(s, go); go()';
  await assert.rejects(node(script, { timeoutMs: 50_000 }), { code: 'ENOBUFS' });
});

test('when the tree cannot be killed, the process itself still is', async () => {
  let pid;
  const kill = (child) => { pid = child.pid; };
  await assert.rejects(node('setTimeout(() => {}, 15000)', { timeoutMs: 200, kill }), { code: 'ETIMEDOUT' });
  assert.equal(alive(pid), false);
});

// Refuses the tree kill and the fallback, so the process lives on.
const REFUSE = '(child) => { child.kill = () => false; }';

test('a process that survives every kill cannot hold the run or the exit of Node', async () => {
  const script = `
    import { run } from ${JSON.stringify(new URL('../src/exec.mjs', import.meta.url).href)};
    const started = Date.now();
    run(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'], { timeoutMs: 200, kill: ${REFUSE} })
      .catch((error) => console.log(error.code, Date.now() - started < 5200));
  `;
  const started = Date.now();
  const out = await run(process.execPath, ['--input-type=module', '-e', script], { timeoutMs: 30_000 });
  assert.equal(out.trim(), 'ETIMEDOUT true');
  assert.ok(Date.now() - started < 12_000);
});

test('a timeout kills the whole process tree', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'redeye-exec-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  const pidFile = join(dir, 'pid');
  const script = `
    const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
    require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));
    setInterval(() => {}, 1000);
  `;
  await assert.rejects(node(script, { timeoutMs: 3000 }), { code: 'ETIMEDOUT' });
  const pid = Number(await readFile(pidFile, 'utf8'));
  for (let i = 0; i < 50 && alive(pid); i++) await sleep(100);
  assert.equal(alive(pid), false);
});
