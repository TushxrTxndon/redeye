import { newestOf, tellNothing } from '../src/decisions.mjs';
import { inTheAir } from './moments.mjs';
import { link, list, section } from './parts.mjs';
import { clip, count, html, httpsUrl, isRecord, listOf, sentence } from './text.mjs';

const MINUTE_MS = 60_000;
const CLOSE_MS = 5 * MINUTE_MS;
// The most serious one first, with its name on a boarding pass.
const KINDS = new Map([['tests', 'A failing test'], ['types', 'Types'], ['lint', 'Lint'], ['formatting', 'Formatting']]);
const TOOLS = new Map([['black', 'formatting'], ['isort', 'formatting'], ['mypy', 'types']]);

function kindOfOne(failure) {
  const tool = /^lint\.([\w-]+) > /.exec(failure)?.[1];
  return tool ? TOOLS.get(tool) ?? 'lint' : 'tests';
}

/** What a repair was about: the most serious of the failures, or null when the record names none. */
export function kindOf(failures) {
  const kinds = new Set(failures.map(kindOfOne));
  return [...KINDS.keys()].find((kind) => kinds.has(kind)) ?? null;
}

export const kindName = (failures) => KINDS.get(kindOf(failures)) ?? null;

/** All of them, as one says it: the one draft, both drafts, all 9 drafts. */
function allOf(number, noun) {
  if (number === 1) return `the one ${noun}`;
  return number === 2 ? `both ${noun}s` : `all ${number} ${noun}s`;
}

/** An attempt that changed nothing is no repair, so it is not counted as a refused one. */
function refusedLine(results) {
  const stopped = results.flatMap(({ repairs }) => listOf(repairs)).filter((repair) => isRecord(repair) && repair.refusedBy);
  const nothing = stopped.filter(({ reasons }) => listOf(reasons).some(tellNothing)).length;
  const refused = stopped.length - nothing;
  return [
    refused > 0 && `${count(refused, 'repair')} ${refused === 1 ? 'was' : 'were'} refused.`,
    nothing > 0 && `In ${count(nothing, refused > 0 ? 'more attempt' : 'attempt')} Tirion changed nothing.`,
  ].filter(Boolean).join(' ');
}

function kindsLine(repaired) {
  const total = repaired.length;
  const kinds = repaired.map(({ failures }) => kindOf(listOf(failures).map(String)));
  const tests = kinds.filter((kind) => kind === 'tests').length;
  const unknown = kinds.filter((kind) => kind === null).length;
  const small = total - tests - unknown;
  // The record knows what Redeye's own checks found, not what GitHub showed or what kind of code a repair changed.
  const found = (part) => `In ${part === total ? allOf(total, 'repair') : `${part} of ${total} repairs`}, Redeye's own checks had found`;
  const what = tests === 1 ? 'a failing test' : 'failing tests';
  return [
    small > 0 && `${found(small)} only formatting, lint or type errors.`,
    tests > 0 && `${small > 0 ? `In ${tests},` : found(tests)} ${what}.`,
    unknown > 0 && `For ${unknown === total ? allOf(total, 'repair') : unknown} the record names no broken test or lint finding.`,
  ].filter(Boolean).join(' ');
}

/** Whether the log shows that this kill cut off a check of the Inspector from before any repair. */
function hitEarlyCheck({ at }, events) {
  const past = events.filter((event) => Date.parse(event.at) <= at);
  // What an earlier kill had cut off was not running any more.
  const since = past.findLastIndex(({ event }) => event === 'shift-resume');
  const cut = inTheAir(past.slice(since + 1)).filter(({ open }) => open);
  return cut.length > 0 && cut.every(({ step }) => String(step).startsWith('inspector-') && step !== 'inspector-proof');
}

