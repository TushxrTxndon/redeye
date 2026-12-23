import { clip as cut, sentence } from '../nightdesk/text.mjs';
import { nameSome } from './orders.mjs';

const MAX_QUOTE = 110; // so that a report, which cuts a reason at 300 characters, still shows both errors
// Notes that a job gives for any error.
const SAY_NOTHING = [
  /^(?:error: )?(?:the )?(?:process|command|script)(?: '[^']*')? (?:completed|failed|exited) with (?:exit )?(?:code|status) \d+\.?$/i,
  /^(?:error: )?the (?:operation|job|run|strategy configuration) was cancell?ed\b/i,
  /^(?:error|failed|failure)?[.!:]?$/i,
];
// What differs from run to run, and what takes its place when two notes are compared.
const PLACES = [
  [/(?<![\w.-])(?:\/private|\/var)?\/tmp\/[^\s/:'"),;\]]+(?:\/pytest-\d+)?/g, '<folder>'],
  [/\/var\/folders\/[^\s/]+\/[^\s/]+\/T\/[^\s/:'"),;\]]+/g, '<folder>'],
  [/[\\/]_temp[\\/]{1,2}[^\s\\/:'"),;\]]+/g, '<folder>'],
  [/[\\/]Local[\\/]{1,2}Temp[\\/]{1,2}[^\s\\/:'"),;\]]+/gi, '<folder>'],
  [/\bat 0x[0-9a-f]+/gi, '<address>'],
];
const MOMENTS = [
  [/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}[\d:.,]*(?:Z|[+-]\d{2}:?\d{2})?/g, '<time>'],
  [/\b\d{1,2}:\d{2}:\d{2}(?:[.,]\d+)?\b/g, '<time>'],
  [/(?<=^|[\s([=:,~]|\d[hm])\d+(?:\.\d+)?\s?(?:[mnu]?s|[hm])(?![a-z])/gi, '<duration>'],
  [/\b\d+(?:\.\d+)? (?:hour|min(?:ute)?|(?:milli)?sec(?:ond)?)s?\b/gi, '<duration>'],
  [/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '<id>'],
  // A commit, whole or short: letters and digits, so that neither a number nor a word is taken for one.
  [/\b(?=\d*[a-f])(?=[a-f]*\d)[0-9a-f]{7,64}\b/gi, '<commit>'],
  [/(?<![\w.])\d{8,}\b/g, '<id>'],
  [/\b(?:pid|id)[ #:=]{1,3}\d+\b/gi, '<id>'],
];
// In such a note a time or a number can be the very value that is wrong.
const COMPARES = /[=!]=|\b(?:expected|actual|assert|got|received|should be|to be|to equal|to match|not equal)\b/i;

const isTelling = ({ whole }) => !SAY_NOTHING.some((pattern) => pattern.test(whole));

/** A note without what differs from run to run. */
function essenceOf({ whole, where }) {
  const passing = COMPARES.test(whole) ? PLACES : [...PLACES, ...MOMENTS];
  return passing.reduce((text, [pattern, word]) => text.replaceAll(pattern, word), `${where} ${whole}`);
}

/**
 * Compares what one job says on a commit and on the base. `cause` is what both say, or null when that is not known.
 * With `here` and `there` it is another error.
 */
function compareNotes(ours = [], theirs = []) {
  const mine = ours.filter(isTelling);
  const known = new Map(theirs.filter(isTelling).map((note) => [essenceOf(note), note]));
  if (mine.length === 0 || known.size === 0) return { cause: null };
  const other = mine.find((note) => !known.has(essenceOf(note)));
  if (other) return { cause: null, here: other, there: known.values().next().value };
  return { cause: known.get(essenceOf(mine[0])).line };
}

/** Compares why jobs are red on a commit and on the base. `agent` is who asks, and `here` is what it calls that commit. */
export function createCauses({ agent, here: place, baseBranch, scrub, log, github }) {
  // What the jobs of a commit of the base say, by commit and then by name, so that a night asks for it once.
  const baseNotes = new Map();

  /** Why these checks are red on `sha`, by name. The flight goes on without it too, so a failure costs only the cause. */
  async function notesOn(sha, names, id) {
    try {
      return await github.failureNotes({ sha, names });
    } catch (error) {
      log(agent, 'notes-failed', { flight: id, error });
      return new Map();
    }
  }

  /** The same for the base. What could not be read is not kept, so the next flight asks again. */
  async function notesOnBase(tip, names, id) {
    const known = baseNotes.get(tip) ?? new Map();
    const missing = names.filter((name) => !known.has(name));
    const found = missing.length > 0 ? await notesOn(tip, missing, id) : [];
    const all = new Map([...known, ...found]);
    baseNotes.set(tip, all);
    return all;
  }

  /** Each of these checks with what `compareNotes` says of it, and with its notes on the base as `theirs`. */
  async function compareJobs({ id, sha, tip, names }) {
    const theirs = await notesOnBase(tip, names, id);
    const ours = await notesOn(sha, names, id);
    return names.map((name) => ({ name, theirs: theirs.get(name) ?? [], ...compareNotes(ours.get(name), theirs.get(name)) }));
  }

  /** Both errors of the first job that fails here for another reason than on the base, or null when there is none. */
  function anotherReason(jobs) {
    const [first, ...others] = jobs.filter(({ here }) => here);
    if (!first) return null;
    const { name, here, there } = first;
    // Their first lines can be the same.
    const part = ['line', 'whole', 'where'].find((key) => here[key] !== there[key]);
    const [ours, theirs] = [here, there].map((note) => sentence(cut(scrub(note[part]), MAX_QUOTE)));
    const more = others.length > 0 ? ` For another reason too: ${nameSome(scrub(others.map((job) => job.name)))}.` : '';
    return `${nameSome([scrub(name)])} is red on ${baseBranch} too, but for another reason. ${place}: ${ours} On ${baseBranch}: ${theirs}${more}`;
  }

  return { compareJobs, anotherReason };
}
