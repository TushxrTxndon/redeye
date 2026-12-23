export const START = '<!-- night:start -->';
export const END = '<!-- night:end -->';

/** Where `marker` stands in the text, if it is there exactly once. */
function onlyPlaceOf(text, marker) {
  const at = text.indexOf(marker);
  if (at === -1) throw new Error(`the marker ${marker} is missing`);
  if (text.includes(marker, at + marker.length)) throw new Error(`the marker ${marker} is there more than once`);
  return at;
}

/** `text` with `section` between the two markers and every other character as it was. Throws when the markers are not usable. */
export function putBetween(text, section) {
  const from = onlyPlaceOf(text, START) + START.length;
  const to = onlyPlaceOf(text, END);
  if (to < from) throw new Error(`the marker ${END} stands before ${START}`);
  const [lineEnd] = /\r?\n/.exec(text.slice(from)) ?? /\r?\n/.exec(text) ?? ['\n'];
  return text.slice(0, from) + ['', '', ...section.split('\n'), '', ''].join(lineEnd) + text.slice(to);
}
