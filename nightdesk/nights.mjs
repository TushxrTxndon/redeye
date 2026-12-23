import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readJson } from '../src/files.mjs';
import { readEvents } from '../src/log.mjs';
import { byCodeUnit } from '../src/order.mjs';
import { clip, isRecord, listOf } from './text.mjs';
import { wavSeconds } from './voice.mjs';

// The run id becomes a file name and an address on the site, so only plain ones are taken.
const SUMMARY = /^(\w[\w-]*)-summary\.json$/;
export const isRunId = (text) => SUMMARY.test(`${text}-summary.json`);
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

const timeOf = (value) => (typeof value === 'string' ? Date.parse(value) : Number.NaN);

/** The kills that the watchman planned to test the restart, as its diary has them, or null when it planned none. */
function readKills(path, warn) {
  let diary;
  try {
    diary = existsSync(path) ? readEvents(path).filter(isRecord) : [];
  } catch (error) {
    warn(error.message);
    return null;
  }
  const planned = diary.filter(({ event }) => event === 'planned').flatMap(({ kills }) => listOf(kills)).map(timeOf).filter(Number.isFinite);
  const done = diary.filter(({ event }) => event === 'killed')
    .map(({ at, plannedAt }) => ({ at: timeOf(at), plannedAt: timeOf(plannedAt) }))
    .filter(({ at, plannedAt }) => Number.isFinite(at) && Number.isFinite(plannedAt));
  const skipped = diary.filter(({ event }) => event === 'skipped')
    .map(({ kills, why }) => ({ kills: isCount(kills) ? kills : 1, why: clip(why) }));
  return planned.length + done.length + skipped.length > 0 ? { planned, done, skipped } : null;
}

const VERDICTS = new Set(['right', 'wrong', 'unsure']);

/** What is wrong with one draft of a review, or ''. */
function draftProblem(draft, known) {
  if (!isCount(draft?.number)) return 'it has a draft without a number';
  const name = `draft ${draft.number}`;
  if (!known.has(draft.number)) return `${name} is not in this night`;
  if (!VERDICTS.has(draft.verdict)) return `the verdict on ${name} is not right, wrong or unsure`;
  return typeof draft.note === 'string' ? '' : `the note on ${name} is not a text`;
}

function reviewProblem(review, results) {
  if (!isRecord(review) || !Array.isArray(review.drafts)) return 'it is not a review';
  if (typeof review.by !== 'string' || review.by.trim() === '') return 'it does not say who read the drafts';
  if (Number.isNaN(timeOf(review.at))) return 'it does not say when the drafts were read';
  const known = new Set(results.map(({ fix }) => fix?.number));
  const problem = review.drafts.map((draft) => draftProblem(draft, known)).find(Boolean);
  if (problem) return problem;
  return new Set(review.drafts.map(({ number }) => number)).size < review.drafts.length ? 'it has a draft twice' : '';
}

/** What a person wrote about each draft after reading it, or null. One mistake costs the whole file, because nobody can tell what else is wrong. */
function readReview(path, results, warn) {
  if (!existsSync(path)) return null;
  try {
    const review = readJson(path, null);
    const problem = reviewProblem(review, results);
    if (problem) throw new Error(`${path} counts as no review: ${problem}`);
    return review.drafts;
  } catch (error) {
    warn(error.message);
    return null;
  }
}

const MAX_SECONDS = 600;
const isLength = (value) => Number.isFinite(value) && value > 0 && value < MAX_SECONDS;

/** What is known of a recording that Redeye did not write itself: its length or null, and the name of the voice or ''. */
function readVoice(path, warn) {
  let voice;
  try {
    voice = readJson(path, null);
  } catch (error) {
    warn(error.message);
  }
  const { seconds, reader } = isRecord(voice) ? voice : {};
  return { seconds: isLength(seconds) ? seconds : null, reader: typeof reader === 'string' ? clip(reader, 40) : '' };
}

/** The recording of a night, as { recording, seconds, reader }. A WAV file tells its own length, and any other has a file beside it for that. */
function readRecording(path, warn) {
  const recording = RECORDINGS.find((ending) => existsSync(path(`-handover${ending}`))) ?? null;
  if (recording === null) return { recording, seconds: null, reader: '' };
  if (recording === '.wav') return { recording, seconds: wavSeconds(readFileSync(path('-handover.wav'))), reader: '' };
  return { recording, ...readVoice(path('-handover-voice.json'), warn) };
}

function readNight(dir, runId, warn) {
  const path = (ending) => join(dir, `${runId}${ending}`);
  const summary = readJson(path('-summary.json'), null);
  const results = listOf(summary?.results).filter(isRecord);
  const transcript = path('-handover.txt');
  return {
    runId,
    shift: isRecord(summary?.shift) ? summary.shift : {},
    results,
    ...readLog(path('.jsonl'), warn),
    hasLog: existsSync(path('.jsonl')),
    ...readRecording(path, warn),
    kills: readKills(path('-watchman.jsonl'), warn),
    transcript: existsSync(transcript) ? readFileSync(transcript, 'utf8') : '',
    check: readCheck(path('-blackbox.json'), runId, warn),
    review: readReview(path('-review.json'), results, warn),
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
