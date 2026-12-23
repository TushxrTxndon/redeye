import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { end, go, noteRepair, refuse } from './flight.mjs';
import { checkDiff, hasCredential, parseDiff, takesBack } from './guards.mjs';
import { checkFix } from './layout.mjs';
import { clip, MAX_PR_DIFF, MAX_REVIEW_DIFF, oneLine, workOrder } from './orders.mjs';
import { ProviderUnavailable } from './tirion.mjs';

const MAX_PATCH = 6000;
const MAX_SAID = 400;
// A row of a table, a heading, or a line without a letter or a digit, such as an empty one.
const NO_PROSE = /^(?:\||#{1,6}\s|[^\p{L}\p{N}]*$)/u;

/** What a person may read of an attempt later. It is untrusted text: whatever prints it has to escape it. */
// Checked whole, because half a credential, cut at the end, would get past every later check.
const patchOf = (diff) => (hasCredential(diff) ? '' : diff.slice(0, MAX_PATCH));

/** What the entry of an attempt says about its change. */
export function describeChange(diff) {
  const changed = parseDiff(diff);
  const lines = changed.reduce((sum, { added, removed }) => sum + added.length + removed.length, 0);
  return { files: changed.length, lines, patch: patchOf(diff) };
}

/** The text up to the end of a sentence or else of a word, unless that would leave less than half of what fits. */
function cutShort(text) {
  if (oneLine(text, MAX_SAID) === text) return text;
  const start = oneLine(text, MAX_SAID + 1);
  const sentenceEnd = Math.max(...['. ', '! ', '? '].map((mark) => start.lastIndexOf(mark)));
  if (sentenceEnd > MAX_SAID / 2) return start.slice(0, sentenceEnd + 1);
  const short = oneLine(text, MAX_SAID - 1);
  const wordEnd = oneLine(text, MAX_SAID).lastIndexOf(' ');
  return `${wordEnd > MAX_SAID / 2 ? short.slice(0, wordEnd) : short}…`;
}

/** The first paragraph of what Tirion said, or ''. Without its double quotes, so that it cannot end the quotation it is printed in. */
function firstParagraph(text) {
  const lines = String(text ?? '').split('\n').map((line) => line.trim());
  const start = lines.findIndex((line) => !NO_PROSE.test(line));
  if (start < 0) return '';
  const end = lines.findIndex((line, index) => index > start && NO_PROSE.test(line));
  return cutShort(oneLine(lines.slice(start, end < 0 ? undefined : end).join(' ')).replaceAll('"', "'"));
}

/** The steps around the Mechanic, which is Tirion editing a checkout. */
export function createRepairs({ config, scrub, log, git, mechanic, scanSecrets, budget }) {
  /** Starts every attempt from a clean tree: the PR's head, that with its tests laid out, or the fix that is already published. */
  async function order(file) {
    const { id, sha } = file.flight;
    // Again, as the Navigator may have used the rest. From here on the attempt is finished, whatever it uses.
    const refusal = budget.refusal(id);
    if (refusal) return end(file, 'diverted', refusal);
    await git.checkout(id, file.fix?.sha ?? file.layout?.sha ?? sha);
    const text = workOrder({ ...file, changes: await git.changes(file.base, sha) });
    return go(file, 'repair', { order: text, commit: null, diff: null, request: null });
  }

  const treeOf = ({ flight }) => resolve(config.workDir, 'trees', flight.id);

  async function repair(file) {
    const dir = treeOf(file);
    const attempt = file.repairs.length + 1;
    const { state, session, seconds, tokens, usdMicros, text } = await mechanic.repair({ flight: file.flight, attempt, dir, order: file.order });
    budget.note({ flight: file.flight.id, run: `${attempt} ${session}`, usdMicros });
    if (state === 'unavailable') throw new ProviderUnavailable('Tirion could not reach its model');
    const diff = await git.diff(dir);
    const entry = { attempt, session, state, ...describeChange(diff), seconds, tokens, reasons: [], commit: null };
    // Scrubbed before it is cut, or half a secret could slip through.
    const said = entry.files === 0 ? firstParagraph(scrub(text)) : '';
    return go(file, 'guard', { order: null, diff, said, repairs: [...file.repairs, entry] });
  }

  /** `git.commit` has nothing to commit when a run that was killed got that far; the worktree's HEAD is then that commit. */
  async function commitOnce(dir, id, message) {
    const sha = await git.commit(dir, message);
    return sha ?? (await readFile(resolve(config.workDir, 'mirror', 'worktrees', id, 'HEAD'), 'utf8')).trim();
  }

  /** Scans the changed files. A rule that the author's own commit breaks in the same file is not the fault of the repair. */
  async function scanRepair({ id, sha }, dir, files) {
    let original;
    const scanOriginal = async (path) => {
      original ??= await git.checkout(`${id}-proof`, sha);
      return scanSecrets({ dir: original, path });
    };
    const reasons = [];
    const unanswered = [];
    for (const { path, oldPath } of files) {
      const found = await scanSecrets({ dir, path });
      const before = found?.length > 0 && oldPath !== null ? await scanOriginal(oldPath) : [];
      if (found === null || before === null) {
        unanswered.push(path);
      } else {
        const added = found.filter(({ rule }) => !before.some((known) => known.rule === rule));
        reasons.push(...added.map(({ rule, name, line }) => `${path}: Tirion's secrets scan found a ${name} (${rule}) on line ${line}`));
      }
    }
    return { reasons, unanswered };
  }

  async function guard(file) {
    const { id, number, sha } = file.flight;
    if (file.repairs.at(-1).state !== 'completed') return refuse(file, 'Mechanic', []);
    // Another attempt would say the same. With a draft already published, the flight goes on as after any refusal.
    if (file.said && !file.fix) {
      const reason = `Tirion changed nothing and says: "${file.said}"`;
      return end(refuse(file, 'Mechanic', [reason]), 'diverted', `${file.why} ${reason}`.trim());
    }
    const reasons = checkDiff(parseDiff(file.diff));
    if (reasons.length > 0) return refuse(file, 'Mechanic', reasons);

    const commit = await commitOnce(treeOf(file), id, `Repair the failing checks of #${number}`);
    const committed = noteRepair(file, { commit });
    const pullRequest = await git.changes(file.base, sha);
    const { paths: kept } = await git.changes(file.base, commit);
    if (takesBack({ changed: pullRequest.paths, kept })) {
      return refuse(committed, 'Mechanic', ['It takes the pull request back instead of repairing it.']);
    }
    // All that the fix PR adds to the author's commit, which after a red gate is more than this attempt.
    const { text } = await git.changes(sha, commit);
    const files = parseDiff(text);
    // Tirion's own edits passed without a test among them, so what is left of the tests is the formatter's work.
    const { reasons: whole } = checkFix(files, file.layout?.paths ?? []);
    if (whole.length > 0) return refuse(committed, 'Mechanic', whole);
    if (text.length > MAX_REVIEW_DIFF) return refuse(committed, 'Mechanic', ['The diff is too long to be reviewed.']);

    const { reasons: leaks, unanswered } = await scanRepair(file.flight, treeOf(file), files);
    if (unanswered.length > 0) log('mechanic', 'secrets-scan-unavailable', { flight: id, attempt: file.repairs.length, paths: unanswered });
    // Our own patterns did not know this secret, so the patch that was kept for a person holds it.
    if (leaks.length > 0) return refuse(noteRepair(committed, { patch: '' }), 'Mechanic', leaks);
    const scanned = noteRepair(committed, { secretsScan: unanswered.length > 0 ? 'not checked' : 'clean' });
    // The Reviewer needs the pull request's own diff to see whether the repair undoes it.
    return go(scanned, 'proof', { commit, diff: text, prDiff: clip(pullRequest.text, MAX_PR_DIFF) });
  }

  return { order, repair, guard };
}
