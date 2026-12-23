import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseLog, readNight, runIdOf } from '../blackbox/night.mjs';
import { VERDICTS } from '../blackbox/verdict.mjs';
import { SAMPLE_MARK } from '../nightdesk/nights.mjs';
import { isRecord } from '../nightdesk/text.mjs';

const SUMMARY = '-summary.json';

function namesIn(dir) {
  try {
    return readdirSync(dir);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

/** `wanted` is only compared. The path that is opened is made from the name in the listing. */
function readListed(dir, names, wanted) {
  const listed = names.find((name) => name === wanted);
  return listed === undefined ? null : readFileSync(join(dir, listed), 'utf8');
}

const lengthOf = ({ startedAt, finishedAt }) => Date.parse(finishedAt) - Date.parse(startedAt);

/** The id of the longest night that has an end, or null. */
function longestFinished(dir, names) {
  const lengths = names.filter((name) => name.endsWith(SUMMARY)).map((name) => name.slice(0, -SUMMARY.length))
    .filter((id) => runIdOf(id) === id)
    .map((id) => ({ id, summary: readNight(dir, id)?.summary }))
    .map(({ id, summary }) => ({ id, length: summary?.ok ? lengthOf(summary.data.shift) : Number.NaN }))
    .filter(({ length }) => length >= 0);
  return lengths.reduce((best, night) => (best === null || night.length > best.length ? night : best), null)?.id ?? null;
}

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

/** What `blackbox --json` found, or null when there is no usable file of this very night. */
function toCheck(text, runId, warn) {
  if (text === null) return null;
  let report = null;
  try {
    report = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    // Told below, together with a file of another night.
  }
  if (report?.runId === runId && isRecord(report.counts) && VERDICTS.every((verdict) => isCount(report.counts[verdict]))) return report;
  warn(`results: ${runId}-blackbox.json is not used, because it is not the JSON that blackbox prints for this night. `
    + 'With ">" Windows PowerShell 5.1 writes UTF-16: use PowerShell 7 or cmd.');
  return null;
}

/** One night with everything `toMarkdown` needs. Without `wanted` it is the longest finished one. Throws when there is none. */
export function loadNight(dir, wanted, warn) {
  const files = namesIn(dir);
  const runId = wanted ?? longestFinished(dir, files);
  if (runId === null) throw new Error(`there is no finished night in ${dir}`);
  const night = readNight(dir, runId);
  if (night === null) throw new Error(`there is no night ${runId} in ${dir}`);
  const { summary, log } = night;
  if (!summary.ok) throw new Error(`night ${runId}: ${summary.why}`);
  const { shift, results } = summary.data;
  if (shift.runId !== runId) throw new Error(`the summary of night ${runId} belongs to another night`);
  const watchman = readListed(dir, files, `${runId}-watchman.jsonl`);
  return {
    runId, shift, results, files,
    events: log.ok ? log.data.events : null,
    watch: watchman === null ? null : parseLog(watchman),
    check: toCheck(readListed(dir, files, `${runId}-blackbox.json`), runId, warn),
    sample: files.includes(SAMPLE_MARK),
  };
}
