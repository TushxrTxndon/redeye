import { decide, explainRefusal, handoverOf, isTrueOf, needsYou, plainly, refusalOf } from '../src/decisions.mjs';
import { tellMoments } from './moments.mjs';
import { boardAt, clock, lengthOf, span } from './replay.mjs';
import { fourRuns } from './runs.mjs';
import { clip, count, flatten, httpsUrl, isRecord, listOf, sentence } from './text.mjs';
import { wordFor } from './words.mjs';

const PATCH_KEPT = 6000; // src/repairs.mjs keeps no more of a patch than that
const PLACE = { timeZone: 'Asia/Kolkata' };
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
  ['inherited', { whose: 'Not this pull request: the main branch was broken too.', how: 'The same tests or checks were red without it.' }],
  ['flaky', { whose: 'Not known: the two runs differed.', how: 'No test failed in both runs of the same commit.' }],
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

function patchNote(patch, reasons) {
  if (patch.length >= PATCH_KEPT) return `Only the first ${PATCH_KEPT} characters were kept.`;
  if (patch) return '';
  if (reasons.some((reason) => reason.includes('looks like a credential'))) return 'The patch was not kept: it held what looks like a credential.';
  return reasons.includes('empty diff') ? 'There is no patch: nothing was changed.' : 'The record has no patch.';
}

/** A refused repair for the eye: what was tried, line by line, and what stopped it. The patch is a stranger's text. */
function refusedPatch(repair) {
  const patch = typeof repair.patch === 'string' ? repair.patch.trimEnd() : '';
  const reasons = listOf(repair.reasons).map((reason) => clip(reason));
  const { tried, rule } = explainRefusal(repair);
  return {
    lines: patch ? patch.split('\n') : [], note: patchNote(patch, reasons), reasons, tried: sentence(`Tried ${tried}`),
    rule: sentence(rule), by: clip(repair.refusedBy, 40),
  };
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
    refused: listOf(repair.reasons).length > 0 ? refusedPatch(repair) : null,
  };
}

const linkTo = (text, url) => ({ text, url: httpsUrl(url) });

function sonarLink(project, fix) {
  if (!project || !fix?.number) return null;
  const query = new URLSearchParams({ id: String(project), pullRequest: String(fix.number) });
  return linkTo('SonarQube page of the fix PR', `https://sonarcloud.io/dashboard?${query}`);
}

/** One line about the pull request itself, under the line about its night. */
function storyOf({ title, author, failures }) {
  const names = listOf(failures).map((test) => clip(String(test).split(' > ').at(-1), 80));
  const more = names.length > 1 ? ` and ${names.length - 1} more` : '';
  return [`${sentence(clip(title, 160) || 'Title not recorded')} By ${clip(author, 60) || 'unknown'}.`, names.length > 0 && `Broken: ${names[0]}${more}.`]
    .filter(Boolean).join(' ');
}