function killsLine({ kills, events }) {
  const done = listOf(kills?.done);
  if (done.length === 0) return '';
  const often = ['once', 'twice'][done.length - 1] ?? `${done.length} times`;
  const told = `We killed Redeye ${often} on purpose.`;
  const times = done.map(({ at }) => at);
  const apart = Math.max(...times) - Math.min(...times);
  if (done.length === 1 || apart >= CLOSE_MS) return told;
  const minutes = Math.max(1, Math.ceil(apart / MINUTE_MS));
  const where = done.every((kill) => hitEarlyCheck(kill, events)) ? ', during an early check' : '';
  return `${told} ${done.length === 2 ? 'Both' : `All ${done.length}`} came within ${minutes === 1 ? 'a minute' : `${minutes} minutes`}${where}.`;
}

function reviewLine(read, total) {
  if (total === 0) return '';
  if (read.length === 0) return `Nobody has read the ${total === 1 ? 'one draft' : `${total} drafts`} yet.`;
  const having = (word) => read.filter(({ verdict }) => verdict === word).length;
  const [right, unsure] = [having('right'), having('unsure')];
  const found = `: ${right} right, ${having('wrong')} wrong${unsure > 0 ? `, ${unsure} unsure` : ''}.`;
  if (read.length === total) return `A person read ${allOf(total, 'draft')} afterwards${found}`;
  // What was found is left out only while it is all good, so that a part does not sound like the whole.
  return `A person read ${read.length} of the ${total} drafts${right === read.length ? '.' : found}`;
}

/** The drafts that a person read, with what was found. The name of the person stays in the file. */
function readDrafts(drafts, review) {
  const found = new Map(listOf(review).map((entry) => [entry.number, entry]));
  return drafts.filter(({ fix }) => found.has(fix.number)).map(({ number, fix }) => {
    const { verdict, note } = found.get(fix.number);
    return { text: `Draft ${clip(fix.number, 12)}`, url: httpsUrl(fix.url), pr: clip(number, 12), verdict, note: sentence(clip(note, 900)) };
  });
}

/** What a reader should know first, as { lines, read }. Each line has the id of its `proof` on the page. */
export function trustOf(night) {
  const repaired = newestOf(night.results).filter(({ status }) => ['landed', 'cleared'].includes(status));
  const drafts = repaired.filter(({ status, fix }) => status === 'landed' && fix?.number);
  const read = readDrafts(drafts, night.review);
  // The briefing names the one draft and says what is wrong with it, so its line is not repeated here.
  const isBriefed = drafts.length === 1 && read.some(({ verdict }) => verdict !== 'right');
  const lines = [
    { text: refusedLine(night.results), proof: 'wrong' },
    { text: repaired.length > 0 ? kindsLine(repaired) : '', proof: 'repaired' },
    { text: killsLine(night), proof: 'wrong' },
    { text: reviewLine(read, drafts.length), proof: read.length > 0 ? 'review' : 'repaired', isBriefed },
  ];
  return { lines: lines.filter(({ text }) => text !== ''), read };
}

export const trustLines = (night) => trustOf(night).lines.map(({ text }) => text);

/** What the models used, as Tirion estimated it, or null. One amount that is missing makes the sum too small, so then there is none. */
export function dollarsOf(spend) {
  const amounts = listOf(spend).map((row) => row?.usdMicros);
  if (amounts.length === 0 || !amounts.every((amount) => Number.isFinite(amount) && amount >= 0)) return null;
  const dollars = amounts.reduce((sum, amount) => sum + amount, 0) / 1e6;
  return `$${dollars.toFixed(2)}`;
}

export function fuelLine(spend) {
  const used = dollarsOf(spend);
  return used ? `Fuel: about ${used} of model time, estimated at list prices.` : 'Fuel: not recorded.';
}

const readItem = ({ pr, verdict, note, ...draft }) => html`${link(draft)} for PR ${pr}: <strong>${verdict}</strong>. ${note}`;

/** The section right under the picture. A night with nothing to admit has none. */
export function trustSection({ lines, read }) {
  if (lines.length === 0) return false;
  const isGood = read.every(({ verdict }) => verdict === 'right');
  return section('trust', 'Before you trust this page', html`${list(lines.filter(({ isBriefed }) => !isBriefed).map(({ text, proof }) => html`<a href="#${proof}">${text}</a>`))}
${read.length > 0 && html`<details id="review"${!isGood && html` open`}><summary>What the person found in each draft</summary>
${list(read.map(readItem))}</details>`}`);
}
