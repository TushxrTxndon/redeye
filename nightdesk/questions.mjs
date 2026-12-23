import { decide, needsYou, newestOf } from '../src/decisions.mjs';
import { isTestPath } from '../src/guards.mjs';
import { conditionWords, coverageWords } from './sonar.mjs';
import { clip, count, isRecord, listOf, sentence } from './text.mjs';
import { brokenOf } from './words.mjs';

// The pull requests that need a person, as the few questions that they come down to.

// What src/sandbox.mjs calls the checkout. A reader knows its files without it.
const CHECKOUT = '/deps/work/';
// The formatters, in the order in which they have to run: black has the last word on the lines that isort moves.
const FORMATTERS = ['isort', 'black'];
// Names of files come from strangers and end up in a command that people copy, so only these letters may stand in one.
const PLAIN_PATH = /^(?!-)[\w./-]+$/;
const PLAIN_REPO = /^[\w-]+\/[\w.-]+$/;

/** The findings of linters among the failures. recipes/checks.py names them like this: `lint.black > tests/test_parser.py`. */
function lintOf(failures) {
  return failures.flatMap((name) => {
    const [, tool, path] = /^lint\.([\w-]+) > (.+)$/s.exec(name) ?? [];
    return tool ? [{ tool, path }] : [];
  });
}

const isLayout = ({ tool, path }) => FORMATTERS.includes(tool) && isTestPath(path);
export const isCoverage = ({ metric }) => String(metric).endsWith('coverage');
const findingWords = ({ tool, path }) => `${tool} in ${clip(path, 100)}`;

/** The conditions that the last asked gate refused a repair for. A later gate takes the place of the one before it. */
function refusedFor(repairs) {
  const gate = repairs.findLast((repair) => isRecord(repair.gate))?.gate;
  return gate?.state === 'failed' ? listOf(gate.conditions).filter(isRecord) : [];
}

/** What is known of a case, for the rules below. */
function factsOf(result) {
  const failures = listOf(result.failures).map(String);
  const repairs = listOf(result.repairs).filter(isRecord);
  return { result, repairs, conditions: refusedFor(repairs), tests: failures.filter((name) => !name.startsWith('lint.')), lint: lintOf(failures) };
}

function untestedCase({ result, repairs, conditions }) {
  const wasRed = result.verdict === 'gate' || listOf(result.failedChecks).some((name) => /sonar/i.test(name));
  const last = repairs.at(-1);
  return {
    said: [sentence(coverageWords(conditions.find(isCoverage))), wasRed && 'SonarQube was red before the repair too.'].filter(Boolean).join(' '),
    also: [
      ...conditions.filter((condition) => !isCoverage(condition)).map(conditionWords),
      ...(last.refusedBy && !isRecord(last.gate) ? [`the ${clip(last.refusedBy, 40)} refused the last repair`] : []),
    ],
  };
}

/** The line of code and the message of Python in the output of a run that broke off, or '' when there is none. */
function messageIn(why) {
  const lines = String(why ?? '').replaceAll(CHECKOUT, '').split('\n').map((line) => line.replace(/^E\s+/, '').trim());
  const at = lines.findLastIndex((line) => /\w(?:Error|Exception): /.test(line));
  if (at === -1) return '';
  // The output stands in brackets in the record, and the last one is not part of the message.
  const message = lines[at].includes('(') ? lines[at] : lines[at].replace(/\)\.?$/, '');
  const place = lines.slice(0, at).findLast((line) => line.startsWith('File "'));
  return sentence(clip([place, message].filter(Boolean).join(': ')));
}

const pathsOf = (findings) => [...new Set(findings.map(({ path }) => path))];

/** Whether the record shows that the branch of this pull request is in `repo`. gh would push to a fork, or not at all. */
function isOurs({ number, url, isCrossRepository }, repo) {
  if (isCrossRepository || !Number.isSafeInteger(number) || number < 1) return false;
  if (typeof repo !== 'string' || !PLAIN_REPO.test(repo)) return false;
  return String(url).toLowerCase() === `https://github.com/${repo}/pull/${number}`.toLowerCase();
}

