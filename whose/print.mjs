import { clean, count } from '../blackbox/text.mjs';

const WIDTH = 80;
const NAME_WIDTH = 50;
const BRANCH_WIDTH = 20;
const LIST_LINES = 2;
const MARK = ' *';
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}\p{Regional_Indicator}\u3000-\u303f\uff01-\uff60]/u;

const widthOf = (text) => [...text].reduce((sum, letter) => sum + (WIDE.test(letter) ? 2 : 1), 0);

/** A stranger's text as one harmless line that takes at most `max` columns. */
export function fit(text, max) {
  const line = clean(clean(text).toWellFormed().replaceAll(INVISIBLE, ''));
  if (widthOf(line) <= max) return line;
  let short = '';
  let width = 0;
  for (const letter of line) {
    width += widthOf(letter);
    if (width >= max) break;
    short += letter;
  }
  return `${short.trimEnd()}…`;
}

const pad = (text, width) => text + ' '.repeat(Math.max(0, width - widthOf(text)));

/** Lines of whole words. A word may hold spaces, such as the name of a check. */
function pack(words, width) {
  const lines = [''];
  for (const word of words.map((one) => fit(one, width))) {
    const longer = lines.at(-1) === '' ? word : `${lines.at(-1)} ${word}`;
    if (widthOf(longer) <= width) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}

const wrap = (text) => pack(text.split(' '), WIDTH);

/** A sentence as words: what it says, then as many of the names as fit into two lines. */
function toWords({ text = '', names = [] }, end, width) {
  const start = text.split(' ').filter(Boolean);
  if (names.length === 0) return [...start.slice(0, -1), start.at(-1) + end];
  const wordsWith = (shown) => {
    const left = names.length - shown;
    const listed = names.slice(0, shown).map((name, at) => fit(name, NAME_WIDTH) + (at < shown - 1 ? ',' : ''));
    if (left > 0) listed.push(`and ${left} more`);
    return [...start, ...listed.slice(0, -1), listed.at(-1) + end];
  };
  let shown = Math.min(names.length, width);
  while (shown > 1 && pack(wordsWith(shown), width).length > LIST_LINES) shown -= 1;
  return wordsWith(shown);
}

/** The sentences as lines. One that does not fit on the rest of a line starts a new one. */
function layOut(sentences, width) {
  const lines = [];
  for (const [at, sentence] of sentences.entries()) {
    const words = toWords(sentence, at < sentences.length - 1 ? '.' : '', width);
    const longer = `${lines.at(-1)} ${words.join(' ')}`;
    if (lines.length > 0 && widthOf(longer) <= width) lines[lines.length - 1] = longer;
    else lines.push(...pack(words, width));
  }
  return lines;
}

/** Why nobody can be blamed, or null when nothing is in doubt. */
function doubtAbout({ verdict, why, isSame, isUntested, missing, unclear, silent }, branch) {
  if (why) return { text: 'its base could not be read' };
  if (isSame) return { text: `${branch} already holds it` };
  if (isUntested) return { text: 'its base was never tested' };
  if (missing.length > 0) return { text: `${branch} has no result for`, names: missing };
  if (unclear.length > 0) return { text: `${branch} does not settle`, names: unclear };
  return verdict === 'unknown' ? { text: `${count(silent.length, 'check')} gave no result` } : null;
}

/** What the heading of its group does not say yet. */
function reasonsFor(one, isBranchNamed) {
  const branch = fit(one.branch, BRANCH_WIDTH);
  if (one.verdict === 'inherited') return [{ text: isBranchNamed ? '' : `Red on ${branch} too:`, names: one.shared }];
  const isOwn = one.verdict === 'own';
  const doubt = doubtAbout(one, branch);
  return [
    isOwn && { names: one.own },
    doubt && { ...doubt, text: isOwn ? `Cannot tell: ${doubt.text}` : doubt.text },
    one.shared?.length > 0 && { text: `Also red on ${branch}:`, names: one.shared },
  ].filter(Boolean);
}

const labelOf = ({ number }) => `PR ${number}`;

const branchesOf = (some) => [...new Set(some.map(({ branch }) => branch))];

function inheritedHeading(some) {
  const [branch, ...others] = branchesOf(some);
  return others.length === 0
    ? `${fit(branch, BRANCH_WIDTH)} fails in the same way: repair it there, once.`
    : 'Their base branches fail in the same way: repair it there, once.';
}

const GROUPS = [
  { verdict: 'inherited', headingOf: (some) => `Not their fault, ${some.length}. ${inheritedHeading(some)}` },
  { verdict: 'own', headingOf: (some) => `Broken by the pull request itself, ${some.length}.` },
  { verdict: 'unknown', headingOf: (some) => `Cannot tell, ${some.length}.` },
];

function entry(one, labelWidth, isBranchNamed) {
  const start = `  ${pad(labelOf(one), labelWidth)}  `;
  const width = WIDTH - start.length;
  const lines = layOut(reasonsFor(one, isBranchNamed), one.isStandIn ? width - MARK.length : width);
  if (one.isStandIn) lines[lines.length - 1] += MARK;
  return [start + fit(one.title, width), ...lines.map((line) => ' '.repeat(start.length) + line)];
}

/** One block for each answer that somebody got, each with an empty line after it. */
function groups(red) {
  const labelWidth = Math.max(...red.map((one) => labelOf(one).length));
  return GROUPS.flatMap(({ verdict, headingOf }) => {
    const some = red.filter((one) => one.verdict === verdict);
    if (some.length === 0) return [];
    const isBranchNamed = branchesOf(some).length === 1;
    return [...wrap(headingOf(some)), ...some.flatMap((one) => entry(one, labelWidth, isBranchNamed)), ''];
  });
}

const listed = (heading, some) => (some.length > 0 ? wrap(`${heading}: ${some.map((one) => labelOf(one)).join(', ')}.`) : []);

/** The red ones and what has to be known about them. */
function details(red) {
  if (red.length === 0) return [];
  const standIns = red.filter(({ isStandIn }) => isStandIn);
  return [
    '', ...groups(red),
    ...(standIns.length > 0 ? wrap('* The commit it is based on was never tested. The newest tested one of its base branch was taken instead.') : []),
    ...listed('Drafts', red.filter(({ isDraft }) => isDraft)),
    ...listed('From forks', red.filter(({ isFork }) => isFork)),
    ...wrap("This is what GitHub's results say. Redeye runs the tests itself before it blames anybody."),
  ];
}

function bareNote(seen) {
  const bare = seen.filter(({ state }) => state === 'bare').length;
  if (bare === 0) return [];
  if (bare === seen.length) return ['GitHub shows no checks on any of them, so there is nothing to compare.'];
  return [`${bare} of them ${bare === 1 ? 'has' : 'have'} no checks.`];
}

const troubleNote = (why) => (why ? wrap(`Not everything could be read. ${why}`) : []);

function headline({ seen, total, isAll }, red) {
  const all = seen.length === total && isAll;
  const of = all ? '' : ` of ${total}${isAll ? '' : ' or more'}`;
  const pulls = `${seen.length}${of} open pull request${seen.length === 1 && all ? '' : 's'}`;
  const areRed = red.length === 1 ? '1 is' : `${red.length || 'none'} are`;
  return wrap(`${pulls} looked at, ${areRed} red.`);
}

/** The answer about many pull requests. */
export function manyToText({ seen, total, isAll, why }) {
  const red = seen.filter(({ state }) => state === 'red');
  return [...headline({ seen, total, isAll }, red), ...bareNote(seen), ...troubleNote(why), ...details(red)].join('\n');
}

function plainAnswer({ state, silent, ...one }) {
  if (state === 'bare') return `${labelOf(one)} has no checks on GitHub, so there is nothing to compare.`;
  const still = silent.length > 0 ? `, but ${count(silent.length, 'check')} gave no result or not yet` : '';
  return `${labelOf(one)} is not red${still}.`;
}

/** The answer about one pull request. */
export function oneToText(one) {
  const closed = one.isClosed ? [`${labelOf(one)} is closed already.`] : [];
  const answer = one.state === 'red' ? details([one]) : [plainAnswer(one)];
  return [...closed, ...troubleNote(one.why), ...answer].join('\n').replace(/^\n/, '');
}
