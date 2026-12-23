import { isRed } from '../blackbox/jobs.mjs';
import { Unread } from './github.mjs';
import { judge, silentNames } from './judge.mjs';

const MAX_RED = 10;
/** Each pull request sends one request at a time, so this is also the most requests at a time. */
const AT_ONCE = 4;

/** Resolves to { value } or to { why }. Anything but an answer that is missing is a mistake of ours. */
async function attempt(reading) {
  try {
    return { value: await reading };
  } catch (error) {
    if (error instanceof Unread) return { why: error.message };
    throw error;
  }
}

function factsOf({ number, title, draft, state, head, base }) {
  // The repository of a fork can be deleted while its pull request is still open.
  const isFork = !head?.repo || head.repo.full_name !== base?.repo?.full_name;
  return { number, title, branch: base?.ref, isDraft: draft === true, isFork, isClosed: state === 'closed' };
}

/** `state` is red, fine, bare (no checks at all) or unread. A `why` says what could not be read. */
export async function examine(pull, repository) {
  const facts = factsOf(pull);
  const { value: checks, why } = await attempt(repository.checksOf(pull.head));
  if (why) return { ...facts, state: 'unread', why };
  if (checks.length === 0) return { ...facts, state: 'bare' };
  const red = checks.filter(isRed);
  if (red.length === 0) return { ...facts, state: 'fine', silent: silentNames(checks) };
  const kinds = [...new Set(red.map(({ kind }) => kind))];
  const base = await attempt(repository.baseOf(pull, kinds));
  if (base.why) return { ...facts, state: 'red', verdict: 'unknown', why: base.why };
  return { ...facts, state: 'red', ...judge(checks, base.value) };
}

const redOnes = (seen) => seen.filter(({ state }) => state === 'red');

/** Up to and with the last red one that is shown, so that the counts fit the list. */
function cutAfterLast(seen) {
  const last = redOnes(seen)[MAX_RED - 1];
  return last ? seen.slice(0, seen.indexOf(last) + 1) : seen;
}

/** Goes from the newest to the oldest until enough are red, nothing is left, or GitHub does not answer any more. */
export async function survey(pulls, repository) {
  const seen = [];
  let isAnswering = true;
  for (let at = 0; at < pulls.length && isAnswering && redOnes(seen).length < MAX_RED; at += AT_ONCE) {
    const batch = await Promise.all(pulls.slice(at, at + AT_ONCE).map((pull) => examine(pull, repository)));
    seen.push(...batch);
    isAnswering = !repository.isSpent() && batch.some(({ state }) => state !== 'unread');
  }
  const shown = cutAfterLast(seen);
  const isCutShort = seen.length < pulls.length && !isAnswering && redOnes(shown).length < MAX_RED;
  const why = shown.find((one) => one.why)?.why ?? (isCutShort ? repository.limit() : null);
  return { seen: shown.filter(({ state }) => state !== 'unread'), why };
}
