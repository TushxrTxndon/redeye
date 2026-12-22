import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { readEvents } from '../src/log.mjs';
import { createScrub } from '../src/scrub.mjs';
import { ProviderUnavailable } from '../src/tirion.mjs';
import { createTrace } from '../src/trace.mjs';
import { ADVICE, createWorld, failing, flightOf, HEAD, shift } from './fixtures/fake-world.mjs';

const FIELDS = ['at', 'kind', 'trace', 'flight', 'workflow', 'step', 'agent', 'tool', 'status', 'durationMs', 'tokens', 'error'];
const TOKEN = `ghp_${'x'.repeat(36)}`;
const HOME = String.raw`C:\Users\zanzibar\keys.txt`;
const PRIVATE = `quokka ${TOKEN} ${HOME}`;

function setup(t, scenario) {
  const root = mkdtempSync(join(tmpdir(), 'redeye trace '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const world = createWorld(root, scenario);
  const state = () => JSON.parse(readFileSync(join(root, 'state', 'shift.json'), 'utf8'));
  const file = (ending) => join(root, 'runs', `${state().shift.runId}${ending}`);
  return { root, world, state, file, start: (run) => shift(root, world, { run }) };
}

const eventOf = (kind, data = {}, extra = {}) => ({ id: 'evt_1', traceId: 'trace_1', runId: 'run_1', kind, timestamp: '2026-12-21T16:30:00.000Z', data, ...extra });

/** A trace in a folder of its own. `make` stands for a new process each time. */
function traceIn(t) {
  const dir = mkdtempSync(join(tmpdir(), 'redeye trace '));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const logged = [];
  const make = () => createTrace({ dir, runId: 'r1', scrub: createScrub({ root: dir }), log: (...event) => logged.push(event) });
  return { dir, path: join(dir, 'r1-trace.jsonl'), logged, make };
}

test('a flight leaves every step that ran, in order, and only fields that are allowed', async (t) => {
  const { file, start } = setup(t);
  await start();
  const lines = readEvents(file('-trace.jsonl'));
  for (const line of lines) assert.deepEqual(Object.keys(line).filter((key) => !FIELDS.includes(key)), []);

  const flown = lines.filter(({ flight }) => flight === 'pr7-aaaaaaaa');
  const stepsOf = (kind) => flown.filter((line) => line.kind === kind).map(({ step }) => step);
  const logged = (name) => readEvents(file('.jsonl')).filter(({ event }) => event === name).map(({ agent }) => agent);
  assert.deepEqual(stepsOf('workflow.step.started'), logged('step-start'));
  assert.deepEqual(stepsOf('workflow.step.finished'), logged('step-done'));
  assert.ok(logged('step-start').length > 10);

  const answered = flown.filter(({ kind }) => kind === 'model.responded');
  assert.deepEqual(answered.map(({ tokens }) => tokens), [{ input: 1, output: 1 }, { input: 1, output: 1 }]);
  assert.ok(flown.some(({ kind, agent }) => kind === 'run.started' && agent === 'navigator'));
  const head = flown.find(({ kind, tool }) => kind === 'tool.finished' && tool === 'inspector-head');
  assert.deepEqual([head.step, head.status, Number.isInteger(head.durationMs)], ['inspector-head', 'succeeded', true]);

  const told = lines.filter(({ kind, workflow }) => kind === 'workflow.step.started' && workflow === 'announcement');
  assert.deepEqual(told.map(({ step, flight }) => [step, flight]), [['announcer-facts', undefined], ['announcer', undefined], ['announcer-check', undefined]]);
});

test('no prompt, answer, result or error text gets in, only the class of the error', async (t) => {
  const { world, file, start } = setup(t, {
    flights: [flightOf(7), flightOf(8)],
    runs: { [HEAD]: { ...failing('adds'), messages: { adds: PRIVATE } } },
    advice: [JSON.stringify({ ...JSON.parse(ADVICE), cause: PRIVATE })],
    answers: [new ProviderUnavailable(PRIVATE)],
    push: [new Error(PRIVATE)],
  });
  const { mergeBase } = world.parts.git;
  let calls = 0;
  world.parts.git.mergeBase = async (...args) => {
    calls += 1;
    if (calls > 1) throw new Error(PRIVATE);
    return mergeBase(...args);
  };
  await start();
  assert.match(world.named('navigate')[0].detail, /quokka/, 'it was in the prompt');
  const text = readFileSync(file('-trace.jsonl'), 'utf8');
  assert.doesNotMatch(text, /quokka|ghp_|zanzibar|Users|keys\.txt|subtracts/);
  const lines = readEvents(file('-trace.jsonl'));
  assert.ok(lines.some(({ kind, error }) => kind === 'run.failed' && error === 'ProviderUnavailable'));
  assert.ok(lines.some(({ kind, flight, status }) => kind === 'workflow.step.failed' && flight === 'pr8-aaaaaaaa' && status === 'failed'));
});

test('a text in a field that is allowed is dropped too, unless it has the form of a name', (t) => {
  const { path, make } = traceIn(t);
  const sink = make()('pr7-a');
  const data = {
    workflowId: PRIVATE, nodeId: HOME, agentId: 'two words', name: 'src/add.mjs', status: PRIVATE, durationMs: PRIVATE, usage: { inputTokens: PRIVATE, outputTokens: 2 },
    errorClass: HOME, error: PRIVATE, input: PRIVATE, metadata: { note: PRIVATE },
  };
  sink.record(eventOf('tool.finished', data));
  sink.record(eventOf('tool.finished', { name: `sk-${'a'.repeat(20)}`, errorClass: 'TypeError' }));
  assert.deepEqual(readEvents(path), [
    { at: '2026-12-21T16:30:00.000Z', kind: 'tool.finished', trace: 'trace_1', flight: 'pr7-a', tokens: { output: 2 } },
    { at: '2026-12-21T16:30:00.000Z', kind: 'tool.finished', trace: 'trace_1', flight: 'pr7-a', tool: '***', error: 'TypeError' },
  ]);
});

test('a step whose error was handled is not told as a success, and takes the time between its events', (t) => {
  const { path, make } = traceIn(t);
  const sink = make()('pr7-a');
  sink.record(eventOf('workflow.step.started', { nodeId: 'navigator' }));
  sink.record(eventOf('workflow.step.finished', { nodeId: 'navigator', errorHandled: { by: 'onError' } }, { timestamp: '2026-12-21T16:30:02.500Z' }));
  const [, done] = readEvents(path);
  assert.deepEqual([done.status, done.durationMs], ['failed', 2500]);
});

test('a second process appends, also after a line that was cut off', (t) => {
  const { path, make } = traceIn(t);
  make()('pr7-a').record(eventOf('run.started'));
  const first = readFileSync(path, 'utf8');
  make()('pr8-a').record(eventOf('run.started'));
  assert.ok(readFileSync(path, 'utf8').startsWith(first));
  assert.deepEqual(readEvents(path).map(({ flight }) => flight), ['pr7-a', 'pr8-a']);

  appendFileSync(path, '{"at":"20');
  make()('pr9-a').record(eventOf('run.started'));
  const lines = readFileSync(path, 'utf8').trimEnd().split('\n');
  assert.deepEqual([lines.length, JSON.parse(lines.at(-1)).flight], [4, 'pr9-a']);
});

test('a trace that cannot be written is logged once and stops no flight', async (t) => {
  const { root, world, state, file, start } = setup(t);
  const connect = ({ shiftDir }) => {
    mkdirSync(join(root, 'runs', `${basename(shiftDir)}-trace.jsonl`), { recursive: true });
    return world.parts;
  };
  await start({ connect });
  assert.deepEqual(state().flights.map(({ result }) => result.status), ['landed']);
  assert.equal(readEvents(file('.jsonl')).filter(({ event }) => event === 'trace-lost').length, 1);
});

test('Omega can list one trace or all, up to a limit, even when nothing can be written', async (t) => {
  const { dir, logged } = traceIn(t);
  writeFileSync(join(dir, 'file'), '');
  const sink = createTrace({ dir: join(dir, 'file'), runId: 'r1', scrub: (value) => value, log: (...event) => logged.push(event), maxEvents: 10 })('pr7-a');
  sink.record(eventOf('run.started', {}, { traceId: 'trace_0' }));
  sink.record(eventOf('run.started'));
  assert.deepEqual((await sink.list('trace_1')).map(({ traceId }) => traceId), ['trace_1']);
  assert.equal((await sink.list()).length, 2);
  for (let turn = 0; turn < 50; turn += 1) sink.record(eventOf('run.started'));
  assert.ok((await sink.list()).length <= 10);
  assert.deepEqual(logged.map(([agent, event]) => [agent, event]), [['tower', 'trace-lost']]);
});
