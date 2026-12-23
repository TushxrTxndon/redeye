import { span } from './replay.mjs';
import { count } from './text.mjs';

const ENOUGH = 3; // with fewer there is hardly anything to compare
const MOST_SHOWN = 5;
const WORTH_TELLING_MS = 60_000;

/** The one item with the highest value, or null when there are too few to compare or two share the first place. */
function first(items, valueOf, least = ENOUGH) {
  const known = items.filter((item) => Number.isFinite(valueOf(item))).toSorted((a, b) => valueOf(b) - valueOf(a));
  if (known.length === 0 || known.length < least) return null;
  return known.length === 1 || valueOf(known[0]) > valueOf(known[1]) ? known[0] : null;
}

function smallest(repaired) {
  const flight = first(repaired, ({ ticket }) => (ticket.lines > 0 ? -ticket.lines : Number.NaN));
  return flight && { flight, value: count(flight.ticket.lines, 'line'), title: 'Smallest repair', text: 'Hand luggage only.' };
}

function fastest(repaired) {
  const flight = first(repaired, ({ ticket }) => (ticket.seconds > 0 ? -ticket.seconds : Number.NaN));
  return flight && { flight, value: span(flight.ticket.seconds * 1000), title: 'Fastest repair', text: "Tirion's working time, all attempts together." };
}

function mostAttempts(flights) {
  const flight = first(flights.filter(({ ticket }) => ticket.attempts > 0), ({ ticket }) => ticket.attempts);
  if (!flight || flight.ticket.attempts < 2) return null;
  return { flight, value: count(flight.ticket.attempts, 'attempt'), title: 'Most go-arounds', text: 'A refused repair does not land. It goes round and tries again.' };
}

/** How long each flight waited from its booking until somebody began to work on it. */
function longestWait(flights, moments) {
  const waits = flights.map((flight) => {
    const own = moments.filter((moment) => moment.flight === flight.id);
    const booked = own.find(({ place }) => place === 'approach');
    const begun = own.find(({ place }) => place === 'work');
    return { flight, wait: booked && begun ? begun.at - booked.at : Number.NaN };
  });
  const longest = first(waits, ({ wait }) => wait);
  if (!longest || longest.wait < WORTH_TELLING_MS) return null;
  return { flight: longest.flight, value: span(longest.wait), title: 'Longest wait', text: 'From the booking until the first test run.' };
}

function widestCause(stops) {
  const stop = first(stops, ({ size }) => size, 1);
  if (!stop || stop.size < 2 || stop.flights.length === 0) return null;
  return {
    flight: stop.flights[0], value: count(stop.size, 'flight'), title: 'Widest trouble', text: `One cause on ${stop.branch} held them all. This is the first of them.`,
  };
}

function shortestCut(flights, moments) {
  const cuts = moments.filter(({ trouble, hit }) => trouble === 'restart' && flights.some(({ id }) => id === hit));
  const cut = first(cuts, ({ back }) => -back, 2);
  return cut && {
    flight: flights.find(({ id }) => id === cut.hit), value: span(cut.back), title: 'Shortest power cut', text: 'From the last line in the log to the first one after it, with this flight in the air.',
  };
}

/** Small superlatives of a night. Each one is in the record, belongs to one flight alone, and leads to it. */
export function recordsOf({ flights, stops, moments }) {
  const repaired = flights.filter(({ place }) => place === 'gate');
  return [
    smallest(repaired), fastest(repaired), mostAttempts(flights), widestCause(stops), longestWait(flights, moments), shortestCut(flights, moments),
  ].filter(Boolean).slice(0, MOST_SHOWN);
}
