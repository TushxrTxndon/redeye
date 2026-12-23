import { refusalsOf } from './acts.mjs';

// What the short forms of the report say about a night. The comic and the board count with the same functions, so they cannot differ.

const times = (number) => (number === 1 ? 'once' : `${number} times`);

/** The restarts that the log shows, in one sentence, or ''. */
function crashText(moments) {
  const restarts = moments.filter(({ trouble }) => trouble === 'restart');
  if (restarts.length === 0) return '';
  if (restarts.every(({ kill }) => kill)) return `The power was cut ${times(restarts.length)}, as planned. Redeye came back.`;
  return `Redeye stopped ${times(restarts.length)} and started again.`;
}

/** The first refusal by SonarQube that has its numbers in the record, or ''. */
function exampleOf(troubles) {
  const known = troubles.find(({ text }) => /SonarQube refused it: \d/.test(text));
  return known ? `${known.mark}: ${/SonarQube refused it: .*?(?:\. |\.?$)/.exec(known.text)[0].trim()}` : '';
}

/** The night in numbers and short sentences. A sentence that has nothing to say is ''. */
export function factsOf({ counts, flights, reviews, questions, undecided, moments, troubles }) {
  const { refused, text } = refusalsOf(flights);
  return {
    red: counts.red,
    held: counts.held,
    undecided: undecided.reduce((sum, group) => sum + group.flights.length, 0),
    repaired: counts.repaired,
    drafts: reviews.length,
    grounded: flights.filter(({ isNewest, place }) => isNewest && place === 'apron').length,
    needs: counts.needs - reviews.length,
    questions: questions.map(({ title, flights: { length } }) => ({ title, size: length })),
    refused: refused.length,
    refusal: text,
    crash: crashText(moments),
    example: exampleOf(troubles),
    troubles: troubles.length,
  };
}
