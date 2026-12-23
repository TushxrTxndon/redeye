import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, main } from '../nightdesk/index.mjs';
import { readNights, SAMPLE_MARK } from '../nightdesk/nights.mjs';
import { describeNight } from '../nightdesk/report.mjs';
import { fourRuns } from '../nightdesk/runs.mjs';
import { checkDiff, isTestPath, parseDiff } from '../src/guards.mjs';
import { makeSampleNights, SHAPE, SHAPE_ID, writeArrowShape } from './fixtures/sample-nights.mjs';

let root;
let runs;
let site;
let busy; // the run id of the night that was killed and restarted

const read = (...path) => readFileSync(join(...path), 'utf8');
const dataOf = (page) => JSON.parse(/<script type="application\/json" id="night">(.*?)<\/script>/s.exec(page)[1]);
const sectionOf = (page, id) => page.split('<section ').find((part) => new RegExp(`<h[23] id="${id}"`).test(part)) ?? '';

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'night desk '));
  runs = await makeSampleNights(root);
  site = join(root, 'site');
  buildSite({ runs, out: site });
  busy = readdirSync(runs).filter((name) => name.endsWith('-summary.json'))
    .map((name) => JSON.parse(read(runs, name)).shift)
    .find(({ restarts }) => restarts > 0).runId;
});
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

/** A site from one handmade night. */
function siteOf(t, { summary, log, files = {} }) {
  const folder = mkdtempSync(join(root, 'made '));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  const write = (name, text) => writeFileSync(join(folder, name), text);
  write('n1-summary.json', JSON.stringify(summary));
  if (log !== undefined) write('n1.jsonl', log);
  for (const [name, text] of Object.entries(files)) write(name, text);
  const warnings = [];
  const out = join(folder, 'site');
  buildSite({ runs: folder, out, warn: (text) => warnings.push(text) });
  return { page: read(out, 'index.html'), out, warnings, folder };
}

const recorded = () => JSON.parse(readFileSync(new URL('fixtures/arrow-night.json', import.meta.url), 'utf8'));

