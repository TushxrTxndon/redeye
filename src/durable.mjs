import { join } from 'node:path';
import {
  agent, agentStep, AgentWorkflowRunner, createOmega, FileOmegaDurableTaskJournalStore, tool,
} from '@future-agi/omega-core';
import { readJson, writeAtomic } from './files.mjs';

const MAX_SUPERSTEPS = 100;

export const readCheckpoint = (dir) => readJson(join(dir, 'checkpoint.json'), null);

/** The newest step output in a checkpoint that `accepts` wants, or null. */
export const outputIn = (checkpoint, accepts) =>
  checkpoint?.state.steps.findLast(({ output }) => accepts(output?.content))?.output.content ?? null;

/** An Omega agent that can only answer in text. */
export const textAgent = (id, name, instructions, thinker) => agent({ id, name, instructions, model: thinker.id, tools: [] });

/**
 * A step in which an agent answers. A failed answer is an empty one, which the step after it has to deal with.
 * An outage stops the workflow instead, to be resumed later, unless the agent is `optional`.
 */
export function answerStep(who, { inputFrom, trouble, log, optional = false }) {
  return agentStep(who.spec.id, who, {
    inputFrom,
    onError(error) {
      if (error.name === 'ProviderUnavailable' && !optional) return undefined;
      log(who.spec.id, 'no-answer', { error: trouble.error ?? error });
      trouble.error = null;
      return { update: { content: '' } };
    },
  });
}

/**
 * Runs a workflow whose tools are `steps` ({ id: { description, work } }). A checkpoint is awaited after every step
 * and a journal keeps the result of each finished one, so a new process goes on with the step that was cut off and
 * repeats none before it. Resolves to the last checkpoint; rejects with what stopped the workflow. `trace` is the
 * `TraceSink` that Omega tells of its events.
 */
export async function runDurably({ dir, runId, thinker, agents, steps, describe, input, trace, onEvent = () => {} }) {
  const checkpoint = readCheckpoint(dir);
  if (checkpoint?.nextNodeIds.length === 0) return checkpoint;

  // Omega masks the errors of tools and agents, and Tower has to know what kind it was.
  const trouble = { error: null };
  const noting = (call) => async (...args) => {
    try {
      return await call(...args);
    } catch (error) {
      trouble.error = error;
      throw error;
    }
  };
  const tools = Object.fromEntries(Object.entries(steps).map(([id, { description, work }]) => [id, tool({
    name: id,
    description,
    inputSchema: { type: 'object', additionalProperties: true },
    // Without this Omega would refuse for good a step that was killed half-way. Each one is safe to repeat.
    annotations: { idempotent: true },
    execute: noting(work),
  })]));
  const provider = { ...thinker, generate: noting((request) => thinker.generate(request)) };
  const app = createOmega({ providers: [provider], agents, tools: Object.values(tools), trace });
  const runner = new AgentWorkflowRunner({
    runtime: app.runtime,
    agents: agents.map(({ spec }) => spec),
    maxSupersteps: MAX_SUPERSTEPS,
    durability: 'sync',
    journal: { store: new FileOmegaDurableTaskJournalStore(join(dir, 'journal.jsonl')), runId },
    onCheckpoint(saved) {
      // A failed step leaves the checkpoint before it in place, so it is resumed just like one that was killed.
      if (saved.phase === 'after_superstep') writeAtomic(join(dir, 'checkpoint.json'), JSON.stringify(saved));
    },
    onEvent,
  });

  const workflow = describe({ tools, trouble });
  const { status, steps: done } = await (checkpoint
    ? runner.resume(workflow, { input }, { checkpoint })
    : runner.run(workflow, { input }));
  if (status !== 'succeeded') throw trouble.error ?? new Error(done.at(-1)?.error ?? 'the workflow stopped');
  return readCheckpoint(dir);
}
