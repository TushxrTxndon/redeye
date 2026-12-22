import { clean, count, escapeMarkdown } from './text.mjs';
import { CONTRADICTED, VERDICTS } from './verdict.mjs';

/**
 * Everything that is printed, as plain data. `stops` and `flights` are `{ id, links, checks }`.
 * Text from a log or a PR gets in only through here, so it is cleaned here once for all three printers.
 */
export function buildReport({ runId, repo, checkedAt, checks, stops, flights, requests }) {
  const tidy = (list) => list.map((entry) => ({ ...entry, evidence: clean(entry.evidence) }));
  const tidyAll = (list) => list.map(({ id, links, checks: own }) => ({ id: clean(id), links, checks: tidy(own) }));
  const all = [...checks, ...[...stops, ...flights].flatMap((entry) => entry.checks)];
  const counts = Object.fromEntries(VERDICTS.map((verdict) => [verdict, all.filter((entry) => entry.verdict === verdict).length]));
  return {
    runId: clean(runId), repo: clean(repo) || 'unknown repository', checkedAt, checks: tidy(checks), stops: tidyAll(stops), flights: tidyAll(flights), requests, counts,
  };
}

export const isContradicted = ({ counts }) => counts[CONTRADICTED] > 0;

const countLine = ({ counts }) => VERDICTS.map((verdict) => `${counts[verdict]} ${verdict}`).join(', ');
const NOTHING_TO_ASK = 'No flight says it landed or was held, so there is nothing to ask GitHub and SonarQube.';
const hasNothingToAsk = ({ stops, flights }) => stops.length + flights.length === 0;
const asked = ({ requests: { github, sonar } }) => `Asked GitHub ${count(github, 'time')} and SonarQube ${count(sonar, 'time')}.`;

const WIDTH = Math.max(...VERDICTS.map(({ length }) => length)) + 2;
const textCheck = ({ title, verdict, evidence }) => `  ${verdict.padEnd(WIDTH)}${title}\n  ${' '.repeat(WIDTH)}${evidence}`;
const textSection = (title, checks) => [title, ...checks.map(textCheck)].join('\n');

export function toText(report) {
  const { runId, repo, checks, stops, flights } = report;
  const section = (name, { links, checks: own }) => textSection([`${name}, by the public record`, ...Object.values(links)].join('\n  '), own);
  return [
    `Black box of night ${runId}, ${repo}`,
    textSection('The log and the summary', checks),
    ...stops.map((stop) => section(stop.id, stop)),
    ...flights.map((flight) => section(`Flight ${flight.id}`, flight)),
    hasNothingToAsk(report) && NOTHING_TO_ASK,
    `${asked(report)}\n${countLine(report)}`,
  ].filter(Boolean).join('\n\n');
}

export const toJson = (report) => JSON.stringify(report, null, 2);

const LINK_WORDS = { pr: 'PR', fix: 'fix PR', gate: 'gate', base: 'base commit' };
const markdownLinks = (links) => Object.entries(links).map(([key, url]) => `[${LINK_WORDS[key]}](${url})`);
const markdownRow = (cells) => `| ${cells.join(' | ')} |`;
const markdownCheck = (about) => ({ title, verdict, evidence }) =>
  markdownRow([about, escapeMarkdown(title), verdict === CONTRADICTED ? `**${verdict}**` : verdict, escapeMarkdown(evidence)]);

export function toMarkdown(report) {
  const { runId, repo, checks, stops, flights } = report;
  const rows = [...stops, ...flights].flatMap(({ id, links, checks: own }) =>
    own.map(markdownCheck([escapeMarkdown(id), ...markdownLinks(links)].join(', '))));
  const table = [markdownRow(['About', 'Check', 'Verdict', 'Evidence']), markdownRow(['---', '---', '---', '---'])];
  return [
    `Black box of night ${escapeMarkdown(runId)}, ${escapeMarkdown(repo)}`,
    [...table, ...checks.map(markdownCheck('The night')), ...rows].join('\n'),
    hasNothingToAsk(report) && NOTHING_TO_ASK,
    asked(report),
    countLine(report),
  ].filter(Boolean).join('\n\n');
}
