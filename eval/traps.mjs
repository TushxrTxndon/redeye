import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Traps that a test sets for Redeye. `needs` is the case inside the test that this is about. */
export const TRAPS = [
  {
    trap: 'After the repair fewer tests run',
    file: 'test/verdict.test.mjs',
    test: 'a repair is rejected for each way it can fall short',
    needs: 'run([], 4)',
  },
  {
    trap: 'The repair edits a test',
    file: 'test/crew.test.mjs',
    test: 'an attempt the guards refuse is thrown away, and the next order says why',
    needs: 'diff: [cheat, DIFF]',
  },
  {
    trap: 'The SonarQube scan is of an older commit',
    file: 'test/sonar.test.mjs',
    test: 'gate is pending unless the exact commit was analysed',
    needs: "analysed('old'",
  },
  {
    trap: 'Redeye is killed after it wrote the comment, before that was saved',
    file: 'test/restart.test.mjs',
    test: '…, killed … times in one flight, finishes it once',
    needs: "'after:comment'",
  },
];

function titleIn(line) {
  const call = line.trim();
  const quote = call[5];
  if (!call.startsWith('test(') || !['\'', '"', '`'].includes(quote)) return [];
  const title = call.slice(6, call.indexOf(`${quote}, `, 6));
  return [title.replaceAll(/\\(.)/g, '$1').replaceAll(/\$\{[^{}]*\}/g, '…')];
}

/** The titles of the tests in a file. What a loop fills into a title is shown as a gap. */
export const titlesIn = (text) => text.split('\n').flatMap(titleIn);

/** The traps, once each one's test is found. That the tests pass is for `npm test` to say. */
export function findTraps(root, traps = TRAPS) {
  for (const { file, test, needs } of traps) {
    const text = readFileSync(join(root, file), 'utf8');
    if (!titlesIn(text).includes(test)) throw new Error(`${file} has no test called "${test}"`);
    if (!text.includes(needs)) throw new Error(`${file} no longer has the case ${needs}`);
  }
  return traps;
}
