import { mkdir } from 'node:fs/promises';
import { estimateIn } from './budget.mjs';
import { effortArgs, ProviderUnavailable, readResult, resolveCommand, tirionEnv } from './tirion.mjs';

const FLAGS = [
  '--mode', 'ask', '--deny-tool', '*', '--no-subagents', '--no-memory-auto-save', '--ephemeral',
  '--format', 'result-json', '--prompt', '-',
];

const textOf = ({ content }) => (typeof content === 'string' ? content : content.map(({ text }) => text).join('\n'));

/** An Omega `ModelProvider`: an agent with `model: 'tirion'` thinks through Tirion, which gets no tools. */
export function createThinker({ config, run, dir, env }) {
  const { command: [command, ...prefix], timeoutSeconds } = config.tirion;
  const args = [...prefix, ...effortArgs(config), ...FLAGS];

  async function ask(input) {
    // `run` cuts the output of a failed command. Exit 1 still comes with a whole result, so it must not count as one.
    const options = { cwd: dir, env: tirionEnv(config, env), input, timeoutMs: timeoutSeconds * 1000, okCodes: [0, 1] };
    try {
      const text = await run(resolveCommand(command, env), args, options);
      return { ...readResult({ text }), usdMicros: estimateIn(text) };
    } catch (error) {
      return { ...readResult({ text: error.stdout, code: error.code }), usdMicros: estimateIn(error.stdout), error: error.message };
    }
  }

  /** `onSpend` is told what the run used, also when it gave no answer. */
  async function generate({ messages, onSpend = () => {} }) {
    await mkdir(dir, { recursive: true });
    const { state, text, error, tokens, usdMicros } = await ask(messages.map(textOf).join('\n\n'));
    onSpend(usdMicros);
    if (state === 'unavailable') throw new ProviderUnavailable(error);
    // Not retryable, or Omega's runtime would start a run that timed out three more times.
    if (state === 'failed') throw Object.assign(new Error(`Tirion gave no answer: ${error}`), { retryable: false });
    return { content: text, usage: { inputTokens: tokens.input, outputTokens: tokens.output } };
  }

  return { id: 'tirion', supports: ['text'], generate };
}
