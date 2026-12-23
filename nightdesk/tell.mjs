import { join } from 'node:path';
import { discordOf, slackOf } from './chat.mjs';
import { readReceipts } from './followup.mjs';
import { isRunId, readNights } from './nights.mjs';
import { describeNight } from './report.mjs';
import { httpsUrl } from './text.mjs';

const TIMEOUT_MS = 10_000;
const SEND = '--send';
const USAGE = `Usage: npm run tell -- <runId> [${SEND}]
Prints the morning message for Slack and Discord. With ${SEND} it posts them to SLACK_WEBHOOK and DISCORD_WEBHOOK, each only when it is set.`;

// The check for Discord is that of src/notify.mjs, which does not export it.
const CHANNELS = [
  { name: 'Slack', key: 'SLACK_WEBHOOK', hosts: ['hooks.slack.com'], path: /^\/services\/\w+\/\w+\/\w+$/, payloadOf: slackOf },
  { name: 'Discord', key: 'DISCORD_WEBHOOK', hosts: ['discord.com', 'discordapp.com'], path: /^\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+$/, payloadOf: discordOf },
];

/** The address when it is a webhook of this channel, otherwise null. */
function webhookUrl(address, { hosts, path }) {
  const url = httpsUrl(address);
  if (!url) return null;
  const { host, username, password, pathname } = new URL(url);
  return hosts.includes(host) && !username && !password && path.test(pathname) ? url : null;
}

/** Posts once. The address is a secret and an error of fetch can name it, so nothing about an error is passed on. */
async function post(url, payload, { fetch, timeoutMs }) {
  try {
    const { ok } = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
    });
    return ok === true;
  } catch {
    return false;
  }
}

/** Resolves to whether the message of one channel arrived. */
async function tellOne(channel, payload, { env, print, ...options }) {
  const { name, key } = channel;
  const url = webhookUrl(env[key], channel);
  if (!url) {
    print(`tell: ${key} is not the address of a ${name} webhook, so nothing was sent there.`);
    return false;
  }
  const isTold = await post(url, payload, options);
  print(isTold ? `tell: ${name} took the message.` : `tell: the message did not arrive at ${name}.`);
  return isTold;
}

async function sendAll(messages, options) {
  const set = messages.filter(({ channel }) => options.env[channel.key]);
  if (set.length === 0) {
    options.print('tell: no address is set in SLACK_WEBHOOK or DISCORD_WEBHOOK, so nothing was sent.');
    return 1;
  }
  const told = [];
  for (const { channel, payload } of set) told.push(await tellOne(channel, payload, options));
  return told.every(Boolean) ? 0 : 1;
}

/** Resolves to the exit code. */
export async function main(args, { env = process.env, fetch = globalThis.fetch, folder = process.cwd(), print = console.log, timeoutMs = TIMEOUT_MS } = {}) {
  const [runId, option] = args;
  if (args.length < 1 || args.length > 2 || !isRunId(runId) || (args.length === 2 && option !== SEND)) {
    print(USAGE);
    return 2;
  }
  const warn = () => {}; // `npm run nightdesk` tells what is wrong with a record
  const night = readNights(join(folder, 'runs'), warn).find((one) => one.runId === runId);
  if (!night) {
    print(`tell: there is no night ${runId} in runs/`);
    return 1;
  }
  const described = describeNight({ ...night, receipts: readReceipts(join(folder, 'docs', 'receipts'), warn) });
  const messages = CHANNELS.map((channel) => ({ channel, payload: channel.payloadOf(described) }));
  for (const { channel, payload } of messages) print(`${channel.name}:\n${JSON.stringify(payload, null, 2)}`);
  if (option === SEND) return sendAll(messages, { env, fetch, print, timeoutMs });
  print(`Nothing was sent. Add ${SEND} to send it.`);
  return 0;
}

if (import.meta.main ?? process.argv[1] === join(import.meta.dirname, 'tell.mjs')) {
  process.exitCode = await main(process.argv.slice(2));
}
