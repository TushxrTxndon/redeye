// Judges what is on disk, and nothing else: every check takes plain records, so doctored ones can show that it is able to fail.

const INTERRUPTED = 130;

const count = (number, noun) => `${number} ${noun}${number === 1 ? '' : 's'}`;
const unique = (items) => [...new Set(items)];
const listed = (items) => items.join(', ');
const taskOf = ({ step, round }) => `${step} in round ${round}`;
const isDone = ({ status }) => status === 'succeeded';

function openSteps(events) {
  const open = new Set();
  for (const { agent, event } of events) {
    if (event === 'step-start') open.add(agent);
    if (event === 'step-done') open.delete(agent);
  }
  return [...open];
}

/** The steps a kill found finished, by the log or by the journal, and those it cut off. */
export function progressOf({ events, journal }) {
  const cut = openSteps(events);
  const logged = events.filter(({ event }) => event === 'step-done').map(({ agent }) => agent);
  const kept = unique([...logged, ...journal.filter(isDone).map(({ step }) => step)]).filter((step) => !cut.includes(step));
  return { kept, cut };
}

/**
 * How often each step may start after the kill. A repair that was refused sends the flight round again, and the
 * steps of that new pass are no repetition: the journal gives them a later round than any it knew at the kill.
 */
function createAllowance(before, after) {
  const { kept, cut } = progressOf(before);
  const added = after.journal.slice(before.journal.length);
  const lastRound = Math.max(-1, ...before.journal.map(({ round }) => round));
  const newRounds = (step) => new Set(added.filter((task) => task.step === step && task.round > lastRound).map(({ round }) => round)).size;
  const newPasses = Math.max(0, ...kept.map(newRounds));
  const wasUnderWay = (step) => cut.includes(step) && before.journal.some((task) => task.step === step && task.round === lastRound);

  return (step) => {
    const due = kept.includes(step) ? 0 : 1;
    // Omega journals tools. An agent such as the Reviewer is only in the log.
    if (!after.journal.some((task) => task.step === step)) return due + newPasses;
    return wasUnderWay(step) ? 1 + newRounds(step) : Math.max(due, newRounds(step));
  };
}

/** What ran between the kill and `after`: the cut-off steps that ran again, and every step that should not have. */
export function repetitions(before, after) {
  const { kept, cut } = progressOf(before);
  const starts = after.events.slice(before.events.length).filter(({ event }) => event === 'step-start').map(({ agent }) => agent);
  const allowed = createAllowance(before, after);
  const tooOften = unique(starts).filter((step) => starts.filter((other) => other === step).length > allowed(step));
  const finished = new Set(before.journal.filter(isDone).map(taskOf));
  const rewritten = after.journal.slice(before.journal.length).filter((task) => finished.has(taskOf(task))).map(({ step }) => step);
  return { kept, cut, resumed: cut.filter((step) => starts.includes(step)), again: unique([...tooOften, ...rewritten]) };
}

function whyNotReached({ tirion, unseen }) {
  if (unseen) return 'the processes of this computer could not be listed, so nobody saw Tirion at work';
  return tirion ? 'Tirion was not running when it ended' : 'it never got to that step';
}

function checkKilled({ kill, before }) {
  const byPerson = kill.byHand && (!kill.byItself || kill.code === INTERRUPTED);
  const problems = [
    !kill.reached && whyNotReached(kill),
    !byPerson && (kill.byItself || kill.signal !== 'SIGKILL') && `process ${kill.pid} ended by itself with code ${kill.code}`,
    before.runId === null && 'no shift was on disk yet',
    before.status !== null && `the flight had already ended as ${before.status}`,
  ].filter(Boolean);
  const during = kill.family.length > 0 ? `, while Tirion ran as process ${listed(kill.family.map(({ pid }) => pid))}` : '';
  return { problems, good: `process ${kill.pid} is gone and the flight was unfinished${during}` };
}

function checkSameShift({ before, next }) {
  const problems = [
    next.runId !== before.runId && `it started shift ${next.runId} instead of going on with ${before.runId}`,
    next.shifts !== 1 && `there are ${next.shifts} shift logs`,
    next.restarts !== before.restarts + 1 && `the shift counts ${count(next.restarts, 'restart')}, not ${before.restarts + 1}`,
  ].filter(Boolean);
  return { problems, good: `shift ${next.runId}, restart ${next.restarts}` };
}

function checkRepetition({ before, next }) {
  const { kept, cut, resumed, again } = repetitions(before, next);
  const missing = cut.filter((step) => !resumed.includes(step));
  const problems = [
    again.length > 0 && `ran more often than it should: ${listed(again)}`,
    missing.length > 0 && `cut off and never run again: ${listed(missing)}`,
  ].filter(Boolean);
  const repeated = cut.length > 0 ? `only ${listed(cut)} ran again` : 'no step was cut off, and none ran again';
  return { problems, good: `${count(kept.length, 'finished step')} kept, ${repeated}` };
}

function checkOutcome({ final, clean, lastWords }) {
  const problems = [
    final.status !== clean.status && `it ended as ${final.status ?? 'unfinished'}, the clean flight as ${clean.status}`,
    final.fixes !== 1 && count(final.fixes, 'fix PR'),
    final.comments !== 1 && `${count(final.comments, 'comment')} on the original PR`,
    final.commits !== 1 && `${count(final.commits, 'commit')} on the fix branch`,
    final.status === null && lastWords && `Redeye's last words: ${lastWords}`,
  ].filter(Boolean);
  return { problems, good: `${final.status}, one fix PR, one comment, one commit` };
}

function checkLeftovers({ leftovers }) {
  const problems = [
    leftovers === null && 'the processes of this computer could not be listed',
    leftovers?.length > 0 && `still running, and ended by the drill: ${listed(leftovers.map(({ pid }) => pid))}`,
  ].filter(Boolean);
  return { problems, good: 'no process of the drill is running' };
}

const CHECKS = [
  ['The process was really killed', checkKilled],
  ['The new process went on with the same shift', checkSameShift],
  ['No finished step ran again', checkRepetition],
  ['The flight ended like the clean one', checkOutcome],
  ['Nothing was left behind', checkLeftovers],
];

/**
 * `before` is the record at the kill, `next` the one at the following kill or at the end, `final` the one at the end,
 * `clean` that of the flight nobody stopped, and `leftovers` the processes that had to be ended, or null if unknown.
 */
export function judgeKill(evidence) {
  return CHECKS.map(([name, check]) => {
    const { problems, good } = check(evidence);
    return { name, passed: problems.length === 0, detail: problems.length === 0 ? good : problems.join('; ') };
  });
}
