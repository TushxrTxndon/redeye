import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readJson } from '../src/files.mjs';
import { readEvents } from '../src/log.mjs';
import { byCodeUnit } from '../src/order.mjs';
import { isRecord, listOf } from './text.mjs';

// The run id becomes a file name and an address on the site, so only plain ones are taken.
const SUMMARY = /^(\w[\w-]*)-summary\.json$/;
const RECORDINGS = ['.mp3', '.m4a', '.wav'];
/** A runs folder with this file in it holds invented flights, and every page made from it says so. */
export const SAMPLE_MARK = 'SAMPLE.txt';

/** A log that cannot be read costs the night its replay, not its page. */
function readLog(path, warn) {
  if (!existsSync(path)) return { events: [], logProblem: 'The log of this night is missing, so there is no replay.' };
  try {
    return { events: readEvents(path).filter(isRecord), logProblem: '' };
  } catch (error) {
    warn(error.message);
    return { events: [], logProblem: 'The log of this night is damaged, so there is no replay.' };
  }
}

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

/** What `npm run blackbox -- <runId> --json` found, or null when there is no proof that somebody was asked. */
function readCheck(path, runId, warn) {
  let report;
  try {
    report = readJson(path, null);
  } catch (error) {
    warn(error.message);
    return null;
  }
  if (!isRecord(report) || report.runId !== runId || !isRecord(report.counts) || !isRecord(report.requests)) return null;
  const { confirmed, contradicted, 'not checked': notChecked } = report.counts;
  const { github, sonar } = report.requests;
  const at = typeof report.checkedAt === 'string' ? Date.parse(report.checkedAt) : Number.NaN;
  if (Number.isNaN(at) || ![confirmed, contradicted, notChecked, github, sonar].every(isCount)) return null;
  const asked = [github > 0 && 'GitHub', sonar > 0 && 'SonarQube'].filter(Boolean);
  return asked.length > 0 ? { at, asked, confirmed, contradicted, notChecked } : null;
}

function readNight(dir, runId, warn) {
  const path = (ending) => join(dir, `${runId}${ending}`);
  const summary = readJson(path('-summary.json'), null);
  const recording = RECORDINGS.find((ending) => existsSync(path(`-handover${ending}`)));
  const transcript = path('-handover.txt');
  return {
    runId,
    shift: isRecord(summary?.shift) ? summary.shift : {},
    results: listOf(summary?.results).filter(isRecord),
    ...readLog(path('.jsonl'), warn),
    hasLog: existsSync(path('.jsonl')),
    recording: recording ?? null,
    transcript: existsSync(transcript) ? readFileSync(transcript, 'utf8') : '',
    check: readCheck(path('-blackbox.json'), runId, warn),
    sample: existsSync(join(dir, SAMPLE_MARK)),
  };
}

const startOf = ({ shift, events }) => Date.parse(shift.startedAt ?? events[0]?.at) || 0;

/** Every night in the folder, the newest first. */
export function readNights(dir, warn = console.warn) {
  const names = existsSync(dir) ? readdirSync(dir) : [];
  return names
    .flatMap((name) => SUMMARY.exec(name)?.[1] ?? [])
    .map((runId) => readNight(dir, runId, warn))
    .sort((a, b) => startOf(b) - startOf(a) || byCodeUnit(b.runId, a.runId));
}
