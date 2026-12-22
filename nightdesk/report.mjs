import { tellMoments } from './moments.mjs';
import { boardAt, clock, lengthOf, span } from './replay.mjs';
import { clip, count, flatten, httpsUrl, isRecord, listOf, sentence } from './text.mjs';
import { wordFor } from './words.mjs';

const GATES = new Map([
  ['passed', 'passed'], ['failed', 'failed'], ['timeout', 'timed out'], ['none', 'gave no result'], ['pending', 'still pending'],
]);
const CUT_OFF = new Map([
  ['unavailable', 'Tirion could not reach its model'], ['failed', 'Tirion stopped before it was done'],
]);
const FAULTS = new Map([
  ['pr-fault', {
    whose: 'The pull request broke it.',
    how: 'The tests failed twice on the pull request, and at least one of them does not fail on the commit it started from.',
  }],
  ['inherited', { whose: 'Not this pull request: the main branch is broken too.', how: 'The same tests or checks are red without it.' }],
  ['flaky', { whose: 'Nobody we can name: the tests are flaky.', how: 'No test failed in both runs of the same commit.' }],
  ['cannot-run', { whose: 'Not known.', how: 'The tests could not be run well enough to tell.' }],
  ['green', { whose: 'Not known.', how: 'The tests pass here, so the red check could not be reproduced.' }],
  ['gate', { whose: 'The pull request, by the SonarQube gate.', how: 'The tests pass here and only the SonarQube check is red.' }],
]);

function faultOf(verdict) {
  if (FAULTS.has(verdict)) return FAULTS.get(verdict);
  if (verdict) return { whose: sentence(clip(verdict, 100)), how: 'This verdict is newer than this page, so it is shown by its name.' };
  return { whose: 'Not decided.', how: 'The flight ended before there was a verdict.' };
}

function conditionText({ metric, actual, threshold, comparator }) {
  const name = clip(metric, 80).replaceAll('_', ' ') || 'a condition';
  const grade = (value) => (name.endsWith(' rating') && 'ABCDE'[Number(value) - 1]) || clip(value, 40) || 'unknown';
  return `${name} is ${grade(actual)}, the ${comparator === 'LT' ? 'minimum' : 'limit'} is ${grade(threshold)}`;
}

function gateOf(gate) {
  if (!isRecord(gate)) return { passed: false, ran: false, text: 'It was not asked: no fix PR got that far.' };
  const word = GATES.get(gate.state) ?? (clip(gate.state, 60) || 'unknown');
  const conditions = listOf(gate.conditions).filter(isRecord).map(conditionText);
  return { passed: gate.state === 'passed', ran: true, text: sentence([`The gate ${word}`, ...conditions].join('; ')) };
}

function repairOf(repair, index, repairs, kept) {
  const reasons = [CUT_OFF.get(repair.state), ...listOf(repair.reasons).map((reason) => clip(reason).replace(/\.$/, ''))].filter(Boolean);
  const size = Number.isInteger(repair.files) && `${count(repair.files, 'file')}, ${count(Number(repair.lines) || 0, 'line')} changed`;
  const time = Number.isFinite(repair.seconds) && span(repair.seconds * 1000);
  const isKept = kept && index === repairs.length - 1 && reasons.length === 0;
  return {
    name: `Repair ${clip(repair.attempt, 10) || index + 1}`,
    size: [size, time].filter(Boolean).join(', '),
    reasons,
    verdict: isKept ? 'Accepted.' : 'No refusal was recorded.',
  };
}

const linkTo = (text, url) => ({ text, url: httpsUrl(url) });

function sonarLink(project, fix) {
  if (!project || !fix?.number) return null;
  const query = new URLSearchParams({ id: String(project), pullRequest: String(fix.number) });
  return linkTo('SonarQube page of the fix PR', `https://sonarcloud.io/dashboard?${query}`);
}

function toFlight(result, project) {
  const { id, number, status, verdict, title, author, why, url } = result;
  const fix = isRecord(result.fix) ? result.fix : null;
  const repairs = listOf(result.repairs).filter(isRecord);
  const name = number ? `PR ${clip(number, 12)}` : clip(id, 60) || 'Unnamed flight';
  return {
    id: clip(id, 100),
    result: status,
    ...wordFor(status),
    pr: linkTo(name, url),
    fix: fix && linkTo(`Fix PR ${clip(fix.number, 12)}`, fix.url),
    sonar: sonarLink(project, fix),
    title: clip(title, 160) || 'Title not recorded',
    author: clip(author, 60) || 'unknown',
    why: sentence(clip(why, 600)),
    fault: faultOf(verdict),
    failures: listOf(result.failures).map((test) => clip(test)),
    failedChecks: listOf(result.failedChecks).map((check) => clip(check)),
    base: flatten(result.base).slice(0, 8),
    repairs: repairs.map((repair, index) => repairOf(repair, index, repairs, ['landed', 'cleared'].includes(status))),
    gate: gateOf(result.gate),
  };
}

/** The hand-overs of a flight in the order of the log. A later attempt means that a refusal sent the work back. */
function relayOf(moments, id) {
  const relay = moments.filter((moment) => moment.relay && moment.flight === id).map((moment) => moment.relay);
  return relay.map((leg, index) => ({ ...leg, isBack: index > 0 && leg.attempt > relay[index - 1].attempt }));
}

