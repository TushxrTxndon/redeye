import { clip, count, isRecord, listOf, sentence } from '../nightdesk/text.mjs';
import { isTestPath, parseDiff } from './guards.mjs';
import { byCodeUnit } from './order.mjs';

const MAX_PATH = 60;
const MAX_PATHS = 2;
const MAX_CALLED = 5;
const MAX_QUOTED = 500; // src/repairs.mjs keeps up to 400 characters of what Tirion said, and puts a few words before them

const distinct = (values) => [...new Set(values)];

/** A flight is held by tests that fail on the base too or, when our own runs were clean, by red checks. */
function problem({ failures, failedChecks, notes }) {
  const [noun, names] = listOf(failures).length > 0 ? ['test', failures] : ['check', listOf(failedChecks)];
  return { noun, names: names.toSorted(byCodeUnit), notes: listOf(notes).toSorted(byCodeUnit) };
}

function toStop(group) {
  const { noun, names } = problem(group[0]);
  return {
    cause: listOf(group[0].notes)[0] ?? null,
    noun,
    names,
    flights: distinct(group.map(({ number }) => number)),
    bases: distinct(group.flatMap(({ base }) => base ?? [])),
  };
}

/**
 * The held pull requests by what holds them, biggest group first. The base commit is told but does not divide:
 * the base branch moves during a night, and stays broken for the same reason.
 */
export function groundStops(results) {
  const held = results.filter(({ status }) => status === 'holding');
  const groups = Map.groupBy(held, (result) => JSON.stringify(problem(result)));
  return [...groups.values()].map(toStop).toSorted((a, b) => b.flights.length - a.flights.length);
}

/** The last flight of each pull request. Results come in the order in which they were booked. */
export const newestOf = (results) => [...new Map(results.map((result, index) => [result.number ?? result.id ?? index, result])).values()];

// The sentences of the judge are exact, and hard to read before coffee. What was red on the base may be repaired by now.
const PLAIN = [
  [/\b(\d{1,9}) of \d{1,9} stable failures? did not fail on the base\./g, (_, number) => `It broke ${count(Number(number), 'test')}.`],
  [/\bAll (\d{1,9}) stable failures? also failed on the base\./g, (_, number) => `${count(Number(number), 'test')} failed, with this change and without it.`],
  [/\bchecks are red on\b/g, () => 'checks were red on'],
  [/\bRepairs are switched off\./g, () => 'Repairs were switched off, so nothing was tried.'],
];

export const plainly = (text) => PLAIN.reduce((said, [pattern, plain]) => said.replaceAll(pattern, plain), text);

const repairsOf = ({ repairs }) => listOf(repairs).filter(isRecord);

/** The last repair when it was refused with a reason, otherwise null. */
export function refusalOf(result) {
  const last = repairsOf(result).at(-1);
  return listOf(last?.reasons).length > 0 ? last : null;
}

// What src/guards.mjs writes behind a path: [what was tried there, the rule against it].
const RULES = new Map([
  ['protected path', [
    (path) => `to edit ${isTestPath(path) ? 'the test ' : ''}${path}`, 'no repair may touch tests, CI, lock files, package settings or keys',
  ]],
  ['silences a checker', [(path) => `to silence a checker in ${path}`, 'a warning has to be repaired, not hidden']],
  ['deleted file', [(path) => `to delete ${path}`, 'no repair may delete a file']],
  ['binary file', [(path) => `to change the binary file ${path}`, 'nobody can review a binary file']],
  ['symlink', [(path) => `to add the symlink ${path}`, 'no repair may add a symlink']],
  ['looks like a credential', [(path) => `to write what looks like a credential into ${path}`, 'no credential may be published']],
]);
// The guards also quote what silences the checker. Older nights do not have that, and a person is told the same for both.
const WITH_PIECE = /(: silences a checker) with "[^"]*"\. Leave that out, also when the lines around it have it\.$/;
const TRIED = {
  Inspector: 'a repair that the tests do not prove',
  Reviewer: 'a repair that a separate review called dishonest',
  Dispatcher: 'a repair that SonarQube did not let through',
};

const QUOTED = 'Tirion changed nothing and says: ';

/** The reason of an attempt that changed nothing in plain words, or null for any other reason. */
export function tellNothing(reason) {
  const said = clip(reason, MAX_QUOTED);
  if (said === 'empty diff') return 'Tirion changed nothing. The record does not say why.';
  return said.startsWith(QUOTED) ? `Tirion changed nothing. It says: ${said.slice(QUOTED.length)}` : null;
}

/** A text without the words of Tirion, for a place beside the one that quotes them. */
export const withoutQuote = (text) => text.replaceAll(/(Tirion changed nothing) and says: "[^"]*"?\.?/g, '$1.');

