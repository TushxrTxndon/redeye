import { setTimeout as delay } from 'node:timers/promises';
import { clip, count, flatten, httpsUrl } from '../nightdesk/text.mjs';

const TIMEOUT_MS = 10_000;
const RETRY_MS = 1000;
const LONGEST_WAIT_MS = 5000;
const HOSTS = new Set(['discord.com', 'discordapp.com']);
const WEBHOOK_PATH = /^\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+$/;
const NO_MENTIONS = { parse: [] };

// Discord takes 2,000 letters of plain text, and 256 in the title and 4,096 in the description of an embed.
const MAX_CONTENT = 2000;
// Escaping can double a text, so each is cut to half of its room before that.
const MAX_TITLE = 128;
const MAX_CAUSE = 300;
const MAX_NAMES = 5;
const MAX_NAME = 60;
const MAX_LINE = 160;
const MAX_LABEL = 20;
const MAX_URL = 400;
// Together with the link to the report these two stay below the 4,096.
const ROOM_FOR_STOPS = 1700;
const ROOM_FOR_ACTIONS = 1700;

/** The address when it is a webhook of Discord, otherwise null. */
function webhookUrl(webhook) {
  const url = httpsUrl(webhook);
  if (!url) return null;
  const { host, username, password, pathname } = new URL(url);
  return HOSTS.has(host) && !username && !password && WEBHOOK_PATH.test(pathname) ? url : null;
}

/** How long to wait before the second try, or null when there is no point in one. */
function retryWait({ status, headers }) {
  if (status !== 429 && status < 500) return null;
  const asked = Number(headers.get('retry-after')) * 1000 || 0;
  return asked > LONGEST_WAIT_MS ? null : Math.max(RETRY_MS, asked);
}

function bodyOf(message) {
  const { content, embeds } = typeof message === 'string' ? { content: message.slice(0, MAX_CONTENT) } : message;
  return JSON.stringify({ content, embeds, allowed_mentions: NO_MENTIONS });
}

/**
 * Posts `message`, a text or what `morningMessage` made. Resolves to whether Discord took it. The address is a secret
 * and an error of fetch can name it, so nothing about a failure is passed on.
 */
export async function postMorning({ webhook, message, fetch = globalThis.fetch, sleep = delay, timeoutMs = TIMEOUT_MS } = {}) {
  try {
    const url = webhookUrl(webhook);
    if (!url) return false;
    const body = bodyOf(message);
    const send = () => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
    });
    const first = await send();
    if (first.ok) return true;
    const wait = retryWait(first);
    if (wait === null) return false;
    await sleep(wait);
    return (await send()).ok;
  } catch {
    return false;
  }
}

// The zero-width space stops Discord from turning @names and bare addresses into mentions and links.
const escapeMarkdown = (text) =>
  flatten(text)
    .replaceAll(/[\\`*_~|<[\]]/g, String.raw`\$&`)
    .replaceAll(/(?<=@)|(?<=:)(?=\/\/)|(?<=www)(?=\.)/gi, '\u200B');

const say = (text, max) => escapeMarkdown(clip(text, max));
const percent = (char) => `%${char.codePointAt(0).toString(16).toUpperCase()}`;

/** `text` is ours; an address that is unsafe or too long leaves it without a link. */
function link(text, address) {
  const url = httpsUrl(address)?.replaceAll(/[()\\]/g, percent);
  return url?.length <= MAX_URL ? `[${text}](${url})` : null;
}

/** As many entries as there is room for, then how many were left out. */
function fit(entries, room, noun) {
  const more = (left) => `and ${left} more ${noun}`;
  const shown = [];
  let size = more(entries.length).length;
  for (const entry of entries) {
    size += entry.length + 1;
    if (size > room) break;
    shown.push(entry);
  }
  const left = entries.length - shown.length;
  return [...shown, left > 0 && more(left)].filter(Boolean).join('\n');
}

function brokenNames({ noun, names }) {
  const left = names.length - MAX_NAMES;
  const shown = names.slice(0, MAX_NAMES).map((name) => say(name, MAX_NAME)).join(', ');
  return `The same broken ${noun}${names.length === 1 ? '' : 's'}: ${shown}${left > 0 ? ` and ${left} more` : ''}`;
}

function stopText(stop) {
  const reason = stop.cause ? `“${say(stop.cause, MAX_CAUSE)}”` : brokenNames(stop);
  return `**Ground stop: ${count(stop.flights.length, 'flight')}**\n${reason}\nNobody needs to touch these pull requests.`;
}

function actionText({ label, number, line, url }) {
  const name = `#${Number(number)}`;
  return `**${say(label, MAX_LABEL)}** ${link(name, url) ?? name} ${say(line, MAX_LINE)}`;
}

/** The one message of a morning, from what `decide` found. It counts no flight itself and `scrub` sees every word. */
export function morningMessage({ scrub, ...facts }) {
  const { headline, stops, actions, reportUrl } = scrub(facts);
  const description = [
    fit(stops.map(stopText), ROOM_FOR_STOPS, 'ground stops'),
    actions.length > 0 && `**Needs you**\n${fit(actions.map(actionText), ROOM_FOR_ACTIONS, 'pull requests')}`,
    link('Read the whole report', reportUrl),
  ].filter(Boolean).join('\n\n');
  return { embeds: [{ title: say(headline, MAX_TITLE), description }], allowed_mentions: NO_MENTIONS };
}
