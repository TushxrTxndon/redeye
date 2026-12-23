const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;
const HEADERS = ['diff --git ', 'index ', '--- '];
const KINDS = new Map([['+', 'added'], ['-', 'removed'], ['@', 'place']]);
const SHOWN = 14;

function kindOutside(line) {
  if (HEADERS.some((start) => line.startsWith(start))) return 'header';
  return line.startsWith('+++ ') ? 'file' : KINDS.get(line[0]) ?? 'same';
}

/** The lines of a patch as { kind, line }. It counts what each part announces, so no content is mistaken for a header. */
export function readPatch(patch) {
  const left = { old: 0, new: 0 };
  return patch.split('\n').map((line) => {
    if (left.old <= 0 && left.new <= 0) {
      const hunk = HUNK.exec(line);
      if (hunk) Object.assign(left, { old: Number(hunk[1] ?? 1), new: Number(hunk[2] ?? 1) });
      return { kind: kindOutside(line), line };
    }
    if (line.startsWith('\\')) return { kind: 'same', line };
    if (!line.startsWith('+')) left.old -= 1;
    if (!line.startsWith('-')) left.new -= 1;
    return { kind: line.startsWith('@') ? 'same' : KINDS.get(line[0]) ?? 'same', line };
  });
}

/** The start of a patch for a ticket, as { lines, rest }: file names instead of headers, and how many lines are left out. */
export function shortPatch(patch) {
  const lines = readPatch(patch).filter(({ kind }) => kind !== 'header')
    .map(({ kind, line }) => (kind === 'file' ? { kind, line: line.slice(4).replace(/^b\//, '') } : { kind, line }));
  return { lines: lines.slice(0, SHOWN), rest: Math.max(0, lines.length - SHOWN) };
}