/** Why a repair was refused, as { tried, rule }. `tried` is '' when nothing was changed, and `rule` then holds the whole reason. */
export function explainRefusal({ reasons, refusedBy }) {
  const nothing = listOf(reasons).length === 1 && tellNothing(reasons[0]);
  if (nothing) return { tried: '', rule: nothing };
  const said = listOf(reasons).map((reason) => clip(clip(reason, MAX_QUOTED).replace(WITH_PIECE, '$1')));
  const [first = 'no reason was recorded'] = said;
  const colon = first.lastIndexOf(': ');
  const [path, fault] = [clip(first.slice(0, Math.max(0, colon)), MAX_PATH), first.slice(colon + 2)];
  if (RULES.has(fault)) {
    const [tried, rule] = RULES.get(fault);
    return { tried: tried(path), rule };
  }
  if (fault.includes('changed lines, limit is')) return { tried: 'a change too big to review', rule: fault };
  return { tried: TRIED[refusedBy] ?? 'a repair', rule: said.slice(0, 2).join(' ') || first };
}

const pathsIn = (patch) => (typeof patch === 'string' ? parseDiff(patch).flatMap(({ path, oldPath }) => path ?? oldPath ?? []) : []);

/** What a repair changes. An attempt that only the gate refused stays in the draft, and the next one goes on top of it. */
function changeOf(result) {
  const kept = repairsOf(result).filter(({ refusedBy }, index, all) => index === all.length - 1 || refusedBy === 'Dispatcher');
  const lines = kept.reduce((sum, repair) => sum + repair.lines, 0);
  const size = kept.length > 0 && Number.isInteger(lines) ? count(lines, 'changed line') : 'size not recorded';
  const paths = distinct(kept.flatMap(({ patch }) => pathsIn(patch)));
  if (paths.length === 0) return size;
  const more = paths.length > MAX_PATHS ? ` and ${count(paths.length - MAX_PATHS, 'more file')}` : '';
  return `${size} in ${paths.slice(0, MAX_PATHS).map((path) => clip(path, MAX_PATH)).join(', ')}${more}`;
}

function testsSay({ ran, stillRed }) {
  if (!Number.isInteger(ran)) return 'Tests not checked.';
  const red = listOf(stillRed).length;
  if (red > 0) return `Tests passed, except ${red} that ${red === 1 ? 'is' : 'are'} red on the base too.`;
  return `Tests passed (${ran} ran).`;
}

/** Which tests of a published fix the formatter laid out, as one sentence, or '' when it did not. */
export function layoutNote({ fix }) {
  const paths = listOf(fix?.layout);
  if (paths.length === 0) return '';
  const more = paths.length > MAX_PATHS ? ` and ${count(paths.length - MAX_PATHS, 'more file')}` : '';
  const shown = paths.slice(0, MAX_PATHS).map((path) => clip(path, MAX_PATH)).join(', ');
  return `The project's formatter laid out ${shown}${more}, and nothing else in ${paths.length === 1 ? 'it' : 'them'} changed.`;
}

/** The test file that Tirion added to a published fix, as one sentence, or '' when it added none. */
export function newTestNote({ fix }) {
  const path = clip(fix?.newTest, MAX_PATH);
  return path && `Tirion added the test file ${path}, because SonarQube asked for more coverage.`;
}

const lacksCoverage = ({ gate }) => gate?.state === 'failed' && listOf(gate.conditions).some((condition) => condition?.metric === 'new_coverage');

/** That a green gate proves little when an earlier try lacked coverage and no test was added, as one sentence, or ''. */
export function untestedNote({ fix, repairs }) {
  if (fix?.newTest || !repairsOf({ repairs }).some(lacksCoverage)) return '';
  return 'SonarQube refused an earlier try for too little coverage, and this one passed without a new test. Check that the changed lines are tested.';
}

function landedLine(result) {
  const { fix, gate } = result;
  const draft = fix?.number ? `Draft #${clip(fix.number, 12)}` : 'A draft';
  const told = [
    `${draft} is up for review: ${changeOf(result)}.`, layoutNote(result), newTestNote(result), testsSay(result),
    `SonarQube gate ${clip(gate?.state, 20) || 'not checked'}.`, untestedNote(result),
  ];
  return told.filter(Boolean).join(' ');
}

function stoppedLine(result) {
  const why = sentence(plainly(clip(result.why)));
  const known = !result.status || result.status === 'diverted';
  return [!known && `It ended as "${clip(result.status, 20)}", which this report does not know.`, why || 'No reason was recorded.'].filter(Boolean).join(' ');
}

