import { decide, explainRefusal, handoverOf, isTrueOf, needsYou, newestOf, plainly, refusalOf, tellNothing } from '../src/decisions.mjs';
import { briefingOf, picksOf } from './briefing.mjs';
import { repairChecks } from './checks.mjs';
import { readPatch, shortPatch } from './diff.mjs';
import { fieldText, signsOf } from './field.mjs';
import { followupOf } from './followup.mjs';
import { headlineFor } from './headline.mjs';
import { tellMoments } from './moments.mjs';
import { placeFor } from './places.mjs';
import { questionsOf, sublineOf } from './questions.mjs';
import { recordsOf } from './records.mjs';
import { boardAt, clock, lengthOf, span } from './replay.mjs';
import { fourRuns } from './runs.mjs';
import { inOneLine, tellGate, tellReasons, tellSonar } from './sonar.mjs';
import { ticketOf } from './ticket.mjs';
import { fuelLine, trustOf } from './trust.mjs';
import { clip, count, flatten, httpsUrl, isRecord, listOf, sentence } from './text.mjs';
import { brokenOf, wordFor } from './words.mjs';

const PATCH_KEPT = 6000; // src/repairs.mjs keeps no more of a patch than that
const PLACE = { timeZone: 'Asia/Kolkata' };
const dayOf = (time) => new Date(time).toLocaleDateString('en-GB', { ...PLACE, day: 'numeric', month: 'long', year: 'numeric' });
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

// The words of src/inspector.mjs for a job that is red on the base too, with another error there.
const OTHER_REASON = 'too, but for another reason. Here: ';
const RED_OTHERWISE = { whose: 'Not known.', how: 'The tests pass here, and the red check fails for another reason than on the base.' };

function faultOf({ verdict, why }) {
  if (verdict === 'green' && String(why).includes(OTHER_REASON)) return RED_OTHERWISE;
  if (FAULTS.has(verdict)) return FAULTS.get(verdict);
  if (verdict) return { whose: sentence(clip(verdict, 100)), how: 'This verdict is newer than this page, so it is shown by its name.' };
  return { whose: 'Not decided.', how: 'The flight ended before there was a verdict.' };
}

function patchNote(patch, reasons, files) {
  if (patch.length >= PATCH_KEPT) return `Only the first ${PATCH_KEPT} characters were kept.`;
  if (patch) return '';
  if (reasons.some((reason) => reason.includes('looks like a credential'))) return 'The patch was not kept: it held what looks like a credential.';
  return files === 0 || reasons.some(tellNothing) ? 'There is no patch, because nothing was changed.' : 'The record has no patch.';
}

/** A refused repair for the eye: what was tried, line by line, and what stopped it. The patch is a stranger's text. */
function refusedPatch(repair) {
  const patch = typeof repair.patch === 'string' ? repair.patch.trimEnd() : '';
  const reasons = listOf(repair.reasons).map((reason) => clip(reason));
  const told = tellReasons(repair.reasons);
  const { tried, rule } = explainRefusal({ ...repair, reasons: told.reasons });
  return {
    lines: patch ? readPatch(patch) : [], short: patch ? { ...shortPatch(patch), isCut: patch.length >= PATCH_KEPT } : null, note: patchNote(patch, reasons, repair.files), reasons, told, tried: tried && sentence(`Tried ${tried}`),
    rule: sentence(rule), by: clip(repair.refusedBy, 40),
  };
}

/** A reason for the lists of the page. What Tirion said about changing nothing stands with the flight itself. */
const inShort = (reason) => (tellNothing(reason) ? 'Tirion changed nothing' : clip(reason, 900).replace(/\.$/, ''));

