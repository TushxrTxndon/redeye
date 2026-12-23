import { clean, count, duration, few, stamp } from '../blackbox/text.mjs';
import { CONTRADICTED } from '../blackbox/verdict.mjs';
import { isRecord, listOf, sentence } from '../nightdesk/text.mjs';
import { gateWord } from '../nightdesk/words.mjs';
import { newestOf, plainly } from '../src/decisions.mjs';
import { killsText, plannedRestarts } from './kills.mjs';
import { linkOf, linkPull, nameFlight, NOT_CHECKED, paragraphs, safe, table } from './text.mjs';

const MAX_LINES = 10;
const MAX_NAME = 80;
const REPAIRED = ['landed', 'cleared'];
// The groups of nightdesk, in the words of the README.
const GROUPS = [
  [REPAIRED, (number) => `${number} repaired`],
  [['holding'], (number) => `${number} ${number === 1 ? 'was' : 'were'} never at fault`],
  [['turbulence'], (number) => `${number} flaky`],
  [['diverted'], (number) => `${number} ${number === 1 ? 'needs' : 'need'} a person`],
  [['rebooked'], (number) => `${number} changed by ${number === 1 ? 'its author' : 'their authors'} meanwhile`],
];
const KNOWN = GROUPS.flatMap(([statuses]) => statuses);
const REFUSERS = new Map([['Mechanic', 'a rule of ours'], ['Inspector', 'the tests'], ['Reviewer', 'the reviewer']]);
const COLUMNS = [
  'Pull request', 'What was broken', 'Lines changed', "Seconds of Tirion's work", 'Attempts', "SonarQube's gate", 'Draft fix',
];

const repairsOf = ({ repairs }) => listOf(repairs).filter(isRecord);
const isAmount = (value) => Number.isFinite(value) && value >= 0;

function unknownPart(results) {
  const strange = results.filter(({ status }) => !KNOWN.includes(status));
  if (strange.length === 0) return '';
  const names = [...new Set(strange.map(({ status }) => safe(status, 20) || 'none'))];
  return `${strange.length} with a status that is not known here (${few(names)})`;
}

/** The one sentence. Every pull request is in exactly one part, so the parts add up to the total. */
export function resultLine({ shift, results }) {
  const newest = newestOf(results);
  if (newest.length === 0 && shift.polls === 0) return 'Redeye could not see GitHub, so it does not know what was red.';
  const parts = GROUPS.map(([statuses, say]) => {
    const { length } = newest.filter(({ status }) => statuses.includes(status));
    // "0 repaired" is a result as well, the other zeros are not.
    return length > 0 || statuses === REPAIRED ? say(length) : '';
  });
  const told = newest.length > 0 ? ` ${[...parts, unknownPart(newest)].filter(Boolean).join(', ')}.` : '';
  return `**${count(newest.length, 'red pull request')}.${told}**`;
}

function restartsText({ shift, watch, events }) {
  if (!isAmount(shift.restarts)) return 'Restarts: not checked.';
  const all = count(shift.restarts, 'restart');
  if (!watch || shift.restarts === 0) return `${all}.`;
  return `${all}, ${plannedRestarts({ watch, events }) ?? 'not checked how many'} of them planned.`;
}

function nightText(night) {
  const { runId, shift, results } = night;
  const [from, until] = [shift.startedAt, shift.finishedAt].map((time) => Date.parse(time));
  const start = Number.isNaN(from) ? NOT_CHECKED : stamp(from);
  const lasted = until >= from
    ? `Night ${runId} lasted ${duration(until - from)}, from ${start} until ${stamp(until)}.`
    : `Night ${runId} started: ${start}. Its end is not in the record.`;
  const older = results.length - newestOf(results).length;
  const left = older > 0 && `${count(older, 'earlier flight')} of the same pull requests ${older === 1 ? 'is' : 'are'} not counted.`;
  return [lasted, restartsText(night), left].filter(Boolean).join(' ');
}

function brokenText({ failures, failedChecks }) {
  const [names, noun] = listOf(failures).length > 0
    ? [failures.map((test) => String(test).split(' > ').at(-1)), 'test'] : [listOf(failedChecks), 'check'];
  if (names.length === 0) return NOT_CHECKED;
  return `${count(names.length, noun)}: ${few(names.map((name) => safe(name, MAX_NAME)), 2)}`;
}

function sumOf(repairs, key) {
  const values = repairs.map((repair) => repair[key]);
  return values.length > 0 && values.every(isAmount) ? values.reduce((sum, value) => sum + value, 0) : NOT_CHECKED;
}

/** A gate that passed counts only for the commit that was published. */
function gateText(repair, fix) {
  const { state, sha } = repair?.gate ?? {};
  const isOther = state === 'passed' && !(sha && sha === fix?.sha);
  return state && !isOther ? safe(gateWord(state)) : NOT_CHECKED;
}

function fixText({ status, fix }) {
  if (Number.isSafeInteger(fix?.number)) return linkPull(`draft ${fix.number}`, fix);
  return status === 'cleared' ? 'not published' : NOT_CHECKED;
}

