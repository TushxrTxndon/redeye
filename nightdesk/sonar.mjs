import { clip, count, isRecord, listOf, sentence } from './text.mjs';
import { gateWord } from './words.mjs';

// SonarQube in plain words. The record holds its verdict as fields and, inside a reason, as text; both are told alike.

const LONGEST = 3000;
const MOST_FINDINGS = 3;
const REFUSED = 'SonarQube refused it';
// As src/orders.mjs writes a condition and a finding.
const CONDITION = /\b([a-z][a-z_]{0,79}) is ([\w-]{1,40}(?:\.\d{1,20})?), the threshold is ([\w-]{1,40}(?:\.\d{1,20})?)/g;
const FINDING = /(?<=^|[,:;.\d] )([^\s,;:]{1,200})(?::(\d{1,7}))? ([A-Za-z][\w-]{0,40}:[\w.-]{1,80}): /g;
const INTRO = /The SonarQube gate (?:fails too|failed|fails)[.:]/;
const INTRO_AT_END = /(?:Refused: )?The SonarQube gate (?:fails too|failed|fails)[.:] ?$/;
const MORE = / and (\d{1,6}) more\.?$/;

const RATINGS = new Map([
  ['security_rating', 'security'], ['reliability_rating', 'reliability'], ['maintainability_rating', 'maintainability'], ['sqale_rating', 'maintainability'],
]);
const SHARES = new Map([
  ['coverage', { of: 'lines', are: 'tested', bound: 'LT' }],
  ['line_coverage', { of: 'lines', are: 'tested', bound: 'LT' }],
  ['duplicated_lines_density', { of: 'lines', are: 'duplicated', bound: 'GT' }],
  ['security_hotspots_reviewed', { of: 'security hotspots', are: 'reviewed', bound: 'LT' }],
]);
const AMOUNTS = new Map([
  ['violations', 'issue'], ['blocker_violations', 'blocking issue'], ['critical_violations', 'critical issue'], ['major_violations', 'major issue'],
  ['minor_violations', 'minor issue'], ['bugs', 'bug'], ['code_smells', 'code smell'], ['security_hotspots', 'security hotspot'],
]);

const asRecorded = ({ metric, actual, threshold }) =>
  `${clip(metric, 80) || 'a condition'} is ${clip(actual, 40) || 'unknown'}, the threshold is ${clip(threshold, 40) || 'unknown'}`;

const numberIn = (value) => (/^\d{1,15}(?:\.\d{1,20})?$/.test(clip(value, 40)) ? Number(value) : Number.NaN);

/** Two decimals are enough, unless they would make a missed threshold look met. */
function short(value, threshold) {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded === threshold ? value : rounded);
}

function ratingWords(what, { code, actual, threshold }) {
  const [is, least] = [actual, threshold].map((value) => 'ABCDE'[value - 1]);
  if (!is || !least) return null;
  return `${code} has a ${what} rating of ${is} and ${least === 'A' ? 'A' : `at least ${least}`} is required`;
}

function shareWords({ of, are, bound }, { fresh, actual, threshold }) {
  const limit = bound === 'LT' ? `${threshold}% are required` : `at most ${threshold}% are allowed`;
  return `${short(actual, threshold)}% of the ${fresh}${of} are ${are} and ${limit}`;
}

function amountWords(noun, { code, actual, threshold }) {
  const limit = threshold === 0 ? 'none is allowed' : `at most ${threshold} ${threshold === 1 ? 'is' : 'are'} allowed`;
  return `${code} has ${count(actual, noun)} and ${limit}`;
}

/** The sentence for a usual metric, or null for one that is new here or is compared the other way round. */
function knownWords(condition) {
  const metric = clip(condition.metric, 80);
  const key = metric.replace(/^new_/, '').replace(/^software_quality_/, '');
  const [actual, threshold] = [numberIn(condition.actual), numberIn(condition.threshold)];
  if (Number.isNaN(actual) || Number.isNaN(threshold)) return null;
  const isNew = metric.startsWith('new_');
  const facts = { code: isNew ? 'the new code' : 'the code', fresh: isNew ? 'new ' : '', actual, threshold };
  const isBound = (bound) => !condition.comparator || condition.comparator === bound;
  if (RATINGS.has(key) && isBound('GT')) return ratingWords(RATINGS.get(key), facts);
  if (SHARES.has(key) && isBound(SHARES.get(key).bound)) return shareWords(SHARES.get(key), facts);
  return AMOUNTS.has(key) && isBound('GT') ? amountWords(AMOUNTS.get(key), facts) : null;
}

export const conditionWords = (condition) => knownWords(condition) ?? asRecorded(condition);