test('recorded: the front page tells the ground stop, who needs a person and the time in India', (t) => {
  const summary = recorded();
  const log = summary.results.map(({ id, status, why, finishedAt }) => JSON.stringify({ at: finishedAt, agent: 'tower', event: 'flight-done', flight: id, status, why })).join('\n');
  const { page } = siteOf(t, { summary, log: `${log}\n` });
  assert.match(page, /<h1><span>27&nbsp;red pull requests\.<\/span> <span>22&nbsp;were never at fault\.<\/span><\/h1>/);
  assert.match(page, /Ground stop.*22 flights/s);
  assert.match(sectionOf(page, 'stop'), /GitHub said:.*&#39;3\.8&#39; with architecture.*Fix it once\. Nobody needs to touch these 22\./s);
  assert.equal(sectionOf(page, 'stop').match(/<li><a href="#flight-/g).length, 22);
  assert.equal(sectionOf(page, 'flights').match(/<details class="card" id="flight-/g).length, 22);
  assert.equal(page.match(/data-needs=/g).length, 5);
  assert.doesNotMatch(page, /stable failure|did not fail on the base|checks are red on/);
  assert.match(page, /<time datetime="2026-12-22T19:58:06\.493Z">23 December 2026, 01:28 to 01:37 IST<\/time>/);
  assert.match(sectionOf(page, 'needs'), /2 tests failed, the first: test_format_relative_future\./);
  const runs = [...sectionOf(page, 'needs').matchAll(/<li data-word="[\w ]+">(\w+) <strong>([\w ]+)</g)].slice(0, 4).map(([, name, word]) => `${name} ${word}`);
  assert.deepEqual(runs, ['base passed', 'PR failed', 'again failed', 'repaired not run']);
  // The Announcer of that night said "0 repaired", which the check of today does not let through.
  assert.doesNotMatch(page, /0 repaired/);
  assert.match(sectionOf(page, 'handover'), /held on the ground.*Written by Redeye/s);
  assert.match(page, /<p class="last"><strong>Nothing was merged\.<\/strong>/);
});

test('the page says what the public record confirmed, and when it was asked', (t) => {
  const report = (extra) => JSON.stringify({
    runId: 'n1', checkedAt: '2026-12-23T02:40:00.000Z', requests: { github: 25, sonar: 2 }, counts: { confirmed: 14, contradicted: 0, 'not checked': 1 }, ...extra,
  });
  const siteWith = (text) => siteOf(t, { summary: recorded(), log: '', files: text === undefined ? {} : { 'n1-blackbox.json': text } });
  const told = (text) => sectionOf(siteWith(text).page, 'record');
  assert.ok(told(report()).includes('Checked against GitHub and SonarQube on 23 December 2026 at 08:10: 14 confirmed, 0 contradicted, 1 not checked.'));
  // A night without a landing asks SonarQube nothing, so its name is not used.
  assert.match(told(report({ requests: { github: 25, sonar: 0 } })), /Checked against GitHub on 23 December 2026 at 08:10: 14/);
  const unusable = [
    undefined, report({ requests: { github: 0, sonar: 0 } }), report({ runId: 'n2' }), report({ checkedAt: '<b>' }), report({ checkedAt: undefined }),
    report({ counts: { confirmed: '<b>', contradicted: 0, 'not checked': 0 } }), report({ counts: null }), report({ requests: null }), 'null', '{"runId"',
  ];
  for (const text of unusable) {
    assert.match(told(text), /Against GitHub and SonarQube: not checked\./, text);
    assert.doesNotMatch(told(text), /\d confirmed/);
  }
  assert.equal(siteWith('{"runId"').warnings.length, 1);
});

test('a finished watch stays on the front page when a shorter once is newer', (t) => {
  const shift = (startedAt, command, finishedAt) => ({ shift: { startedAt, command, finishedAt, polls: 1 }, results: [] });
  const later = (command, finishedAt) => ({ 'n2-summary.json': JSON.stringify(shift('2026-12-23T08:00:00Z', command, finishedAt)) });
  const summary = shift('2026-12-22T16:00:00Z', 'watch', '2026-12-22T22:30:00Z');
  const frontOf = (files) => /raw\/(n\d)-summary/.exec(siteOf(t, { summary, log: '', files }).page)[1];
  assert.equal(frontOf(later('once', '2026-12-23T08:10:00Z')), 'n1');
  assert.equal(frontOf(later('watch', '2026-12-23T14:30:00Z')), 'n2');
  assert.equal(frontOf(later('watch', null)), 'n1');
});

test('two flights of one pull request give one action, and both keep their card', (t) => {
  const results = [{ id: 'pr7-a', number: 7, status: 'rebooked' }, { id: 'pr7-b', number: 7, status: 'diverted', why: 'It is odd.' }];
  const { page } = siteOf(t, { summary: { shift: { polls: 1 }, results }, log: '' });
  assert.equal(page.match(/data-needs=/g).length, 1);
  for (const id of ['flight-pr7-a', 'flight-pr7-b']) assert.equal(page.split(` id="${id}"`).length, 2, id);
  assert.match(sectionOf(page, 'needs'), /<li id="flight-pr7-b" data-needs="Look">.*flew again.*id="flight-pr7-a"/s);
  assert.match(page, /2 flights for 1 pull request/);
});

test('see it opens the refused patch beside the rule that stopped it, as text', (t) => {
  const patch = 'diff --git a/test/a.mjs b/test/a.mjs\n@@ -1 +1 @@\n-    ok(1)\n+    </pre><script>x</script>\u202E\u0007\n';
  const refused = (extra) => ({ id: 'pr7-a', number: 7, status: 'diverted', repairs: [{ attempt: 1, state: 'completed', refusedBy: 'Mechanic', reasons: ['test/a.mjs: protected path'], patch, ...extra }] });
  const needsOf = (extra) => sectionOf(siteOf(t, { summary: { shift: { polls: 1 }, results: [refused(extra)] }, log: '' }).page, 'needs');
  const needs = needsOf({});
  assert.match(needs, /<summary>See it<\/summary>.*What Tirion wrote.*Stopped by the Mechanic.*Tried to edit the test test\/a\.mjs\..*no repair may touch tests.*In the record.*test\/a\.mjs: protected path/s);
  assert.ok(needs.includes('<span class="removed">-    ok(1)</span>'), 'the spaces of a line are kept');
  assert.ok(needs.includes('<span class="added">+    &lt;/pre&gt;&lt;script&gt;x&lt;/script&gt;[U+202E][U+0007]</span>'));
  assert.match(needsOf({ patch: '' }), /The record has no patch/);
  assert.match(needsOf({ patch: 7, reasons: ['a: looks like a credential'] }), /not kept: it held/);
  assert.match(needsOf({ patch: '', reasons: ['empty diff'] }), /nothing was changed/);
  assert.match(needsOf({ patch: `+${'x'.repeat(5999)}` }), /Only the first 6000 characters/);
});

/** What a reader sees after opening the questions and the black box: the page without its other folded parts and the data of the replay. */
function unfolded(page) {
  const folds = [];
  return page.replace(/<script type="application\/json".*?<\/script>/s, '').split(/(<details[^>]*>|<\/details>)/).filter((part) => {
    if (part.startsWith('<details')) folds.push(!/class="(?:cases|black-box)"/.test(part));
    if (part === '</details>') folds.pop();
    return !folds.includes(true);
  }).join('');
}

const SAYS = 'The old test asks for the opposite.';
const REASON = `Tirion changed nothing and says: "${SAYS}"`;
const UNCHANGED = {
  id: 'pr7-a', number: 7, status: 'diverted', why: `It broke. ${REASON}`,
  repairs: [{ attempt: 1, state: 'completed', files: 0, lines: 0, refusedBy: 'Mechanic', reasons: [REASON], patch: '' }],
};
const boxOf = (page) => /<div class="refusal">.*?<\/div>\s*<\/div>/s.exec(sectionOf(page, 'needs'))[0];

test('a repair that changed nothing gives its reason once outside the folded parts', (t) => {
  const summary = { shift: { polls: 1 }, results: [UNCHANGED] };
  const done = { at: '2026-12-22T20:00:00Z', agent: 'tower', event: 'flight-done', flight: 'pr7-a', status: 'diverted', why: UNCHANGED.why };
  for (const log of ['', `${JSON.stringify(done)}\n`]) {
    const { page } = siteOf(t, { summary, log });
    assert.equal(unfolded(page).split(SAYS).length - 1, 1);
    assert.match(unfolded(page), /Tirion changed nothing\. It says: &quot;The old test asks for the opposite\.&quot;<\/p>/);
    assert.match(sectionOf(page, 'wrong'), /Repair 1 did not count: Tirion changed nothing\.</);
    assert.match(sectionOf(page, 'replay'), /<span class="remark">[^<]*It broke\. Tirion changed nothing\.<\/span>/);
    assert.match(page, /There is no patch, because nothing was changed\./);
    assert.doesNotMatch(page, /Tried a repair|The record has no patch|second model/);
    assert.equal(boxOf(page).split(SAYS).length - 1, 1);
    if (log) assert.ok(/<ol class="log">.*?<\/ol>/s.exec(page)[0].includes(SAYS), 'the log keeps the whole reason');
  }
});

test('the record is quoted beside a rule only when it says more', (t) => {
  const boxFor = (reasons) => boxOf(siteOf(t, { summary: { shift: { polls: 1 }, results: [{ ...UNCHANGED, repairs: [{ attempt: 1, refusedBy: 'Inspector', reasons }] }] }, log: '' }).page);
  assert.doesNotMatch(boxFor(['Still failing: adds.']), /In the record/);
  assert.doesNotMatch(boxFor(['Still failing: adds.', 'No longer runs: b.']), /In the record/);
  assert.match(boxFor(['Still failing: adds.', 'No longer runs: b.', 'Newly failing: c.']), /In the record.*Newly failing: c\./s);
  assert.match(boxFor(['test/a.mjs: protected path']), /In the record.*test\/a\.mjs: protected path/s);
  assert.doesNotMatch(boxFor(['The SonarQube gate failed.', 'new_coverage is 50, the threshold is 80']), /In plain words/);
});

test('a ground stop without a cause names the checks, and what nobody could decide stands apart', (t) => {
  const held = (number, name) => ({ id: `pr${number}-a`, number, status: 'holding', failedChecks: [name] });
  const results = [held(1, 'lint'), held(2, 'unit'), held(3, 'unit'), { id: 'pr4-a', number: 4, status: 'turbulence', verdict: 'flaky' }];
  const { page } = siteOf(t, { summary: { shift: { polls: 1, baseBranch: 'main' }, results }, log: '' });
  assert.match(sectionOf(page, 'stop'), /The same checks were red on main: unit\. The record has no cause/);
  assert.match(sectionOf(page, 'stop-2'), /1 flight<.*Nobody needs to touch this one/s);
  assert.match(sectionOf(page, 'needs'), /Nothing needs you/);
  assert.match(page, /<section class="stop" data-label="Watch">.*two runs of the same commit differed.*id="flight-pr4-a"/s);
  assert.match(page, /aria-label="Not at fault 3, and 1 undecided"/);
  assert.doesNotMatch(page, /flaky/);
});

test('a recorded text that claims too much is not shown, and its recording is not played', (t) => {
  const summary = { shift: { polls: 1, headline: 'All gates green.' }, results: [{ id: 'pr1-a', number: 1, status: 'diverted' }] };
  const files = { 'n1-handover.txt': '1 draft is ready for review, all gates green.', 'n1-handover.wav': 'RIFF' };
  const { page, out } = siteOf(t, { summary, log: `${JSON.stringify({ event: 'announced', headline: true, handover: true })}\n`, files });
  assert.doesNotMatch(page, /all gates green|<audio/i);
  assert.match(sectionOf(page, 'handover'), /Waiting for you: PR 1\..*claimed something that did not happen/s);
  assert.ok(!existsSync(join(out, 'audio')));
});

test('the newest night is the front page and every night has its own', () => {
  const nights = readdirSync(join(site, 'nights'));
  assert.equal(nights.length, 2);
  const index = read(site, 'index.html');
  assert.ok(index.includes(`raw/${busy}.jsonl`));
  const other = nights.find((name) => name !== `${busy}.html`);
  assert.ok(index.includes(`href="./nights/${other}"`));
  assert.ok(read(site, 'nights', other).includes(`href="../nights/${busy}.html"`));
  assert.equal(read(site, 'raw', `${busy}.jsonl`), read(runs, `${busy}.jsonl`));
});

test('every local link and file of a page exists', () => {
  for (const name of ['index.html', ...readdirSync(join(site, 'nights')).map((file) => `nights/${file}`)]) {
    const targets = [...read(site, name).matchAll(/(?:href|src)="(\.[^"]*)"/g)].map(([, target]) => target);
    assert.ok(targets.length >= 4);
    for (const target of targets) assert.ok(existsSync(join(site, dirname(name), target)), target);
  }
});

test('every page links its icon, which loads nothing itself', () => {
  for (const name of ['index.html', ...readdirSync(join(site, 'nights')).map((file) => `nights/${file}`)]) {
    const [, icon] = /<link rel="icon" type="image\/svg\+xml" href="([^"]*)">\n<link rel="stylesheet"/.exec(read(site, name)) ?? assert.fail(`${name} has no icon`);
    assert.ok(existsSync(join(site, dirname(name), icon)), icon);
  }
  const svg = read(site, 'favicon.svg');
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 32 32">/);
  assert.doesNotMatch(svg.replace('http://www.w3.org/2000/svg', ''), /https?:|<script|<text|href/);
});

test('the same nights give the same bytes', () => {
  const again = join(root, 'again');
  buildSite({ runs, out: again });
  const files = readdirSync(site, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  assert.ok(files.length >= 9);
  for (const { parentPath, name } of files) {
    const path = join(parentPath, name);
    assert.deepEqual(readFileSync(path), readFileSync(join(again, path.slice(site.length))), name);
  }
});

test('the sections come in the order a reader needs them', () => {
  const page = read(site, 'index.html');
  const ids = [...page.matchAll(/<h2 id="([a-z]+)"/g)].map(([, id]) => id);
  assert.deepEqual(ids.filter((id) => id !== 'records'), ['theirs', 'story', 'repaired', 'needs', 'trust', 'handover', 'replay', 'wrong', 'flights', 'record', 'nights']);
  assert.deepEqual([...page.matchAll(/data-needs="(\w+)"/g)].map(([, label]) => label), ['Decide', 'Look', 'Review']);
  const wrong = sectionOf(page, 'wrong');
  assert.equal(Number(/What went wrong: (\d+)</.exec(wrong)[1]), wrong.match(/<li>/g).length);
  for (const [start, end] of [['<svg class="eyes"', '<h1>'], ['<h1>', '<time'], ['<time', '<svg class="crop'], ['<svg class="crop', 'id="controls"'], ['id="controls"', 'id="theirs"'], ['id="nights"', '<strong>Nothing was merged'], ['<strong>Nothing was merged', 'Next episode: tonight.'], ['Next episode: tonight.', 'id="tour"']]) {
    assert.ok(page.indexOf(start) < page.indexOf(end), start);
  }
});

test('each published repair says how it was checked, and a missing value is no pass', (t) => {
  const sha = 'f'.repeat(40);
  const checkedOf = (extra) => sectionOf(siteOf(t, {
    summary: { shift: { polls: 1 }, results: [{ id: 'pr1-a', number: 1, status: 'landed', repairs: [{ commit: sha, secretsScan: 'clean' }], ...extra }] }, log: '',
  }).page, 'repaired');
  const checked = checkedOf({ fix: { number: 2, sha }, ran: 1904, proofs: 2, stillRed: [] });
  assert.match(checked, /How the repair was checked<span class="hidden">, PR 1<.*Limits: not checked\..*scan: clean\..*1,904 tests passed twice.*called the change honest\..*SonarQube: not checked\..*GitHub: not checked\./s);
  assert.doesNotMatch(checkedOf({ fix: null }), /How the repair was checked|Review the fix/);
});

test('the page is complete without JavaScript', () => {
  const page = read(site, 'index.html');
  assert.match(page, /<div id="controls" hidden>/);
  assert.equal(page.match(/<tr role="row" data-flight=/g).length, 5);
  assert.equal(page.match(/<details class="card"/g).length, 5);
  assert.equal(page.match(/ id="flight-pr\d+-[a-z0-9]+"/g).length, 5);
  for (const [, target] of page.matchAll(/href="#([^"]+)"/g)) assert.equal(page.split(` id="${target}"`).length, 2, target);
  for (const word of ['Landed', 'Holding', 'Turbulence', 'Diverted']) assert.ok(page.includes(`>${word}</span>`), word);
  const lines = page.split('class="log"')[1].split('</ol>')[0].match(/<time>/g);
  assert.equal(lines.length, dataOf(page).moments.length);
});

test('what went wrong names the refusal, the red gate, the outages and the restart', () => {
  const wrong = sectionOf(read(site, 'index.html'), 'wrong');
  for (const fact of ['protected path', '61.5% of the new lines are tested and 80% are required', 'could not reach its model', 'ETIMEDOUT', 'Tirion&#39;s repair was cut off']) {
    assert.ok(wrong.includes(fact), fact);
  }
  const restart = dataOf(read(site, 'index.html')).moments.filter(({ loud }) => loud);
  assert.equal(restart.length, 1);
  assert.match(restart[0].note, /4 s/);
});

test('a quiet night is told as one', () => {
  const page = read(site, 'nights', readdirSync(join(site, 'nights')).find((name) => name !== `${busy}.html`));
  assert.match(sectionOf(page, 'wrong'), /<p>Nothing/);
  assert.match(sectionOf(page, 'needs'), /<p>Nothing/);
  assert.match(sectionOf(page, 'handover'), /Good morning\. A quiet night\. Nothing was red\./);
  assert.equal(sectionOf(page, 'stop'), '');
  // The start, the Announcer and the end.
  assert.equal(dataOf(page).moments.length, 3);
  assert.match(page, /<h1><span>A quiet night\.<\/span> <span>Nothing was red\.<\/span><\/h1>/);
  assert.match(page, /6 h 30 min/);
});

const cardOf = (page, name) => page.split('<details class="card"').find((part) => new RegExp(`<summary>(?:How we know<span class="hidden">, ${name}<|${name}:)`).test(part)).split('</details>')[0];
const legsOf = (card) => [...card.matchAll(/<li( class="back")?>(?:<em>[^<]*<\/em> )?<strong>([^<]*)<\/strong>: ([^<]*)<\/li>/g)]
  .map(([, back, route, what]) => ({ isBack: Boolean(back), route, what }));

test('the card shows the relay in the order of the log, and where a refusal sent the work back', () => {
  const page = read(site, 'index.html');
  const legs = legsOf(cardOf(page, 'PR 21'));
  const logged = read(runs, `${busy}.jsonl`).trim().split('\n').map((line) => JSON.parse(line))
    .filter(({ event, flight }) => event === 'handoff' && flight.startsWith('pr21-'));
  assert.deepEqual(legs.map(({ route }) => route), logged.map(({ from, to }) => `${from} to ${to}`));
  assert.equal(legs[0].what, '1 failing test to explain.');
  const back = legs.filter(({ isBack }) => isBack);
  assert.deepEqual(back.map(({ route }) => route), ['Dispatcher to Navigator']);
  assert.match(back[0].what, /^Refused: .*new_coverage/);
  // A pull request that broke nothing by itself was never handed on.
  assert.doesNotMatch(cardOf(page, 'PR 15'), /class="relay"/);
});

test('the headline is counted, and the Announcer speaks under its own name', () => {
  const page = read(site, 'index.html');
  assert.match(page, /<h1><span>5&nbsp;red pull requests\.<\/span> <span>1&nbsp;was never at fault\.<\/span><\/h1>/);
  assert.match(sectionOf(page, 'handover'), /<strong>PR 12 is repaired.*Good morning\..*Words of the Announcer, a model/s);
  assert.equal(page.split('PR 12 is repaired').length, 2, 'the model is quoted in one place only');
  const other = readdirSync(join(site, 'nights')).find((name) => name !== `${busy}.html`);
  assert.match(sectionOf(read(site, 'nights', other), 'nights'), /: 5 red pull requests\./);
});

test('a hostile pull request stays text on every page', () => {
  const page = read(site, 'index.html');
  assert.equal(page.match(/<script/g).length, 4, 'the player, the gaze, the tour and the data of the replay');
  assert.equal(page.match(/<\/script>/g).length, 4);
  // The one picture is the comic of the night, whose address holds nothing but the run id.
  const comic = `<img src="./comic/${busy}.svg" alt="" width="1600" height="1574" loading="lazy">`;
  assert.equal(page.split(comic).length, 2);
  assert.doesNotMatch(page.replace(comic, ''), /<img|<b>|javascript:|\u202E/);
  assert.ok(page.includes('&lt;/script&gt;&lt;script&gt;alert(1)'));
  assert.ok(JSON.stringify(dataOf(page)).includes('</script><img'), 'the replay still has the whole reason');
});

test('hostile text is safe in every field, and only https becomes a link', (t) => {
  const evil = '"><script>alert(1)</script>\u001B[31m\u202E\u2028';
  const url = 'javascript:alert(1)//https://github.com';
  const { page } = siteOf(t, {
    summary: {
      shift: { repo: evil, headline: evil, sonarProject: evil, startedAt: evil, restarts: evil },
      results: [{
        id: evil, number: evil, title: evil, author: evil, why: evil, url, status: evil, verdict: evil, base: evil, failures: [evil], failedChecks: [evil],
        fix: { number: evil, url }, gate: { state: evil, conditions: [{ metric: evil, actual: evil, threshold: evil }] },
        repairs: [{ attempt: evil, state: evil, reasons: [evil], files: evil, seconds: evil }],
      }],
    },
    log: `${JSON.stringify({ at: evil, agent: evil, event: 'step-start', flight: evil })}\n${JSON.stringify({ agent: evil, event: evil, flight: '__proto__' })}\n${JSON.stringify({ event: 'handoff', flight: evil, from: evil, to: evil, attempt: evil, what: evil })}\n`,
    files: { 'n1-handover.txt': evil },
  });
  assert.equal(page.match(/<script/g).length, 4, 'the player, the gaze, the tour and the data of the replay');
  // eslint-disable-next-line no-control-regex
  assert.doesNotMatch(page, /href="javascript|[\u001B\u202E\u2028]/);
  // A message to send has the text of strangers in its address, but only encoded and behind a fixed beginning.
  const allowed = /^(?:\.|#(?:flight-[\w-]*|act-1|needs|repaired|theirs)$|https:\/\/sonarcloud\.io\/|https:\/\/app\.slack\.com\/client$|https:\/\/discord\.com\/channels\/@me$|(?:https:\/\/mail\.google\.com\/mail\/\?view=cm&amp;fs=1&amp;su=|mailto:\?subject=)(?:[\w.!~*()-]|&#39;|%[\dA-F]{2})*&amp;body=(?:[\w.!~*()-]|&#39;|%[\dA-F]{2})*$)/;
  for (const [, address] of page.matchAll(/href="([^"]*)"/g)) assert.match(address, allowed);
});

test('no script or style is inline and nothing is loaded from elsewhere', () => {
  const page = read(site, 'index.html');
  const policy = /Content-Security-Policy" content="([^"]*)"/.exec(page)[1];
  assert.match(policy, /default-src &#39;none&#39;/);
  assert.match(policy, /; img-src &#39;self&#39;;/);
  assert.doesNotMatch(policy, /unsafe|https?:|\*/);
  assert.doesNotMatch(page, /<style|<[^>]*\s(?:style|on[a-z]+)=|src="https?:/);
  const scripts = readdirSync(site).filter((name) => name.endsWith('.mjs'));
  assert.ok(scripts.length >= 5);
  for (const file of ['style.css', ...scripts]) {
    assert.doesNotMatch(read(site, file), /https?:|@import|url\((?!"fonts\/)|innerHTML|insertAdjacentHTML|\beval\b/);
    for (const [, name] of read(site, file).matchAll(/(?:url\("|from '\.\/)([^"']+)/g)) assert.ok(existsSync(join(site, name)), name);
  }
  assert.ok(existsSync(join(site, 'fonts', 'OFL.txt')), 'the licence goes with the fonts');
});

test('invented flights are marked, recorded ones are not', (t) => {
  for (const name of ['index.html', ...readdirSync(join(site, 'nights')).map((file) => join('nights', file))]) {
    assert.match(read(site, name), /<title>Sample: Redeye: /);
    assert.match(read(site, name), /<p class="sample">/);
  }
  const { page: real } = siteOf(t, { summary: { shift: {}, results: [] }, log: '' });
  assert.doesNotMatch(real, /[Ss]ample/);
  assert.match(real, /<title>Redeye: /);
  assert.ok(existsSync(join(runs, SAMPLE_MARK)));
});

/** The sample in the shape of the long night, as its files and as the page reads them. */
function shaped(t) {
  const folder = mkdtempSync(join(root, 'shape '));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  const [night] = readNights(writeArrowShape(join(folder, 'runs')));
  return { folder, night, results: night.results, having: (status) => night.results.filter((result) => result.status === status) };
}

const lintIn = (failures) => failures.flatMap((name) => {
  const [, tool, path] = /^lint\.(\w+) > (\S+)$/.exec(name) ?? [];
  return tool ? [{ tool, isTest: isTestPath(path) }] : [];
});
const isFormat = ({ tool, isTest }) => isTest && ['black', 'isort'].includes(tool);

test('the sample of the long night has the flights that it promises', (t) => {
  const { results, having } = shaped(t);
  assert.equal(results.length, SHAPE.flights);
  assert.equal(new Set(results.map(({ id }) => id)).size, SHAPE.flights);
  const held = having('holding');
  assert.deepEqual([held.length, new Set(held.map(({ notes }) => notes[0])).size], [SHAPE.held, 1]);

  const landed = having('landed');
  assert.equal(landed.length, SHAPE.repaired);
  const tools = landed.flatMap(({ failures }) => lintIn(failures));
  assert.deepEqual([tools.length, new Set(tools.map(({ tool }) => tool)).size], [SHAPE.lintRepairs, 4]);
  const [story, ...others] = landed.filter(({ repairs }) => repairs.length > 1);
  assert.deepEqual([story.number, others.length, story.repairs[0].refusedBy], [SHAPE.story, 0, 'Reviewer']);
  assert.equal(lintIn(story.failures).length, 0);
  assert.notEqual(story.repairs[0].patch, story.repairs[1].patch);
});

test('the flights for a person in that sample are of four kinds', (t) => {
  const needs = shaped(t).having('diverted');
  assert.equal(needs.length, SHAPE.needs);
  const kindOf = ({ verdict, failures, repairs }) => {
    if (verdict === 'cannot-run') return 'unreadable';
    if (repairs.at(-1)?.refusedBy === 'Dispatcher') return 'coverage';
    return lintIn(failures).length === failures.length ? 'format' : 'judgement';
  };
  const { format, judgement, coverage, unreadable } = Object.groupBy(needs, kindOf);
  assert.deepEqual({ format: format.length, judgement: judgement.length, coverage: coverage.length, unreadable: unreadable.length }, SHAPE.kinds);

  for (const { failures } of format) assert.ok(lintIn(failures).some(isFormat) && lintIn(failures).every(({ isTest }) => isTest));
  assert.deepEqual(format.filter(({ failures }) => lintIn(failures).some(({ tool }) => tool === 'flake8')).map(({ number }) => number), [SHAPE.formatAndLint]);
  for (const { repairs } of judgement) assert.ok(repairs.at(-1).reasons.length > 0);
  assert.ok(judgement.some(({ repairs }) => repairs.at(-1).patch === ''), 'Tirion changed nothing');
  assert.deepEqual(judgement.filter(({ failures }) => lintIn(failures).some(isFormat)).map(({ number }) => number), [SHAPE.judgementAndFormat]);
  for (const { gate, repairs, fix } of coverage) {
    const [{ metric, actual, threshold }] = gate.conditions;
    assert.ok(metric === 'new_coverage' && Number(actual) < Number(threshold) && fix.number > 0);
    assert.deepEqual(repairs.at(-1).gate.conditions, gate.conditions);
  }
  assert.deepEqual(coverage.filter(({ verdict }) => verdict === 'gate').map(({ number }) => number), [SHAPE.uncoveredBefore]);
  assert.match(unreadable[0].why, /almanac\/clock\.py", line 215.*IndentationError/s);
});

test('the record of that sample agrees with itself, as a real one does', (t) => {
  const { night: { shift, events, kills }, results } = shaped(t);
  for (const { id, status, why, repairs, startedAt, finishedAt } of results) {
    const own = events.filter(({ flight }) => flight === id);
    assert.deepEqual([own.at(-1).event, own.at(-1).status, own.at(-1).why], ['flight-done', status, why]);
    assert.equal(own.filter(({ event, agent }) => event === 'step-done' && agent === 'mechanic-repair').length, repairs.length);
    assert.ok(Date.parse(startedAt) < Date.parse(finishedAt));
    for (const { refusedBy, patch, files, lines } of repairs) {
      const changed = parseDiff(patch);
      assert.deepEqual([changed.length, changed.reduce((sum, { added, removed }) => sum + added.length + removed.length, 0)], [files, lines]);
      assert.equal(checkDiff(changed).length > 0, refusedBy === 'Mechanic', id);
    }
  }
  const times = events.map(({ at }) => Date.parse(at));
  assert.deepEqual(times, times.toSorted((a, b) => a - b));

  assert.deepEqual([kills.planned.length, kills.done.length, shift.restarts], [SHAPE.kills, SHAPE.kills, SHAPE.kills]);
  assert.ok(kills.done.at(-1).at - kills.done[0].at <= 60_000);
  assert.ok(kills.done.every(({ at, plannedAt }) => plannedAt < at));

  const ids = new Set(results.map(({ id }) => id));
  assert.ok(shift.spend.every(({ flight, usdMicros }) => (flight === null || ids.has(flight)) && usdMicros > 0));
  assert.equal(shift.spend.filter(({ run }) => run).length, results.reduce((sum, { repairs }) => sum + repairs.length, 0));
  assert.ok(shift.spend.reduce((sum, { usdMicros }) => sum + usdMicros, 0) < shift.budget.nightUsd * 1e6);
});

test('that sample is marked, fills a page and has the same bytes twice', (t) => {
  const { folder, night } = shaped(t);
  const [runs, again] = [join(folder, 'runs'), writeArrowShape(join(folder, 'again'))];
  const names = readdirSync(runs);
  assert.ok(names.includes(SAMPLE_MARK) && names.includes(`${SHAPE_ID}-summary.json`));
  assert.deepEqual(readdirSync(again), names);
  for (const name of names) assert.equal(read(runs, name), read(again, name), name);
  buildSite({ runs, out: join(folder, 'site') });
  const page = read(folder, 'site', 'index.html');
  assert.match(page, /<p class="sample">/);
  assert.doesNotMatch(page, /undefined|NaN|\[object/);
  const { counts, stops, moments } = describeNight(night);
  assert.deepEqual([counts.red, counts.held, counts.repaired, stops.length], [SHAPE.flights, SHAPE.held, SHAPE.repaired, 1]);
  assert.equal(moments.filter(({ trouble, kill }) => trouble === 'restart' && kill).length, SHAPE.kills);
});

test('a night with next to nothing in it still gets a page', (t) => {
  for (const summary of [null, [], {}, { shift: null, results: [null, 7, {}] }, { results: [{ repairs: [null, {}], gate: 'x', fix: 'y' }] }]) {
    const { page } = siteOf(t, { summary, log: '7\nnull\n{}\n' });
    assert.match(page, /<h1><span>[^<]+<\/span>(?: <span>[^<]+<\/span>)*<\/h1>/);
    assert.doesNotMatch(page, /undefined|NaN|\[object/);
  }
});

test('a missing or damaged log costs the replay and is admitted', (t) => {
  const summary = { shift: { restarts: 2, polls: 0 }, results: [{ id: 'a', number: 1, status: 'landed' }] };
  const missing = siteOf(t, { summary });
  assert.doesNotMatch(missing.page, /\.jsonl/);
  assert.deepEqual(missing.page.match(/<script.*/g), ['<script type="module" src="./gaze.mjs"></script>', '<script type="module" src="./tour.mjs"></script>']);
  assert.match(sectionOf(missing.page, 'wrong'), /missing.*2 restarts.*never polled/s);
  const damaged = siteOf(t, { summary, log: '{"a"\n{}\n' });
  assert.match(sectionOf(damaged.page, 'wrong'), /damaged/);
  assert.equal(damaged.warnings.length, 1);
  assert.ok(!damaged.page.includes('corrupt line'), 'the local path stays off the page');
});

test('the trace of Omega is linked beside the log, and only when it is there', (t) => {
  const summary = { shift: {}, results: [] };
  const trace = '{"kind":"run.started"}\n';
  const traced = siteOf(t, { summary, log: '', files: { 'n1-trace.jsonl': trace } });
  assert.match(sectionOf(traced.page, 'record'), /raw\/n1\.jsonl">The log<.*href="\.\/raw\/n1-trace\.jsonl"/s);
  assert.equal(read(traced.out, 'raw', 'n1-trace.jsonl'), trace);
  assert.doesNotMatch(siteOf(t, { summary, log: '' }).page, /-trace\.jsonl/);
});

test('a flight that never got a result is shown as open, not as a success', (t) => {
  const log = `${JSON.stringify({ at: '2026-12-21T18:00:00Z', agent: 'tower', event: 'flight-booked', flight: 'pr9-abc' })}\n`;
  const { page } = siteOf(t, { summary: { shift: {}, results: [] }, log });
  assert.match(page, /<h1><span>1&nbsp;red pull request\.<\/span> <span>It needs you\.</);
  assert.match(page, /23:30 IST, end not recorded/);
  assert.match(sectionOf(page, 'needs'), /no result for this flight/);
  assert.match(sectionOf(page, 'replay'), />Booked<\/span>/);
  assert.match(page, /data-place="apron" href="#flight-pr9-abc"/);
});

test('the handover is played when it was recorded, and shown when it was written', (t) => {
  const summary = { shift: {}, results: [] };
  const both = siteOf(t, { summary, log: '', files: { 'n1-handover.wav': 'RIFF', 'n1-handover.txt': 'One.\r\n\r\nTwo.', 'n2-handover.mp3': 'x' } });
  assert.match(both.page, /<audio id="recording" controls[^>]* src="\.\/audio\/n1\.wav"/);
  assert.match(both.page, /<p>One\.<\/p>\s*<p>Two\.<\/p>/);
  assert.deepEqual(readdirSync(join(both.out, 'audio')), ['n1.wav']);
  const silent = siteOf(t, { summary, log: '', files: { 'n1-handover.mp3': 'x' } });
  assert.match(silent.page, /No transcript/);
  const written = siteOf(t, { summary, log: '', files: { 'n1-handover.txt': 'Words.' } });
  assert.doesNotMatch(written.page, /<audio/);
  assert.match(written.page, /<p>Words\.<\/p>/);
});

test('a recording says that a computer read it, and that it did so later unless the log has it', (t) => {
  const told = (files, log = '') => sectionOf(siteOf(t, { summary: { shift: {}, results: [] }, log, files: { 'n1-handover.txt': 'Words.', ...files } }).page, 'handover');
  const spoken = (voice) => `${JSON.stringify({ at: '2026-12-23T02:00:00Z', agent: 'tower', event: 'morning-told', voice })}\n`;
  const wav = { 'n1-handover.wav': 'RIFF' };
  assert.match(told(wav), /Read aloud after the night, by the voice of a computer\./);
  assert.match(told(wav, spoken(false)), /Read aloud after the night/, 'the voice of that night did not work');
  assert.match(told(wav, spoken(true)), /Read aloud by the voice of a computer\./);
  assert.doesNotMatch(told({}), /Read aloud/);
  assert.doesNotMatch(told({ 'n1-handover.mp3': 'x' }), /Read aloud/, 'nobody knows who speaks in a file that Redeye did not write');
});

/** The announcement of a night with an MP3 file, a WAV file beside it and this text about the voice. */
function voiced(t, voice, files = { 'n1-handover.mp3': 'x', 'n1-handover.wav': 'RIFF' }) {
  const about = voice === undefined ? {} : { 'n1-handover-voice.json': voice };
  const { page, warnings } = siteOf(t, { summary: { shift: {}, results: [] }, log: '', files: { 'n1-handover.txt': 'Words.', ...files, ...about } });
  return { page, warnings, told: sectionOf(page, 'handover') };
}

test('a better recording goes before the WAV file, with its length and its AI voice', (t) => {
  const { page, warnings, told } = voiced(t, JSON.stringify({ seconds: 30.5, reader: 'Kokoro', madeAt: '2026-12-23' }));
  assert.match(told, /preload="none"[^>]* src="\.\/audio\/n1\.mp3"/);
  assert.match(told, /Length 0:3\d/);
  assert.match(told, /Read aloud after the night, by an AI voice \(Kokoro\)\./);
  assert.match(page, /id="hear" href="#handover">Play the announcement, 3\d seconds</);
  assert.deepEqual(warnings, []);
});

test('a missing or damaged file about the voice costs the length and the reader, not the page', (t) => {
  for (const voice of [undefined, '{', '', 'null', '[]', '7', '{}', '{"seconds":"30","reader":7}']) {
    const { told } = voiced(t, voice);
    assert.match(told, /preload="metadata"[^>]* src="\.\/audio\/n1\.mp3"/, voice);
    assert.doesNotMatch(told, /Length|Read aloud/, voice);
  }
});

test('the length of a better recording counts only above 0 and below 600 seconds', (t) => {
  for (const seconds of ['0', '-1', '600', '1e999', 'null']) {
    const { told } = voiced(t, `{"seconds":${seconds},"reader":"Kokoro"}`);
    assert.doesNotMatch(told, /Length/, seconds);
    assert.match(told, /AI voice \(Kokoro\)/, seconds);
  }
  assert.match(voiced(t, '{"seconds":599}').told, /Length 9:59/);
});

test('the name of the voice is short plain text', (t) => {
  const nameIn = (reader) => /AI voice \((.*?)\)\./.exec(voiced(t, JSON.stringify({ reader })).told)?.[1];
  assert.equal(nameIn(' <b>Ko\u202E\nkoro '), '&lt;b&gt;Ko koro');
  assert.equal(nameIn('k'.repeat(40)), 'k'.repeat(40));
  assert.equal(nameIn('k'.repeat(41)), `${'k'.repeat(39)}…`);
  assert.equal(nameIn(' \n '), undefined);
});

test('the file about the voice says nothing about a WAV file or a night without a recording', (t) => {
  const voice = '{"seconds":30.5,"reader":"Kokoro"}';
  const { told } = voiced(t, voice, { 'n1-handover.wav': 'RIFF' });
  assert.match(told, /Read aloud after the night, by the voice of a computer\./);
  assert.doesNotMatch(told, /Length|Kokoro/);
  assert.doesNotMatch(voiced(t, voice, {}).told, /Length|Read aloud|Kokoro/);
});

test('the black box says what the models used, and only when every amount is known', (t) => {
  const told = (spend) => {
    const { page } = siteOf(t, { summary: { shift: { spend }, results: [] }, log: '' });
    assert.equal(page.split('Fuel: ').length, 2);
    return /<p>(Fuel: [^<]*)<\/p>/.exec(sectionOf(page, 'record'))[1];
  };
  const row = (usdMicros) => ({ flight: 'a', run: null, usdMicros });
  assert.equal(told([row(4_000_000), { ...row(96_000), run: '1 s' }, row(0)]), 'Fuel: about $4.10 of model time, estimated at list prices.');
  for (const spend of [undefined, null, 'x', [], [row(1), row(null)], [row(1), row('2')], [row(-1)], [null], [{}]]) {
    assert.equal(told(spend), 'Fuel: not recorded.', JSON.stringify(spend));
  }
});

test('recorded: the fuel of the long night', () => {
  const night = readNights(join(import.meta.dirname, '../runs'), () => {}).find(({ runId }) => runId === '20261222-224152-402f');
  assert.equal(describeNight(night).fuel, 'Fuel: about $7.04 of model time, estimated at list prices.');
});

test('a link to the front page has a picture once there is one, and no other page has', (t) => {
  const folder = mkdtempSync(join(root, 'shared '));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  const picture = join(folder, 'picture.png');
  const nights = join(folder, 'runs');
  mkdirSync(nights);
  const build = (from, name) => {
    const out = join(folder, name);
    buildSite({ runs: from, out, picture });
    return { out, front: read(out, 'index.html'), hasFile: existsSync(join(out, 'share.png')) };
  };
  const TAGS = /og:image|twitter:card|share\.png/;
  for (const id of ['n1', 'n2']) writeFileSync(join(nights, `${id}-summary.json`), JSON.stringify({ shift: { polls: 1 }, results: [] }));

  const without = build(nights, 'without');
  assert.doesNotMatch(without.front, TAGS);
  assert.equal(without.hasFile, false);

  writeFileSync(picture, 'PNG');
  const shared = build(nights, 'with');
  assert.ok(shared.front.includes('<meta property="og:image" content="https://tushxrtxndon.github.io/redeye/share.png">'));
  assert.ok(shared.front.includes('<meta name="twitter:card" content="summary_large_image">'));
  assert.equal(read(shared.out, 'share.png'), 'PNG');
  for (const id of ['n1', 'n2']) assert.doesNotMatch(read(shared.out, 'nights', `${id}.html`), TAGS);

  for (const [from, name] of [[runs, 'sample'], [join(folder, 'nothing'), 'empty']]) {
    const { front, hasFile } = build(from, name);
    assert.doesNotMatch(front, TAGS, name);
    assert.equal(hasFile, false, name);
  }
});

test('the command writes to site/ and takes no path from its arguments', () => {
  const said = [];
  const tell = { print: (text) => said.push(text), warn: (text) => said.push(text) };
  const folder = join(root, 'work here');
  cpSync(runs, join(folder, 'runs'), { recursive: true });
  const elsewhere = join(root, 'elsewhere');
  assert.equal(main(['--out', elsewhere], { ...tell, folder }), 2);
  assert.match(said.at(-1), /Usage/);
  assert.ok(!existsSync(elsewhere) && !existsSync(join(folder, 'site')));
  assert.equal(main([], { ...tell, folder }), 0);
  assert.equal(read(folder, 'site', 'index.html'), read(site, 'index.html'));

  const summary = join(folder, 'runs', `${busy}-summary.json`);
  appendFileSync(summary, '}');
  assert.equal(main([], { ...tell, folder }), 1);
  assert.match(said.at(-1), /corrupt JSON/);
});

test('without any night the build succeeds and says that the first one is still to come', () => {
  const cwd = join(root, 'empty');
  mkdirSync(cwd);
  const { status, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, '../nightdesk/index.mjs')], { cwd, encoding: 'utf8' });
  assert.equal(status, 0, stderr);
  const page = read(cwd, 'site', 'index.html');
  assert.match(page, /first night has not been recorded yet/);
  assert.match(page, /cd redeye\nnpm ci --ignore-scripts\nnpm run drill</);
  assert.ok(existsSync(join(cwd, 'site', 'style.css')));
  assert.match(page, /<link rel="icon" type="image\/svg\+xml" href="\.\/favicon\.svg">/);
  assert.ok(existsSync(join(cwd, 'site', 'favicon.svg')));
});

/** The style sheet without the parts that count only for a visitor who does not mind motion. */
function withoutMotion(css) {
  const [first, ...parts] = css.split('@media screen and (prefers-reduced-motion: no-preference) {\n');
  return [first, ...parts.map((part) => part.slice(part.indexOf('\n}\n') + 3))].join('').replaceAll(/^@keyframes .*$/gm, '');
}

test('no line crosses the letters of a tile, and with reduced motion the style sheet moves nothing', () => {
  const css = read(site, 'style.css');
  assert.doesNotMatch(css, /\.flap::/);
  assert.match(css, /\ntbody \.label \{ display: none;/, 'only the labels of the table are hidden on a wide screen');
  assert.match(css, /animation: .*transition: |transition: .*animation: /s);
  // The opening, the cards of the acts and the controller move, and only for a reader who has not asked for less motion.
  assert.equal(css.split('@media screen and (prefers-reduced-motion: no-preference) {\n').length, 4);
  assert.doesNotMatch(withoutMotion(css), /animation|transition|@keyframes|prefers-reduced-motion|\.waiting|var\(--(?:x|y|look-x|look-y)\b/, 'nothing moves outside those blocks');
});

test('the four runs say what was run, and nothing that was not', () => {
  const words = (result) => fourRuns(result).map(([, word]) => word).join(', ');
  const fault = (repair, extra) => words({ verdict: 'pr-fault', status: 'diverted', repairs: [repair], ...extra });
  assert.equal(words({ verdict: 'pr-fault', status: 'landed', repairs: [{}] }), 'pass, fail, fail, pass');
  assert.equal(words({ verdict: 'pr-fault', status: 'diverted', repairs: [] }), 'pass, fail, fail, not run');
  assert.equal(fault({ refusedBy: 'Mechanic' }), 'pass, fail, fail, not run');
  assert.equal(fault({ refusedBy: 'Inspector', reasons: ['Still failing: a.'] }), 'pass, fail, fail, fail');
  assert.equal(fault({ refusedBy: 'Inspector', reasons: ['The after run could not be used: x.'] }), 'pass, fail, fail, no result');
  assert.equal(fault({ refusedBy: 'Reviewer' }), 'pass, fail, fail, pass');
  assert.equal(fault({ refusedBy: 'Inspector', reasons: ['Did not run after the repair: a.', 'No longer runs: b.'] }), 'pass, fail, fail, tests missing');
  assert.equal(fault({ refusedBy: 'Inspector', reasons: ['No longer runs: b.', 'Still failing: a.'] }), 'pass, fail, fail, fail');
  const isNew = 'b is new in this pull request and failed twice.';
  assert.equal(words({ verdict: 'pr-fault', why: isNew }), 'no such test, fail, fail, not run');
  assert.equal(words({ verdict: 'pr-fault', why: `a passes on the base and failed twice here. ${isNew}` }), 'pass, fail, fail, not run');
  assert.equal(fault({}), 'pass, fail, fail, not checked');
  assert.equal(fault({}, { fix: { number: 1 } }), 'pass, fail, fail, pass');
  assert.equal(words({ verdict: 'inherited', failures: ['a'] }), 'fail, fail, fail, not run');
  assert.equal(words({ verdict: 'inherited', failures: [] }), 'not run, pass, not run, not run');
  assert.equal(words({ verdict: 'flaky' }), 'not run, fail, differs, not run');
  assert.equal(words({ verdict: 'cannot-run', why: 'The head run could not be used: x.' }), 'not run, no result, not run, not run');
  assert.equal(words({ verdict: 'cannot-run', why: 'odd' }), 'not checked, not checked, not checked, not run');
  assert.equal(words({}), 'not checked, not checked, not checked, not run');
});

const coloursOf = (css) => new Map([...css.matchAll(/--([a-z]+): (#[\da-f]{6});/g)].map(([, name, colour]) => [name, colour]));
// Boxes, the two ends of each act behind its text, and the strips.
const BOXES = ['mint', 'coral', 'lemon', 'sky', 'lilac', 'pale', 'leaf'];

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function assertReadable(colours, pairs) {
  for (const [name, backs] of Object.entries(pairs)) {
    for (const back of backs) {
      const [light, dark] = [luminance(colours.get(name)), luminance(colours.get(back))].sort((a, b) => b - a);
      assert.ok((light + 0.05) / (dark + 0.05) >= 4.5, `${name} on ${back}`);
    }
  }
}

test('with the eyes shut the acts are dark with light text, and the bubble of the tour keeps its ink', () => {
  const css = read(site, 'style.css');
  assert.match(css, /\n {2}\[data-eyes="shut"\] :is\(\.act, \.credits\) \{ --paper: #f7f8fb; --violet: var\(--morning\);[^}]* color: var\(--paper\); \}/);
  for (const [part, last] of [['act-2', 'deep'], ['act-4', 'deep'], ['credits', 'ink']]) assert.match(css, new RegExp(`\\n {2}\\[data-eyes="shut"\\] \\.${part} \\{ background: [^;]*var\\(--${last}\\)[^;]*; \\}`), part);
  assert.match(css, /\n {2}\[data-eyes="shut"\] :is\([^)]*\.guide,[^{]*\{ --violet: #4a3f73;[^}]* color: var\(--ink\); \}/);
});

// The one colour of the letters on the sheet, by day and while the eyes are shut.
const OPENING = { letter: ['sheet', 'halo', 'box', 'caption', 'sky', 'haze', 'mint', 'sun', 'coral', 'lilac'] };

test('every colour of a text can be read on what is behind it', () => {
  const css = read(site, 'style.css');
  const colours = coloursOf([...css.matchAll(/^:root \{.*?^\}/gms)].join('\n'));
  // The opening has colours of its own, and some of them have the names of those in the acts.
  const sheet = new Map([...colours, ...coloursOf(/^\.briefing \{\n.*?^\}/ms.exec(css)[0])]);
  const night = new Map([...sheet, ...coloursOf(/^ {2}:root\[data-eyes="shut"\] \{.*?^ {2}\}/ms.exec(css)[0]), ...coloursOf(/^ {2}\[data-eyes="shut"\] \.briefing \{.*?^ {2}\}/ms.exec(css)[0])]);
  assertReadable(sheet, { ...OPENING, ink: ['yellow'] });
  assertReadable(night, { ...OPENING, violet: ['paper'], passed: ['paper'], failed: ['paper'], morning: ['ink'], yellow: ['ink'] });
  const pairs = {
    ink: ['paper', 'white', 'morning', 'yellow', 'added', 'removed'], violet: ['paper', 'white', 'morning'], passed: ['paper', 'white', 'morning'],
    failed: ['paper', 'white', 'morning'], paper: ['ink'], morning: ['ink'], yellow: ['ink'], white: ['night', 'violet', 'crimson', 'wine'], crimson: ['paper', 'white'],
    bright: ['ink'], lemon: ['ink'], dusk: ['pink', 'peach', 'paper'], plum: [...BOXES, 'white', 'paper'],
  };
  pairs.ink.push(...BOXES, 'pink', 'peach');
  for (const light of ['paper', 'morning']) pairs[light].push('deep', 'indigo', 'purple');
  assertReadable(colours, pairs);
});