function divertedAs(result) {
  const refusal = refusalOf(result);
  if (!refusal) return ['Look', stoppedLine(result)];
  const { tried, rule } = explainRefusal(refusal);
  return ['Decide', `${tried && `Tried ${tried}. Stopped: `}${sentence(rule)}`];
}

// How each status is told, as [label, line]. A held flight has no action of its own: its ground stop speaks for the group.
const TELL = {
  landed: (result) => ['Review', landedLine(result)],
  diverted: divertedAs,
  turbulence: () => ['Watch', 'The two runs of the same commit differed: no test failed in both.'],
  cleared: (result) => ['Local only', `Repaired here, not published: ${changeOf(result)}. ${testsSay(result)} No SonarQube gate ran.`],
  rebooked: ({ why }) => ['Moved on', `The author pushed again${String(why).includes('closed') ? ' or closed it' : ''}, so Redeye let this flight go.`],
};
const LABELS = ['Review', 'Decide', 'Look', 'Watch', 'Local only', 'Moved on'];
const FOR_A_PERSON = new Set(['Review', 'Decide', 'Look']);

export const needsYou = ({ label }) => FOR_A_PERSON.has(label);

function toAction(result) {
  const [label, line] = Object.hasOwn(TELL, result.status ?? '') ? TELL[result.status](result) : ['Look', stoppedLine(result)];
  const address = result.status === 'landed' ? result.fix?.url : null;
  return { label, number: result.number ?? null, line, url: address ?? result.url ?? null };
}

function countAll(results, newest, actions) {
  const having = (status) => newest.filter((result) => result.status === status).length;
  const [landed, cleared] = [having('landed'), having('cleared')];
  return {
    flights: results.length, red: newest.length, held: having('holding'), needs: actions.filter(needsYou).length, repaired: landed + cleared,
    landed, cleared, diverted: having('diverted'), turbulence: having('turbulence'), rebooked: having('rebooked'),
  };
}

function emptyHeadline({ polls, finishedAt }) {
  if (polls === 0) return 'Redeye could not see GitHub last night.';
  // A flight that is still in the air has no result yet.
  return finishedAt === null ? 'The night is not over. No flight has ended yet.' : 'A quiet night. Nothing was red.';
}

function headlineOf(shift, { red, held, repaired, needs }) {
  if (red === 0) return emptyHeadline(shift);
  const all = `${count(red, 'red pull request')}.`;
  if (held > 0) return `${all} ${held} ${held === 1 ? 'was' : 'were'} never at fault.`;
  return `${all} ${repaired} repaired, ${needs} ${needs === 1 ? 'needs' : 'need'} you.`;
}

/** What a morning comes down to. The site, the report and the message print this, and count nothing themselves. */
export function decide({ shift, results }) {
  const newest = newestOf(results);
  const actions = newest.filter(({ status }) => status !== 'holding').map(toAction)
    .toSorted((a, b) => LABELS.indexOf(a.label) - LABELS.indexOf(b.label));
  const counts = countAll(results, newest, actions);
  return { headline: headlineOf(shift, counts), stops: groundStops(newest), actions, counts };
}

function stopCall({ cause, noun, flights }) {
  const one = flights.length === 1;
  const reason = cause ? `GitHub said: ${sentence(clip(cause))}` : `The same ${noun}s were red without ${one ? 'it' : 'them'}.`;
  return `${count(flights.length, 'flight')} ${one ? 'is' : 'are'} held on the ground. ${reason} This is not the ${one ? "pilot's" : "pilots'"} fault.`;
}

function lastCall(actions, { red }) {
  const names = actions.filter(needsYou).map(({ number }) => `PR ${clip(number, 12) || 'without a number'}`);
  if (names.length === 0) return red > 0 ? 'Nobody has to get up for this.' : '';
  const more = names.length > MAX_CALLED ? ` and ${names.length - MAX_CALLED} more` : '';
  return `Waiting for you: ${names.slice(0, MAX_CALLED).join(', ')}${more}.`;
}

/** The announcement when the Announcer has none that can be trusted. */
export const handoverOf = ({ headline, stops, actions, counts }) =>
  ['Good morning.', headline, ...stops.slice(0, 2).map(stopCall), lastCall(actions, counts)].filter(Boolean).join(' ');

/** Whether a text of a model claims nothing that the counts rule out. It would rather refuse a true text than keep a wrong one. */
export function isTrueOf(text, { landed, cleared }) {
  if (/\b(?:merged|approved)\b/i.test(text)) return false;
  const gatePassed = /\bgates?\b|\bsonar/i.test(text) && /\b(?:pass(?:ed|es|ing)?|green|cleared|ok)\b/i.test(text);
  if (gatePassed && landed === 0) return false;
  return landed + cleared > 0 || !/\b(?:repaired|fixed|ready)\b/i.test(text);
}
