import { appendFileSync, readFileSync, truncateSync } from 'node:fs';
import { join } from 'node:path';
import { appendLine } from './files.mjs';

const SECRETS = [
  /gh[pousr]_[A-Za-z0-9]{16,}/g,
  /github_pat_\w{20,}/g,
  /sq[pua]_[A-Za-z0-9]{16,}/g,
  /(?<![A-Za-z0-9])sk-[\w-]{16,}/g, // OpenAI and Anthropic
  /AIza[\w-]{30,}/g,
];

const mask = (text) => SECRETS.reduce((out, secret) => out.replace(secret, '***'), text);

function scrub(key, value) {
  if (typeof value === 'string') return mask(value);
  if (value instanceof Error) return mask(value.stack ?? value.message);
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [mask(name), item]));
}

/** Bare when unambiguous, otherwise JSON, so one event is always one line. */
function show(value) {
  if (typeof value === 'string' && /^[^\s"\p{Cc}]+$/u.test(value)) return value;
  return JSON.stringify(value).replaceAll('\u2028', String.raw`\u2028`).replaceAll('\u2029', String.raw`\u2029`);
}

function readable({ at, runId, agent, event, ...data }) {
  const pairs = Object.entries(data).map(([key, value]) => `${show(key)}=${show(value)}`);
  return [`[${at}]`, show(agent), show(event), ...pairs].join(' ');
}

function parses(line) {
  try {
    JSON.parse(line);
    return true;
  } catch {
    return false;
  }
}

/** A crash can leave half a line; appending after it would corrupt the middle of the file. */
function repairTail(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  const end = text.lastIndexOf('\n') + 1;
  if (end === text.length) return;
  if (parses(text.slice(end))) appendFileSync(path, '\n');
  else truncateSync(path, Buffer.byteLength(text.slice(0, end)));
}

export function createLog({ dir, runId, now = () => new Date(), echo = false }) {
  const jsonl = join(dir, `${runId}.jsonl`);
  const plain = join(dir, `${runId}.log`);
  repairTail(jsonl);
  return function log(agent, event, data = {}) {
    const at = new Date(now()).toISOString();
    const json = JSON.stringify({ at, runId, agent, event, ...data }, scrub);
    const line = readable(JSON.parse(json));
    appendLine(jsonl, json);
    appendLine(plain, line);
    if (echo) console.log(line);
  };
}

export function readEvents(path) {
  const lines = readFileSync(path, 'utf8').split('\n');
  const last = lines.pop();
  if (parses(last)) lines.push(last);
  return lines.flatMap((line, index) => {
    if (line.trim() === '') return [];
    try {
      return [JSON.parse(line)];
    } catch (error) {
      throw new Error(`corrupt line ${index + 1} in ${path}: ${error.message}`, { cause: error });
    }
  });
}
