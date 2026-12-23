import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { countVerdicts, judge } from '../eval/examples.mjs';
import { readJson } from '../src/files.mjs';
import { byCodeUnit } from '../src/order.mjs';
import { clip, count, html, isRecord } from './text.mjs';

// What was checked after the night, from the receipts of eval/examples.mjs. It never changes what the night itself recorded.

const DOCS = 'https://github.com/TushxrTxndon/redeye/blob/main/docs';
// The name becomes a part of an address, so only plain ones are taken.
const RECEIPT = /^examples-[a-z0-9-]+\.json$/i;
const SHA = /^[0-9a-f]{40}$/;

// What became of the examples, for one and for many. What went wrong comes first.
const PROBLEMS = [
  ['regressed', "that was right on the author's commit is wrong after the repair", "that were right on the author's commit are wrong after the repair"],
  ['stillWrong', "that was wrong on the author's commit is still wrong after the repair", "that were wrong on the author's commit are still wrong after the repair"],
];
const OTHERS = [
  ['fixed', "that was wrong on the author's commit is right after the repair", "that were wrong on the author's commit are right after the repair"],
  ['unchanged', 'that was right stayed right', 'that were right stayed right'],
  ['inconclusive', 'gave no steady answer', 'gave no steady answer'],
  ['open', "is open, because the author's wish is not clear", "are open, because the author's wish is not clear"],
];

/** Whether an example has a verdict that follows from the answers beside it. */
const isJudged = (example) => isRecord(example) && isRecord(example.answers)
  && (example.open === true || typeof example.expect === 'string') && judge(example) === example.verdict;

/** What is wrong with the form of a receipt, or ''. */
function problemOf(receipt) {
  if (!isRecord(receipt) || !Array.isArray(receipt.examples) || receipt.examples.length === 0) return 'it is not a receipt of examples';
  if (typeof receipt.repair !== 'string' || !SHA.test(receipt.repair)) return 'it does not name the full commit of the repair';
  if (typeof receipt.checkedAt !== 'string' || Number.isNaN(Date.parse(receipt.checkedAt))) return 'it does not say when the examples were checked';
  return receipt.examples.every(isJudged) ? '' : 'it has an example whose verdict does not follow from its answers';
}

function readReceipt(dir, name) {
  const receipt = readJson(join(dir, name), null);
  const problem = problemOf(receipt);
  if (problem) throw new Error(problem);
  const { repo, pull, draft, repair, checkedAt, examples } = receipt;
  return { name, repo, pull, draft, repair, at: Date.parse(checkedAt), counts: countVerdicts(examples) };
}

const leftOut = (name, why) => `${name} is left out: ${clip(why)}`;

function namesIn(dir, warn) {
  try {
    return existsSync(dir) ? readdirSync(dir).filter((name) => RECEIPT.test(name)).toSorted(byCodeUnit) : [];
  } catch (error) {
    warn(leftOut('The folder of the receipts', error.message));
    return [];
  }
}

/** Every receipt in the folder that can be used. One that cannot be read costs only itself. */
export function readReceipts(dir, warn) {
  if (!dir) return [];
  return namesIn(dir, warn).flatMap((name) => {
    try {
      return [readReceipt(dir, name)];
    } catch (error) {
      warn(leftOut(name, error.message));
      return [];
    }
  });
}

/** Says which receipts no flight of these nights shows. */
export function warnUnused(receipts, nights, warn) {
  const used = new Set(nights.flatMap(({ flights }) => flights.map(({ followup }) => followup?.name)));
  for (const { name } of receipts.filter((receipt) => !used.has(receipt.name))) {
    warn(leftOut(name, 'it is about no fix of these nights, or a newer one is about the same fix'));
  }
}

/** The lines about the verdicts that came up at all. The first one says what is counted. */
function linesOf(counts) {
  const found = [...PROBLEMS, ...OTHERS].filter(([kind]) => counts[kind] > 0);
  return found.map(([kind, one, many], index) => {
    const number = counts[kind];
    const isProblem = PROBLEMS.some(([problem]) => problem === kind);
    return { isProblem, text: `${index === 0 ? count(number, 'example') : number} ${number === 1 ? one : many}.` };
  });
}

/** The same for the briefing, or '' when every example is open. */
function briefOf({ fixed, stillWrong, unchanged, regressed, inconclusive }, problems) {
  if (problems.length > 0) return `Checked after the shift: ${problems.join(' ')}`;
  const [wrong, right] = [fixed + stillWrong, unchanged + regressed];
  const parts = [
    wrong > 0 && `${fixed} of ${wrong} wrong ${wrong === 1 ? 'example is' : 'examples are'} right now`,
    right > 0 && `${unchanged} of ${right} ${wrong === 0 ? 'right examples ' : ''}stayed right`,
    inconclusive > 0 && `${count(inconclusive, 'example')} gave no steady answer`,
  ].filter(Boolean);
  return parts.length > 0 ? `Checked after the shift: ${parts.join(', ')}.` : '';
}

/** What the newest receipt about exactly the fix of this result says, or null. `dayOf` writes a date as the page does. */
export function followupOf(receipts, repo, { number, fix }, dayOf) {
  const own = receipts.filter((receipt) => receipt.repo === repo && receipt.pull === number && receipt.draft === fix?.number && receipt.repair === fix?.sha);
  const [newest] = own.toSorted((a, b) => b.at - a.at);
  if (!newest) return null;
  const lines = linesOf(newest.counts);
  const problems = lines.filter(({ isProblem }) => isProblem).map(({ text }) => text);
  return {
    name: newest.name, title: `Checked after the shift, ${dayOf(newest.at)}`, problems, others: lines.filter(({ isProblem }) => !isProblem).map(({ text }) => text),
    brief: briefOf(newest.counts, problems), hasNewTest: Boolean(fix.newTest),
  };
}

const idOf = ({ anchor }) => `after-${anchor}`;

/** The way from another part of the page to the block, or false without one. */
export const followupLink = (flight) => Boolean(flight.followup) && html`<a href="#${idOf(flight)}">${flight.followup.title}</a>.`;

/** The block in the card of a flight, or false when nobody checked its fix later. */
export function followupBlock(flight) {
  const { followup, ticket } = flight;
  if (!followup) return false;
  const { name, title, problems, others, hasNewTest } = followup;
  // A draft holds the commits of the author too, so only the doubt of the night shows that a test is missing.
  const isUntested = ticket.isStillUntested && !hasNewTest;
  return html`
<div class="followup" id="${idOf(flight)}"><h4>${title}</h4>
${problems.map((text) => html`<p><strong data-word="fail">${text}</strong></p>\n`)}${others.length > 0 && html`<p>${others.join(' ')}</p>\n`}<p>This was not part of the night.${isUntested && html` It is still no test in the draft.`}</p>
<p><a href="${DOCS}/receipts/${name}">Every answer</a>, and <a href="${DOCS}/EXAMPLES.md">all examples in words</a>.</p></div>`;
}
