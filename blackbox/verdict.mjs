export const CONFIRMED = 'confirmed';
export const CONTRADICTED = 'contradicted';
export const NOT_CHECKED = 'not checked';
export const VERDICTS = [CONFIRMED, CONTRADICTED, NOT_CHECKED];

/** What was read, or why it could not be read. Every fact a check gets is one of these two. */
export const read = (data, complete = true) => ({ ok: true, data, complete });
export const unread = (why) => ({ ok: false, why });

/** The three ways a check can end. */
export function check(id, title) {
  const end = (verdict) => (evidence) => ({ id, title, verdict, evidence });
  return { confirmed: end(CONFIRMED), contradicted: end(CONTRADICTED), notChecked: end(NOT_CHECKED) };
}