function repairedRow(result) {
  const repairs = repairsOf(result);
  // What only SonarQube or GitHub's checks refused stayed in the draft, and the next attempt went on top of it.
  const kept = repairs.filter(({ refusedBy }, index) => index === repairs.length - 1 || refusedBy === 'Dispatcher');
  return [
    `${linkOf(result)} ${safe(result.title) || 'title not recorded'}`, brokenText(result), sumOf(kept, 'lines'), sumOf(repairs, 'seconds'),
    repairs.length || NOT_CHECKED, gateText(repairs.at(-1), result.fix), fixText(result),
  ];
}

function repairedText({ results }) {
  const repaired = newestOf(results).filter(({ status }) => REPAIRED.includes(status));
  return repaired.length > 0 ? table(COLUMNS, repaired.map(repairedRow)) : 'No pull request was repaired.';
}

function refuserOf({ refusedBy, gate }) {
  // The Dispatcher waits for two judges, and only the gate leaves its verdict in the attempt.
  if (refusedBy === 'Dispatcher') return gate?.state === 'failed' ? 'SonarQube' : "GitHub's checks";
  return REFUSERS.get(refusedBy) ?? (safe(refusedBy, 40) || 'somebody the record does not name');
}

const isCutOff = ({ state }) => Boolean(state) && state !== 'completed';
const isRefused = (repair) => Boolean(repair.refusedBy) || listOf(repair.reasons).length > 0 || isCutOff(repair);

function refusedLine(result, repair, index) {
  const who = isCutOff(repair) ? 'not finished by Tirion' : `refused by ${refuserOf(repair)}`;
  const why = safe(listOf(repair.reasons).join(' ')) || 'No reason was recorded.';
  const attempt = isAmount(repair.attempt) ? repair.attempt : index + 1;
  return `- ${linkOf(result)}, attempt ${attempt}, ${who}: ${sentence(why)}`;
}

const personLine = (result) => `- ${linkOf(result)}: ${sentence(safe(plainly(clean(result.why))) || 'No reason was recorded.')}`;

function atMostTen(title, lines) {
  const left = lines.length - MAX_LINES;
  const more = left > 0 && `- and ${left} more in the report`;
  return `${title}\n\n${[...lines.slice(0, MAX_LINES), more].filter(Boolean).join('\n')}`;
}

function wrongText({ results }) {
  const tried = results.flatMap((result) => repairsOf(result).map((repair, index) => ({ result, repair, index })));
  const refused = tried.filter(({ repair }) => isRefused(repair)).map(({ result, repair, index }) => refusedLine(result, repair, index));
  const people = newestOf(results).filter(({ status }) => status === 'diverted').map(personLine);
  const none = tried.length === 0 ? 'No repair was tried.' : 'No repair was refused.';
  return paragraphs([
    '**What went wrong**',
    refused.length > 0 ? atMostTen('Repairs that did not count:', refused) : none,
    people.length > 0 ? atMostTen('Pull requests that need a person:', people) : 'No pull request needs a person.',
  ]);
}

/** Every contradicted check of a report of blackbox, with what it is about. */
function contradictedLines({ checks, stops, flights }, results) {
  const about = (name, list) => listOf(list).filter((entry) => isRecord(entry) && entry.verdict === CONTRADICTED)
    .map(({ title, evidence }) => `- Contradicted, ${name}: ${sentence(safe(title))} ${sentence(safe(evidence))}`);
  const groups = [...listOf(stops), ...listOf(flights)].filter(isRecord);
  return [...about('the night', checks), ...groups.flatMap((group) => about(nameFlight(group.id, results), group.checks))];
}

function checkText({ runId, check, results }) {
  if (!check) {
    return `Not checked against the public records of GitHub and SonarQube. This command does it: \`node blackbox/index.mjs ${runId} --json > runs/${runId}-blackbox.json\``;
  }
  const { counts, requests } = check;
  const asked = [requests?.github > 0 && 'GitHub', requests?.sonar > 0 && 'SonarQube'].filter(Boolean);
  const whom = asked.length > 0 ? `the public records of ${asked.join(' and ')}` : 'the log alone, nobody else was asked';
  const line = `Checked against ${whom}: ${counts.confirmed} confirmed, ${counts.contradicted} contradicted, ${counts[NOT_CHECKED]} not checked.`;
  return paragraphs([line, contradictedLines(check, results).join('\n')]);
}

function linksText({ runId, files }) {
  const link = (text, ending) => (files.includes(`${runId}${ending}`) ? `[${text}](runs/${runId}${ending})` : `${text}: missing`);
  return `To check it: ${link('the summary', '-summary.json')}, ${link('the log', '.jsonl')}, ${link('the report', '-report.md')}.`;
}

/** The result of one night as Markdown, with `\n` between the lines and none at the end. */
export function toMarkdown(night) {
  return paragraphs([
    night.sample && 'These flights are invented, to show how this looks. No real pull request was repaired.',
    resultLine(night), nightText(night), repairedText(night), wrongText(night), killsText(night), checkText(night), linksText(night),
  ]);
}
