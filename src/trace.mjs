import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { InMemoryTraceSink } from '@future-agi/omega-core';
import { appendLine } from './files.mjs';

// How much of the shift Omega can read back.
const MAX_EVENTS = 5000;
// A field that is allowed may still hold somebody's text, so each has to have the form of what it should be.
const KIND = /^[a-z][a-z\d_]*(?:\.[a-z\d_]+)*$/;
const ID = /^[\w-]{1,64}$/;
const NAME = /^[a-z][a-z\d-]{0,63}$/;
const ERROR_CLASS = /^[A-Z][A-Za-z\d]{0,63}$/;
const STATUSES = new Set(['succeeded', 'failed', 'waiting']);
const OPENS = new Set(['started', 'requested']);
const CLOSES = new Set(['finished', 'failed', 'responded']);

const inForm = (form, value) => (typeof value === 'string' && form.test(value) ? value : undefined);
const countOf = (value) => (Number.isFinite(value) && value >= 0 ? value : undefined);

function statusOf(kind, { ok, status, errorHandled }) {
  if (ok === false || errorHandled !== undefined || kind.endsWith('.failed')) return 'failed';
  if (ok === true) return 'succeeded';
  return STATUSES.has(status) ? status : undefined;
}

function tokensOf({ usage }) {
  const [input, output] = [countOf(usage?.inputTokens), countOf(usage?.outputTokens)];
  return input === undefined && output === undefined ? undefined : { input, output };
}

/** Everything of an event that anyone may read. Whatever is not named here is dropped. */
function publicPart({ kind, timestamp, traceId, data }, { flight, durationMs }) {
  return {
    at: new Date(timestamp).toISOString(),
    kind: inForm(KIND, kind),
    trace: inForm(ID, traceId),
    flight,
    workflow: inForm(NAME, data.workflowId),
    step: inForm(NAME, data.nodeId),
    agent: inForm(NAME, data.agentId),
    tool: inForm(NAME, kind.startsWith('tool.') ? data.name : data.toolName),
    status: statusOf(kind, data),
    durationMs,
    tokens: tokensOf(data),
    error: inForm(ERROR_CLASS, data.errorClass),
  };
}

/** Omega gives most events no duration, so it is the time since the event that opened the same span. */
function createStopwatch() {
  const open = new Map();
  return function measure({ kind, timestamp, runId, data }) {
    const end = kind.lastIndexOf('.');
    const verb = kind.slice(end + 1);
    const span = `${runId} ${kind.slice(0, end)} ${data.nodeId ?? ''}`;
    const at = Date.parse(timestamp);
    if (OPENS.has(verb)) open.set(span, at);
    if (!CLOSES.has(verb)) return undefined;
    const durationMs = countOf(at - open.get(span));
    open.delete(span);
    return durationMs;
  };
}

/** A process that was killed can leave half a line, which must not swallow the next one. */
const isCutOff = (path) => existsSync(path) && !/(?:^|\n)$/.test(readFileSync(path, 'utf8').slice(-1));

/**
 * Omega's trace of one shift, in `<runId>-trace.jsonl`. Resolves a flight's id, or none for the Announcer, to the
 * `TraceSink` of its workflow. The file gets the public part of each event; the events themselves stay in memory for `list`.
 */
export function createTrace({ dir, runId, scrub, log, maxEvents = MAX_EVENTS }) {
  const path = join(dir, `${runId}-trace.jsonl`);
  const memory = new InMemoryTraceSink({ maxEvents });
  let isChecked = false;
  let isLost = false;

  function append(line) {
    if (!isChecked && isCutOff(path)) appendLine(path, '');
    isChecked = true;
    appendLine(path, line);
  }

  return function traceOf(flight) {
    const measure = createStopwatch();
    return {
      record(event) {
        memory.record(event);
        try {
          append(JSON.stringify(scrub(publicPart(event, { flight, durationMs: measure(event) }))));
        } catch (error) {
          // Omega would fail the flight.
          if (!isLost) log('tower', 'trace-lost', { error });
          isLost = true;
        }
      },
      list: (traceId) => memory.list(traceId),
    };
  };
}