/** The one line that formats the test files, or null when anything in it could be more than a name. */
function commandFor(result, findings, repo) {
  const isPlain = findings.every(({ path }) => PLAIN_PATH.test(path) && !path.includes('..'));
  if (!isPlain || !isOurs(result, repo)) return null;
  const formats = FORMATTERS.map((tool) => [tool, ...pathsOf(findings.filter((finding) => finding.tool === tool))]).filter(({ length }) => length > 1);
  return [
    `gh pr checkout ${result.number} --repo ${repo}`, ...formats.map((words) => words.join(' ')), 'git commit -am "Format the tests"', 'git push',
  ].join(' && ');
}

function layoutCase({ result, lint }, repo) {
  const findings = lint.filter(isLayout);
  return { paths: pathsOf(findings), command: commandFor(result, findings, repo), also: lint.filter((finding) => !isLayout(finding)).map(findingWords) };
}

// In the order of the rules: a case goes to the first question that fits, and names what else is wrong with it.
const QUESTIONS = [
  {
    kind: 'untested', title: 'Who writes the missing test?', fits: ({ conditions }) => conditions.some(isCoverage), tell: untestedCase,
    text: 'The repair passed the tests we have. SonarQube wants more of the new lines tested, and Redeye may not write tests.',
  },
  {
    kind: 'unreadable', title: 'This does not even start', fits: ({ result }) => result.verdict === 'cannot-run', tell: ({ result }) => ({ said: messageIn(result.why) }),
    text: 'The tests could not be run. Begin with the message.',
  },
  {
    kind: 'disagree', title: 'Who is right, the new code or the old test?', fits: ({ tests }) => tests.length > 0,
    tell: ({ tests, lint }) => ({ said: brokenOf({ failures: tests }), also: lint.map(findingWords) }),
    text: 'The change breaks tests that describe how it works today. Redeye does not pick a side. Ask the author.',
  },
  {
    kind: 'layout', title: 'Format these test files?', fits: ({ lint }) => lint.some(isLayout), tell: layoutCase,
    text: 'Redeye may not touch tests, so it left them. One command each.',
  },
  { kind: 'other', title: 'Have a look', fits: () => true, tell: () => ({}), text: 'Redeye has no repair to show.' },
];

/** Whether a flight waits for an answer. A draft waits for a review, which is not a question. */
const isCase = (result) => decide({ shift: {}, results: [result] }).actions.some((action) => needsYou(action) && action.label !== 'Review');

/**
 * The flights that need a person as questions, the biggest first. `said` is what the record says of a flight in one line, `also`
 * what else is wrong with it, and `result` its record. `command` is null when there is none that is safe to copy.
 */
export function questionsOf(results, { repo }) {
  const cases = newestOf(results).filter(isCase).map(factsOf);
  const groups = Map.groupBy(cases, (facts) => QUESTIONS.find(({ fits }) => fits(facts)));
  return QUESTIONS.filter((question) => groups.has(question)).map((question) => ({
    kind: question.kind, title: question.title, text: question.text,
    flights: groups.get(question).map((facts) => ({
      number: facts.result.number ?? null, said: '', also: [], paths: [], command: null, ...question.tell(facts, repo), result: facts.result,
    })),
  })).toSorted((a, b) => b.flights.length - a.flights.length);
}

/** Who comes down to the questions: `asked` of the `red` pull requests, when `isRest` says that nobody else is left over. */
function whoComes({ red }, asked, isRest) {
  if (asked === red) return red === 1 ? 'It comes' : 'They come';
  if (!isRest) return asked === 1 ? '1 needs you and comes' : `${asked} need you and come`;
  return asked === 1 ? 'The other one comes' : `The other ${asked} come`;
}

/** The line under the headline. */
export function sublineOf(counts, questions) {
  const asked = questions.reduce((sum, { flights }) => sum + flights.length, 0);
  const isRest = counts.held + counts.repaired + asked === counts.red;
  const rest = asked === 0 ? 'Nobody has to get up.' : `${whoComes(counts, asked, isRest)} down to ${count(questions.length, 'question')}.`;
  return [counts.repaired > 0 && `${counts.repaired} repaired.`, rest].filter(Boolean).join(' ');
}
