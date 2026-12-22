import { clean, count, escapeMarkdown } from './text.mjs';
import { CONTRADICTED, VERDICTS } from './verdict.mjs';

/**
 * Everything that is printed, as plain data. `flights` are `{ id, links, checks }`.
 * Text from a log or a PR gets in only through here, so it is cleaned here once for all three printers.
 */
export function buildReport({ runId, repo, checks, flights, requests }) {
  const tidy = (list) => list.map((entry) => ({ ...entry, evidence: clean(entry.evidence) }));
  const cleaned = flights.map(({ id, links, checks: own }) => ({ id: clean(id), links, checks: tidy(own) }));
  const all = [...checks, ...cleaned.flatMap((flight) => flight.checks)];
  const counts = Object.fromEntries(VERDICTS.map((verdict) => [verdict, all.filter((entry) => entry.verdict === verdict).length]));
  return { runId: clean(runId), repo: clean(repo) || 'unknown repository', checks: tidy(checks), flights: cleaned, requests, counts };
}

export const isContradicted = ({ counts }) => counts[CONTRADICTED] > 0;

const countLine = ({ counts }) => VERDICTS.map((verdict) => `${counts[verdict]} ${verdict}`).join(', ');
const NO_LANDING = 'No flight says it landed, so there is nothing to ask GitHub and SonarQube.';
const asked = ({ requests: { github, sonar } }) => `Asked GitHub ${count(github, 'time')} and SonarQube ${count(sonar, 'time')}.`;

const WIDTH = Math.max(...VERDICTS.map(({ length }) => length)) + 2;
const textCheck = ({ title, verdict, evidence }) => `  ${verdict.padEnd(WIDTH)}${title}\n  ${' '.repeat(WIDTH)}${evidence}`;
const textSection = (title, checks) => [title, ...checks.map(textCheck)].join('\n');

export function toText(report) {
  const { runId, repo, checks, flights } = report;
  return [
    `Black box of night ${runId}, ${repo}`,
    textSection('The log and the summary', checks),
    ...flights.map(({ id, links, checks: own }) => textSection([`Flight ${id}, by the public record`, ...Object.values(links)].join('\n  '), own)),
    flights.length === 0 && NO_LANDING,
    `${asked(report)}\n${countLine(report)}`,
  ].filter(Boolean).join('\n\n');
}

export const toJson = (report) => JSON.stringify(report, null, 2);

const LINK_WORDS = { pr: 'PR', fix: 'fix PR', gate: 'gate' };
const markdownLinks = (links) => Object.entries(links).map(([key, url]) => `[${LINK_WORDS[key]}](${url})`);
const markdownRow = (cells) => `| ${cells.join(' | ')} |`;
const markdownCheck = (about) => ({ title, verdict, evidence }) =>
  markdownRow([about, escapeMarkdown(title), verdict === CONTRADICTED ? `**${verdict}**` : verdict, escapeMarkdown(evidence)]);

export function toMarkdown(report) {
  const { runId, repo, checks, flights } = report;
  const rows = flights.flatMap(({ id, links, checks: own }) =>
    own.map(markdownCheck([escapeMarkdown(id), ...markdownLinks(links)].join(', '))));
  const table = [markdownRow(['About', 'Check', 'Verdict', 'Evidence']), markdownRow(['---', '---', '---', '---'])];
  return [
    `Black box of night ${escapeMarkdown(runId)}, ${escapeMarkdown(repo)}`,
    [...table, ...checks.map(markdownCheck('The night')), ...rows].join('\n'),
    flights.length === 0 && NO_LANDING,
    asked(report),
    countLine(report),
  ].filter(Boolean).join('\n\n');
}