function toFlight(result, project) {
  const { id, number, status, verdict, title, author, why, url } = result;
  const fix = isRecord(result.fix) ? result.fix : null;
  const repairs = listOf(result.repairs).filter(isRecord);
  const name = number ? `PR ${clip(number, 12)}` : clip(id, 60) || 'Unnamed flight';
  return {
    id: clip(id, 100),
    anchor: `flight-${clip(id, 100).replaceAll(/[^\w-]/g, '-')}`,
    number,
    story: storyOf(result),
    runs: fourRuns(result),
    isRefused: refusalOf(result) !== null,
    ...wordFor(status),
    pr: linkTo(name, url),
    fix: fix && linkTo(`Fix PR ${clip(fix.number, 12)}`, fix.url),
    sonar: sonarLink(project, fix),
    title: clip(title, 160) || 'Title not recorded',
    author: clip(author, 60) || 'unknown',
    why: sentence(plainly(clip(why, 600))),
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

/** The flights that only the log knows because they never got a result, in the form of results. */
function openResults({ results }, rows) {
  const known = new Set(results.map(({ id }) => clip(id, 100)));
  return rows.filter(({ flight }) => !known.has(flight)).map(({ flight, status, tone }) => {
    const [, number] = /^pr(\d{1,9})-/.exec(flight) ?? [];
    return { result: { id: flight, number: number && Number(number), why: 'The record has no result for this flight.' }, shown: { status, tone } };
  });
}

/** Every flight in the order of booking, so the newest one of a pull request comes last. */
function flightsOf({ results, shift }, rows, unfinished, moments) {
  const flown = results.map((result) => toFlight(result, shift.sonarProject));
  const open = unfinished.map(({ result, shown }) => ({ ...toFlight(result), ...shown }));
  const rowOf = new Map(rows.map((row) => [row.flight, row]));
  return [...flown, ...open].map((flight) => ({ ...flight, row: rowOf.get(flight.id) ?? null, relay: relayOf(moments, flight.id) }));
}

/** As on the board of the replay; what is not in the log comes last. */
function inBoardOrder(flights, rows) {
  const place = ({ row }) => (row ? rows.indexOf(row) : rows.length);
  return flights.toSorted((a, b) => place(a) - place(b));
}

function flightTroubles({ pr, anchor, repairs, gate }) {
  const refused = repairs.filter(({ reasons }) => reasons.length > 0)
    .map(({ name, reasons }) => ({ mark: pr.text, anchor, text: `${name} did not count: ${sentence(reasons.join('; '))}` }));
  return gate.ran && !gate.passed ? [...refused, { mark: pr.text, anchor, text: `SonarQube: ${gate.text}` }] : refused;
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

/** When the night was, for people in India, who fly it. `utc` is the same time as in the log. */
function timeOf(shift, moments) {
  const start = Date.parse(shift.startedAt) || moments[0]?.at;
  const isKnown = start > 0;
  if (!isKnown) return { day: 'date unknown', hours: 'time in IST unknown', utc: 'not recorded', iso: '' };
  const end = Date.parse(shift.finishedAt);
  const local = (time) => new Date(time).toLocaleTimeString('en-GB', { ...PLACE, hour: '2-digit', minute: '2-digit' });
  const both = (show, zone) => (Number.isNaN(end) ? `${show(start)} ${zone}, end not recorded` : `${show(start)} to ${show(end)} ${zone}`);
  return {
    day: new Date(start).toLocaleDateString('en-GB', { ...PLACE, day: 'numeric', month: 'long', year: 'numeric' }),
    hours: both(local, 'IST'),
    utc: both((time) => new Date(time).toISOString().slice(0, 16).replace('T', ' '), 'UTC'),
    iso: new Date(start).toISOString(),
  };
}

/** The ground stops with the flights they hold. Told in the past: nobody looked at the base again after the night. */
function stopsOf({ stops }, known, shift) {
  return stops.map(({ cause, noun, names, flights }) => ({
    cause: clip(cause, 500), noun, names: names.map((name) => clip(name, 100)), size: flights.length, branch: clip(shift.baseBranch, 60) || 'the base branch',
    flights: flights.map((number) => known.get(number ?? null)),
  }));
}

/**
 * What is read out in the morning, and whose words these are: `by` is 'model', 'record' or 'unknown'.
 * A text that an older Redeye let through is judged again, and its recording goes with it.
 */
function announcementOf({ transcript, recording, events, shift }, decision) {
  const lines = transcript.split(/\r?\n/).map((line) => clip(line, 5000)).filter(Boolean);
  const text = lines.join(' ');
  const counted = handoverOf(decision);
  if (text && !isTrueOf(text, decision.counts)) return { by: 'record', lines: [counted], recording: null, headline: '', isRefused: true };
  if (!text && !recording) return { by: 'record', lines: [counted], recording, headline: '', isRefused: false };
  const kept = events.findLast(({ event }) => event === 'announced')?.handover;
  const model = kept ? 'model' : 'unknown';
  const by = text === counted || kept === false ? 'record' : model;
  const headline = sentence(clip(shift.headline));
  return { by, lines, recording, headline: by === 'model' && isTrueOf(headline, decision.counts) ? headline : '', isRefused: false };
}

function quietOf(moments) {
  const quiet = moments.filter((moment) => moment.quiet);
  return { stretches: quiet.length, time: span(quiet.reduce((sum, { gap }) => sum + gap, 0)) };
}

/** Everything the page of a night says, as clean plain text and checked links. */
export function describeNight(night) {
  const { shift, runId, sample, hasLog, results } = night;
  const moments = tellMoments(night.events);
  const { rows } = boardAt(moments, lengthOf(moments));
  const unfinished = openResults(night, rows);
  const booked = flightsOf(night, rows, unfinished, moments);
  const flights = inBoardOrder(booked, rows);
  const names = new Map(flights.map(({ id, pr }) => [id, pr.text]));
  const decision = decide({ shift, results: [...results, ...unfinished.map(({ result }) => result)] });
  const known = new Map(booked.map((flight) => [flight.number ?? null, flight]));
  const toDos = decision.actions.map((action) => ({ ...action, line: clip(action.line, 700), needs: needsYou(action), flight: known.get(action.number) }));
  const announcement = announcementOf(night, decision);
  return {
    runId, sample, hasLog, moments, flights, names, announcement, check: night.check,
    recording: announcement.recording,
    isWatch: shift.command === 'watch' && Number.isFinite(Date.parse(shift.finishedAt)),
    headline: decision.headline,
    counts: decision.counts,
    stops: stopsOf(decision, known, shift),
    needs: toDos.filter(({ needs }) => needs),
    others: toDos.filter(({ needs }) => !needs),
    repo: clip(shift.repo, 120) || 'repository not recorded',
    time: timeOf(shift, moments),
    duty: dutyOf(shift),
    troubles: troublesOf(night, moments, flights, (id) => names.get(id) ?? id),
    quiet: quietOf(moments),
  };
}