function repairOf(repair, index, repairs, kept) {
  const told = tellReasons(repair.reasons);
  const reasons = [CUT_OFF.get(repair.state), ...told.reasons.map(inShort)].filter(Boolean);
  const size = Number.isInteger(repair.files) && `${count(repair.files, 'file')}, ${count(Number(repair.lines) || 0, 'line')} changed`;
  const time = Number.isFinite(repair.seconds) && span(repair.seconds * 1000);
  const isKept = kept && index === repairs.length - 1 && reasons.length === 0;
  return {
    name: `Repair ${clip(repair.attempt, 10) || index + 1}`,
    size: [size, time].filter(Boolean).join(', '),
    reasons,
    findings: told.findings,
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
function storyOf(result) {
  const about = `${sentence(clip(result.title, 160) || 'Title not recorded')} By ${clip(result.author, 60) || 'unknown'}.`;
  // The names of the checks are in the reason already.
  return [about, brokenOf({ failures: result.failures })].filter(Boolean).join(' ');
}

/** The same result with SonarQube in plain words, so that src/decisions.mjs builds its lines from them. */
function inPlainWords(result) {
  const repairs = listOf(result.repairs).filter(isRecord).map((repair) => ({ ...repair, reasons: tellReasons(repair.reasons).reasons }));
  return { ...result, why: tellSonar(result.why).text, repairs };
}

function findingsFor(label, result) {
  if (label === 'Decide') return tellReasons(refusalOf(result)?.reasons).findings;
  return label === 'Look' ? tellSonar(result.why).findings : [];
}

/** What the flight asks of a reader, as { label, line, findings, needs }, or null for one that a ground stop speaks for. */
function actionOf(result) {
  const [action] = decide({ shift: {}, results: [inPlainWords(result)] }).actions;
  return action ? { label: action.label, line: clip(action.line, 700), findings: findingsFor(action.label, result), needs: needsYou(action) } : null;
}

/** What a person found in the draft of a flight, as { verdict, note }, both empty while nobody has read it, or null without a draft. */
function reviewOf(fix, review) {
  if (!fix?.number) return null;
  const { verdict = '', note = '' } = listOf(review).find(({ number }) => number === fix.number) ?? {};
  return { verdict, note: clip(note, 900) };
}

function toFlight(result, project, review) {
  const { id, number, status, title, author, why, url } = result;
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
    review: reviewOf(fix, review),
    sonar: sonarLink(project, fix),
    title: clip(title, 160) || 'Title not recorded',
    author: clip(author, 60) || 'unknown',
    why: sentence(plainly(clip(why, 3000))),
    told: sentence(plainly(clip(inOneLine(tellSonar(why)), 900))),
    fault: faultOf(result),
    failures: listOf(result.failures).map((test) => clip(test)),
    failedChecks: listOf(result.failedChecks).map((check) => clip(check)),
    base: flatten(result.base).slice(0, 8),
    repairs: repairs.map((repair, index) => repairOf(repair, index, repairs, ['landed', 'cleared'].includes(status))),
    gate: tellGate(result.gate),
    checks: fix ? repairChecks({ ...result, fix }) : [],
    action: actionOf(result),
    ticket: ticketOf(result),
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
function flightsOf({ results, shift, review, receipts = [] }, rows, unfinished, moments) {
  const newest = new Set(newestOf([...results, ...unfinished.map(({ result }) => result)]));
  const flown = results.map((result) => ({
    ...toFlight(result, shift.sonarProject, review), followup: followupOf(receipts, shift.repo, result, dayOf), isNewest: newest.has(result),
  }));
  const open = unfinished.map(({ result, shown }) => ({ ...toFlight(result), ...shown, isNewest: newest.has(result) }));
  const rowOf = new Map(rows.map((row) => [row.flight, row]));
  const anchors = new Map();
  return [...flown, ...open].map((flight) => {
    // Two ids can look the same once everything unusual in them is gone, and a link must lead to one flight only.
    const turn = (anchors.get(flight.anchor) ?? 0) + 1;
    anchors.set(flight.anchor, turn);
    const anchor = turn > 1 ? `${flight.anchor}--${turn}` : flight.anchor;
    return { ...flight, anchor, place: placeFor(flight.tone), row: rowOf.get(flight.id) ?? null, relay: relayOf(moments, flight.id) };
  });
}

/** As on the board of the replay; what is not in the log comes last. */
function inBoardOrder(flights, rows) {
  const place = ({ row }) => (row ? rows.indexOf(row) : rows.length);
  return flights.toSorted((a, b) => place(a) - place(b));
}

function flightTroubles({ pr, anchor, repairs, gate }) {
  const refused = repairs.filter(({ reasons }) => reasons.length > 0)
    .map(({ name, reasons, findings }) => ({ mark: pr.text, anchor, text: `${name} did not count: ${sentence(reasons.join('; '))}`, findings }));
  return gate.ran && !gate.passed ? [...refused, { mark: pr.text, anchor, text: gate.text }] : refused;
}

/** The same trouble of the same flight is told once, with how often it came. */
function logTroubles(moments, nameOf) {
  const kind = ({ trouble, flight, at }) => JSON.stringify([trouble, flight, trouble === 'restart' && at]);
  const groups = Map.groupBy(moments.filter(({ trouble }) => trouble), kind);
  return [...groups.values()].map((group) => {
    const [first] = group;
    const times = group.length > 1 ? `${group.length} times from ${clock(first.at)} to ${clock(group.at(-1).at)}` : clock(first.at);
    return { mark: first.flight ? nameOf(first.flight) : 'Redeye', text: `${times}. ${first.note}` };
  });
}

/** A planned kill is in the log only as the restart after it. Without one it is told here. */
function lostKills(kills, moments) {
  const told = new Set(moments.map(({ kill }) => kill).filter(Boolean));
  return listOf(kills?.done).filter((kill) => !told.has(kill))
    .map(({ at }) => ({ mark: 'Redeye', text: `${clock(at)}. The watchman pulled the plug as planned. The log shows no restart that belongs to it.` }));
}

/** The planned kills in words, or '' when nobody planned any. */
function killsText(kills) {
  if (!kills) return '';
  const { planned, done, skipped } = kills;
  const at = (times) => new Intl.ListFormat('en-GB').format(times.map(clock));
  const left = skipped.reduce((sum, skip) => sum + skip.kills, 0);
  const reasons = [...new Set(skipped.map(({ why }) => why).filter(Boolean))].join('; ');
  return [
    planned.length > 0 && `${count(planned.length, 'power cut')} ${planned.length === 1 ? 'was' : 'were'} planned for this night, to test the restart: ${at(planned)}.`,
    done.length > 0 ? `The watchman pulled the plug at ${at(done.map((kill) => kill.at))}.` : 'The watchman did not pull the plug.',
    left > 0 && sentence(`${count(left, 'planned cut')} did not happen${reasons && `: ${reasons}`}`),
  ].filter(Boolean).join(' ');
}

function troublesOf({ shift, logProblem, kills }, moments, flights, nameOf) {
  const seen = moments.filter(({ trouble }) => trouble === 'restart').length;
  const unseen = (Number(shift.restarts) || 0) - seen;
  return [
    logProblem && { mark: 'Redeye', text: logProblem },
    ...flights.flatMap(flightTroubles),
    ...logTroubles(moments, nameOf),
    ...lostKills(kills, moments),
    unseen > 0 && { mark: 'Redeye', text: `The summary counts ${count(unseen, 'restart')} that the log does not show.` },
    shift.polls === 0 && { mark: 'Redeye', text: 'GitHub was never polled, so red PRs may have been missed.' },
  ].filter(Boolean);
}

function dutyOf({ startedAt, finishedAt, polls, restarts }) {
  const [start, end] = [startedAt, finishedAt].map((time) => Date.parse(time));
  const from = Number.isNaN(start) ? 'Start not recorded' : `On duty from ${clock(start)}`;
  const until = Number.isNaN(end) ? 'the record has no end of the shift' : `until ${clock(end)}`;
  const counted = (value, noun) => Number.isInteger(value) && count(value, noun);
  return sentence([from, until, counted(polls, 'poll'), counted(restarts, 'restart')].filter(Boolean).join(', '));
}

/** When the night was, for people in India, who fly it. */
function timeOf(shift, moments) {
  const start = Date.parse(shift.startedAt) || moments[0]?.at;
  const isKnown = start > 0;
  if (!isKnown) return { day: 'date unknown', hours: 'time in IST unknown', iso: '' };
  const end = Date.parse(shift.finishedAt);
  const local = (time) => new Date(time).toLocaleTimeString('en-GB', { ...PLACE, hour: '2-digit', minute: '2-digit' });
  return {
    day: dayOf(start),
    hours: Number.isNaN(end) ? `${local(start)} IST, end not recorded` : `${local(start)} to ${local(end)} IST`,
    iso: new Date(start).toISOString(),
  };
}

/** The ground stops with the flights they hold. Told in the past: nobody looked at the base again after the night. */
function stopsOf({ stops }, booked, shift) {
  const held = booked.filter(({ isNewest, tone }) => isNewest && tone === 'holding');
  const known = new Map(held.map((flight) => [flight.number ?? null, flight]));
  return stops.map(({ cause, noun, names, flights }) => ({
    cause: clip(cause, 500), noun, names: names.map((name) => clip(name, 100)), size: flights.length, branch: clip(shift.baseBranch, 60) || 'the base branch',
    flights: flights.map((number) => known.get(number ?? null)),
  }));
}

/** The flights whose fault nobody could prove, by what is said of them. */
function undecidedOf(flights) {
  const undecided = flights.filter(({ place, tone, isNewest }) => isNewest && place === 'stack' && tone !== 'holding');
  return [...Map.groupBy(undecided, ({ action }) => action.line)].map(([line, group]) => ({ line, label: group[0].action.label, flights: group }));
}

/** The questions with the flights of the page. `flights` stand in the order of `results`. A case that has nothing of its own to say is told by its reason. */
function askedOf(results, flights, repo) {
  const shownFor = new Map(results.map((result, index) => [result, flights[index]]));
  return questionsOf(results, { repo }).map((question) => ({
    ...question,
    flights: question.flights.map(({ result, said, also, paths, command }) => {
      const flight = shownFor.get(result);
      return { flight, said: said || (paths.length === 0 ? flight.action.line : ''), also, paths, command };
    }),
  }));
}

/** What stands under the headline, or '' where the headline has said it all. */
function underHeadline(headline, counts, questions) {
  return counts.red === 0 || headline.includes('Nobody has to get up') ? '' : sublineOf(counts, questions);
}

/** Older flights of pull requests that flew again, except those that have a ticket. */
const earlierOf = (flights, shown) => flights.filter((flight) => flight.place !== 'gate' && !shown.has(flight));

/**
 * What is read out in the morning, and whose words these are: `by` is 'model', 'record' or 'unknown'.
 * A text that an older Redeye let through is judged again, and its recording goes with it.
 */
function announcementOf({ transcript, recording, events, shift }, decision, pageHeadline) {
  const lines = transcript.split(/\r?\n/).map((line) => clip(line, 5000)).filter(Boolean);
  const text = lines.join(' ');
  const counted = handoverOf(decision);
  const ours = handoverOf({ ...decision, headline: pageHeadline });
  if (text && !isTrueOf(text, decision.counts)) return { by: 'record', lines: [ours], recording: null, headline: '', isRefused: true };
  // What Redeye counted itself is told in the words of this page, unless a recording says it in the older ones.
  if (!recording && (!text || text === counted)) return { by: 'record', lines: [ours], recording, headline: '', isRefused: false };
  const kept = events.findLast(({ event }) => event === 'announced')?.handover;
  const model = kept ? 'model' : 'unknown';
  const by = text === counted || kept === false ? 'record' : model;
  const headline = sentence(clip(shift.headline));
  return { by, lines, recording, headline: by === 'model' && isTrueOf(headline, decision.counts) ? headline : '', isRefused: false };
}

/**
 * Who reads the announcement aloud, or ''. Only a WAV file is sure to be from nightdesk/voice.mjs; the log has it when the night itself spoke.
 * Any other recording has a reader only when the file beside it names one.
 */
function readerOf({ events, reader }, recording) {
  if (!recording) return '';
  if (recording !== '.wav') return reader && `Read aloud after the night, by an AI voice (${reader}).`;
  const isLive = events.some(({ event, voice }) => event === 'morning-told' && voice === true);
  return isLive ? 'Read aloud by the voice of a computer.' : 'Read aloud after the night, by the voice of a computer.';
}

/** How long a finished shift was, or null for one that has no end. Without a start its length is not known and counts as none. */
function durationOf({ startedAt, finishedAt }) {
  const [start, end] = [startedAt, finishedAt].map((time) => Date.parse(time));
  if (Number.isNaN(end)) return null;
  return Number.isNaN(start) ? 0 : end - start;
}

function quietOf(moments) {
  const quiet = moments.filter((moment) => moment.quiet);
  return { stretches: quiet.length, time: span(quiet.reduce((sum, { gap }) => sum + gap, 0)) };
}

/** Everything the page of a night says, as clean plain text and checked links. */
export function describeNight(night) {
  const { shift, runId, sample, hasLog, results } = night;
  const moments = tellMoments(night.events, night.kills?.done, results);
  const { rows } = boardAt(moments, lengthOf(moments));
  const unfinished = openResults(night, rows);
  const booked = flightsOf(night, rows, unfinished, moments);
  const flights = inBoardOrder(booked, rows);
  const names = new Map(flights.map(({ id, pr }) => [id, pr.text]));
  const all = [...results, ...unfinished.map(({ result }) => result)];
  const decision = decide({ shift, results: all });
  const reviews = booked.filter(({ isNewest, action, place }) => isNewest && action?.needs && place === 'gate');
  const questions = askedOf(all, booked, shift.repo);
  const asked = questions.flatMap((question) => question.flights.map(({ flight }) => flight));
  const stops = stopsOf(decision, booked, shift);
  const undecided = undecidedOf(flights);
  const earlier = earlierOf(flights, new Set([...asked, ...[...stops, ...undecided].flatMap((group) => group.flights)]));
  const headline = headlineFor(decision, reviews.length);
  const announcement = announcementOf(night, decision, headline);
  const { counts } = decision;
  const signs = signsOf({ flights, counts, reviews: reviews.length });
  const subline = underHeadline(headline, counts, questions);
  const open = booked.slice(results.length).filter(({ isNewest }) => isNewest).length;
  return {
    runId, sample, hasLog, moments, flights, names, announcement, check: night.check,
    recording: announcement.recording,
    reader: readerOf(night, announcement.recording),
    seconds: night.seconds,
    isWatch: shift.command === 'watch',
    duration: durationOf(shift),
    headline, subline,
    briefing: briefingOf({ counts, open, stops, reviews, questions, subline, flights, shift }),
    picks: picksOf(reviews),
    counts, signs, stops, undecided, earlier, questions, reviews,
    fieldText: fieldText({ flights, counts, signs, reviews: reviews.length }),
    records: recordsOf({ flights, stops, moments }),
    kills: killsText(night.kills),
    trust: trustOf({ ...night, results: all }),
    fuel: fuelLine(shift.spend),
    repo: clip(shift.repo, 120) || 'repository not recorded',
    time: timeOf(shift, moments),
    duty: dutyOf(shift),
    troubles: troublesOf(night, moments, flights, (id) => names.get(id) ?? id),
    quiet: quietOf(moments),
  };
}