/** The flights of the summary, then those that only the log knows because they never got a result. */
function flightsOf(night, moments) {
  const { rows } = boardAt(moments, lengthOf(moments));
  const flown = night.results.map((result) => toFlight(result, night.shift.sonarProject));
  const known = new Set(flown.map(({ id }) => id));
  const open = rows.filter(({ flight }) => !known.has(flight)).map(({ flight, status, tone }) => ({
    ...toFlight({ id: flight, why: 'The record has no result for this flight.' }), status, tone, open: true,
  }));
  const order = new Map(rows.map(({ flight }, index) => [flight, index]));
  const place = ({ id }) => order.get(id) ?? rows.length;
  return [...flown, ...open]
    .map((flight) => ({ ...flight, row: rows[order.get(flight.id)] ?? null, relay: relayOf(moments, flight.id) }))
    .toSorted((a, b) => place(a) - place(b));
}

const tallyOf = (flights) => [...Map.groupBy(flights, ({ status }) => status)].map(([word, group]) => `${group.length} ${word.toLowerCase()}`);

function countHeadline(flights, numbers) {
  if (flights.length === 0) return 'No red PRs were picked up.';
  const needs = numbers.needs === 1 ? '1 needs you' : `${numbers.needs || 'None'} need you`;
  return `${numbers.landed} of ${count(flights.length, 'flight')} landed. ${needs}.`;
}

function flightTroubles({ pr, repairs, gate }) {
  const refused = repairs.filter(({ reasons }) => reasons.length > 0)
    .map(({ name, reasons }) => ({ mark: pr.text, text: `${name} did not count: ${sentence(reasons.join('; '))}` }));
  return gate.ran && !gate.passed ? [...refused, { mark: pr.text, text: `SonarQube: ${gate.text}` }] : refused;
}

/** The same trouble of the same flight is told once, with how often it came. */
function logTroubles(moments, nameOf) {
  const kind = ({ trouble, flight, at }) => JSON.stringify([trouble, flight, trouble === 'restart' && at]);
  const groups = Map.groupBy(moments.filter(({ trouble }) => trouble), kind);
  return [...groups.values()].map((group) => {
    const [first] = group;
    const times = group.length > 1 ? `${group.length} times from ${clock(first.at)} to ${clock(group.at(-1).at)}` : clock(first.at);
    return { mark: first.flight ? nameOf(first.flight) : 'Redeye', text: `${times} UTC. ${first.note}` };
  });
}

function troublesOf({ shift, logProblem }, moments, flights, nameOf) {
  const seen = moments.filter(({ trouble }) => trouble === 'restart').length;
  const unseen = (Number(shift.restarts) || 0) - seen;
  return [
    logProblem && { mark: 'Redeye', text: logProblem },
    ...flights.flatMap(flightTroubles),
    ...logTroubles(moments, nameOf),
    unseen > 0 && { mark: 'Redeye', text: `The summary counts ${count(unseen, 'restart')} that the log does not show.` },
    shift.polls === 0 && { mark: 'Redeye', text: 'GitHub was never polled, so red PRs may have been missed.' },
  ].filter(Boolean);
}

function dutyOf({ startedAt, finishedAt, polls, restarts }) {
  const [start, end] = [startedAt, finishedAt].map((time) => Date.parse(time));
  const from = Number.isNaN(start) ? 'Start not recorded' : `On duty from ${clock(start)} UTC`;
  const until = Number.isNaN(end) ? 'the record has no end of the shift' : `until ${clock(end)} UTC`;
  const counted = (value, noun) => Number.isInteger(value) && count(value, noun);
  return sentence([from, until, counted(polls, 'poll'), counted(restarts, 'restart')].filter(Boolean).join(', '));
}

function dayOf(shift, moments) {
  const start = Date.parse(shift.startedAt) || moments[0]?.at;
  return start > 0 ? new Date(start).toISOString().slice(0, 10) : 'date unknown';
}

function quietOf(moments) {
  const quiet = moments.filter((moment) => moment.quiet);
  return { stretches: quiet.length, time: span(quiet.reduce((sum, { gap }) => sum + gap, 0)) };
}

/** Everything the page of a night says, as clean plain text and checked links. */
export function describeNight(night) {
  const { shift, runId, sample, hasLog, recording, transcript } = night;
  const moments = tellMoments(night.events);
  const flights = flightsOf(night, moments);
  const names = new Map(flights.map(({ id, pr }) => [id, pr.text]));
  const ended = (result) => flights.filter((flight) => flight.result === result);
  const numbers = { landed: ended('landed').length, needs: ended('diverted').length, holding: ended('holding').length };
  const rest = flights.filter(({ result }) => !['landed', 'diverted', 'holding'].includes(result));
  const announced = sentence(clip(shift.headline));
  const counted = countHeadline(flights, numbers);
  return {
    runId, sample, hasLog, recording, moments, flights, names, numbers,
    headline: announced || counted,
    counted: announced ? counted : '', // stands beside words that a model wrote
    rest: tallyOf(rest).join(', '),
    repo: clip(shift.repo, 120) || 'repository not recorded',
    day: dayOf(shift, moments),
    duty: dutyOf(shift),
    needsYou: ended('diverted'),
    troubles: troublesOf(night, moments, flights, (id) => names.get(id) ?? id),
    quiet: quietOf(moments),
    transcript: transcript.split(/\r?\n/).map((line) => clip(line, 5000)).filter(Boolean),
  };
}