/** A refused share of tested lines in few words. */
export function coverageWords(condition) {
  const [actual, threshold] = [numberIn(condition.actual), numberIn(condition.threshold)];
  const share = Number.isNaN(actual) ? 'The tested share is not recorded' : `${short(actual, threshold)}% tested`;
  const limit = Number.isNaN(threshold) ? 'the limit is not recorded' : `${threshold}% needed`;
  return `${share}, ${limit}`;
}

const withoutComma = (text) => (text.endsWith(',') ? text.slice(0, -1) : text);

/** The findings in a text. The message of each goes on until the next one begins. */
function findingsIn(body, matches) {
  return matches.map((match, index) => {
    const [whole, path, line, rule] = match;
    const message = withoutComma(body.slice(match.index + whole.length, matches[index + 1]?.index).trim());
    return `${path}${line ? `, line ${line}` : ''}: ${rule}, ${message}`;
  });
}

/** What SonarQube said within a text, and what stands around it. */
function readText(text, isKnown) {
  const said = clip(text, LONGEST);
  const tail = MORE.exec(said);
  const body = tail ? said.slice(0, tail.index) : said;
  const isSonar = isKnown || INTRO.test(body) || body.search(CONDITION) >= 0;
  const found = isSonar ? [...body.matchAll(FINDING)] : [];
  const end = found[0]?.index ?? body.length;
  const conditions = [...body.slice(0, end).matchAll(CONDITION)];
  if (conditions.length + found.length === 0) return { before: said, conditions: [], findings: [], more: 0, after: '' };
  const start = conditions[0]?.index ?? end;
  const left = body.slice(start, end).replaceAll(CONDITION, '').split(/[\s,;]+/).filter((word) => /\w/.test(word));
  return {
    before: body.slice(0, start).replace(INTRO_AT_END, '').trim(),
    conditions: conditions.map(([, metric, actual, threshold]) => conditionWords({ metric, actual, threshold })),
    findings: findingsIn(body, found),
    more: Number(tail?.[1] ?? 0),
    after: left.join(' '),
  };
}

const hasVerdict = ({ conditions, findings }) => conditions.length + findings.length > 0;

function tell({ before, conditions, findings, more, after }) {
  const left = more + Math.max(0, findings.length - MOST_FINDINGS);
  const rest = left > 0 ? [`and ${left} more`] : [];
  const parts = findings.length > 0 ? conditions : [...conditions, ...rest];
  const verdict = sentence(parts.length > 0 ? `${REFUSED}: ${parts.join('; ')}` : REFUSED);
  return {
    text: [before.endsWith(':') ? before : sentence(before), verdict, sentence(after)].filter(Boolean).join(' '),
    findings: findings.length > 0 ? [...findings.slice(0, MOST_FINDINGS), ...rest] : [],
  };
}

/** A text of the record as { text, findings }: the conditions of SonarQube as a sentence, its findings as a short list. */
export function tellSonar(text) {
  const read = readText(text, false);
  return hasVerdict(read) ? tell(read) : { text: read.before, findings: [] };
}

/** The same for the reasons of a refusal, where each condition and each finding is a reason of its own. */
export function tellReasons(reasons) {
  const all = listOf(reasons).map((reason) => clip(reason, LONGEST));
  const isKnown = all.some((reason) => INTRO.test(reason));
  const read = all.map((reason) => readText(reason, isKnown));
  const verdicts = read.filter(hasVerdict);
  if (verdicts.length === 0) return { reasons: all, findings: [], isSonar: false };
  const joined = (key) => verdicts.map((verdict) => verdict[key]).filter(Boolean).join(' ');
  const { text, findings } = tell({
    before: joined('before'), after: joined('after'), more: verdicts.reduce((sum, { more }) => sum + more, 0),
    conditions: verdicts.flatMap(({ conditions }) => conditions), findings: verdicts.flatMap((verdict) => verdict.findings),
  });
  const others = all.filter((reason, index) => !hasVerdict(read[index]) && !INTRO_AT_END.test(reason));
  return { reasons: [text, ...others], findings, isSonar: true };
}

/** For a place with room for one line only. */
export const inOneLine = ({ text, findings }) => [text, findings.length > 0 && sentence(findings.join('; '))].filter(Boolean).join(' ');

/** The gate of a flight: `text` in plain words, `record` as it was written down. */
export function tellGate(gate) {
  if (!isRecord(gate)) return { passed: false, ran: false, text: 'It was not asked: no fix PR got that far.', record: '' };
  const conditions = listOf(gate.conditions).filter(isRecord);
  const verdict = gate.state === 'failed' ? REFUSED : `The SonarQube gate ${gateWord(gate.state)}`;
  const words = conditions.map(conditionWords).join('; ');
  return {
    passed: gate.state === 'passed',
    ran: true,
    text: sentence(words ? `${verdict}: ${words}` : verdict),
    record: conditions.length > 0 ? sentence(conditions.map(asRecorded).join('; ')) : '',
  };
}
