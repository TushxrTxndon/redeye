import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { defineWorkflow, toolStep, workflowEdge } from '@future-agi/omega-core';
import { groundStops, isTrueOf, newestOf } from './decisions.mjs';
import { answerStep, outputIn, runDurably, textAgent } from './durable.mjs';
import { announcement, ANNOUNCER, oneLine, readObject } from './orders.mjs';

const MAX_HEADLINE = 140;
const MAX_WORDS = 90;
const MAX_LISTED = 50;
const STATUSES = ['landed', 'cleared', 'holding', 'turbulence', 'diverted', 'rebooked'];
const SILENCE = { headline: null, handover: null };

const NUMBER = /\p{N}+(?:[.,]\p{N}+)*/gu;
const WORDS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty',
];
const LARGE = { dozen: 12, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000 };
const SPELLED = new Map([...WORDS.map((word, value) => [word, String(value)]), ...Object.entries(LARGE).map(([word, value]) => [word, String(value)])]);

/** Every number in a text, spelled ones too, or a model could get round the check with a word. */
function numbersIn(text) {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  return [...(text.match(NUMBER) ?? []), ...words.flatMap((word) => SPELLED.get(word) ?? [])];
}

/** All that the Announcer gets to know. The texts are cut without a note, whose number would then count as a fact. */
export function countFacts(results) {
  const newest = newestOf(results);
  return {
    flights: newest.length,
    statuses: Object.fromEntries(STATUSES.map((status) => [status, newest.filter((result) => result.status === status).length])),
    groundStops: groundStops(newest).map(({ cause, flights }) => ({ heldFlights: flights.length, cause: oneLine(cause, 240) })),
    pullRequests: newest.slice(0, MAX_LISTED).map(({ number, status, title, why }) => ({
      number, status, title: oneLine(title, 120), why: oneLine(why, 240),
    })),
  };
}

/** Keeps each text of the answer only if it is short enough, every number in it is a fact and it claims no success that was none. */
export function readAnnouncement(answer, facts) {
  const said = readObject(answer, ['headline', 'handover']);
  if (typeof said?.headline !== 'string' || typeof said.handover !== 'string') return SILENCE;
  const known = new Set(numbersIn(JSON.stringify(facts)));
  const checked = (text, fits) => {
    const line = oneLine(text);
    const isKept = line !== '' && fits(line) && isTrueOf(line, facts.statuses) && numbersIn(line).every((number) => known.has(number));
    return isKept ? line : null;
  };
  return {
    headline: checked(said.headline, (line) => [...line].length <= MAX_HEADLINE),
    handover: checked(said.handover, (line) => line.split(' ').length <= MAX_WORDS),
  };
}

/** Resolves to the words for the end of a shift; each is null when the Announcer had none that can be trusted. */
export function createAnnouncer({ shiftDir, thinker, log, trace }) {
  const announcer = textAgent('announcer', 'Announcer', ANNOUNCER, thinker);

  const steps = {
    'announcer-facts': {
      description: 'Writes down the counted facts of the shift',
      work: ({ facts }) => ({ facts, request: announcement(facts) }),
    },
    'announcer-check': {
      description: 'Refuses a text with a number or a success that is not a fact',
      work({ facts, answer }) {
        const words = readAnnouncement(answer, facts);
        log('announcer', 'announced', { headline: words.headline !== null, handover: words.handover !== null });
        return words;
      },
    },
  };

  const describe = ({ tools, trouble }) => defineWorkflow({
    id: 'announcement',
    name: 'Redeye announcement',
    steps: [
      toolStep('announcer-facts', tools['announcer-facts']),
      answerStep(announcer, { inputFrom: 'nodes.announcer-facts.content.request', trouble, log, optional: true }),
      toolStep('announcer-check', tools['announcer-check'], {
        arguments: { facts: '{{nodes.announcer-facts.content.facts}}', answer: '{{nodes.announcer.content}}' },
      }),
    ],
    edges: [workflowEdge('announcer-facts', 'announcer'), workflowEdge('announcer', 'announcer-check')],
  }).workflow;

  return async function announce(results) {
    const facts = countFacts(results);
    // `once` may pick up another flight after it was killed here, and the words about fewer flights are then no use.
    const runId = `announcement-${createHash('sha256').update(JSON.stringify(facts)).digest('hex').slice(0, 12)}`;
    try {
      const done = await runDurably({
        dir: join(shiftDir, runId), runId, thinker, agents: [announcer], steps, describe, input: { facts }, trace,
      });
      return outputIn(done, (content) => content?.handover !== undefined) ?? SILENCE;
    } catch (error) {
      log('announcer', 'failed', { error });
      return SILENCE;
    }
  };
}
