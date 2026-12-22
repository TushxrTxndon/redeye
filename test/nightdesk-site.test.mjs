import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, main } from '../nightdesk/index.mjs';
import { SAMPLE_MARK } from '../nightdesk/nights.mjs';
import { renderBoard } from '../src/board.mjs';
import { makeSampleNights } from './fixtures/sample-nights.mjs';

let root;
let runs;
let site;
let busy; // the run id of the night that was killed and restarted

const read = (...path) => readFileSync(join(...path), 'utf8');
const dataOf = (page) => JSON.parse(/<script type="application\/json" id="night">(.*?)<\/script>/s.exec(page)[1]);
const sectionOf = (page, id) => page.split('<section ').find((part) => part.includes(`<h2 id="${id}"`)) ?? '';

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

test('the sections come in the order a reader needs them, numbers first', () => {
  const page = read(site, 'index.html');
  const ids = [...page.matchAll(/<h2 id="([a-z]+)"/g)].map(([, id]) => id);
  assert.deepEqual(ids, ['needs', 'replay', 'flights', 'wrong', 'handover', 'record']);
  const numbers = [...page.matchAll(/<li data-tone="([a-z]+)"><strong>(\d+)</g)].map(([, tone, number]) => [tone, number]);
  assert.deepEqual(numbers, [['landed', '1'], ['diverted', '2'], ['holding', '1']]);
  assert.ok(page.indexOf('class="numbers"') < page.indexOf('id="needs"'));
});

test('the page is complete without JavaScript', () => {
  const page = read(site, 'index.html');
  assert.match(page, /<div id="controls" hidden>/);
  assert.equal(page.match(/<tr role="row" data-flight=/g).length, 5);
  assert.equal(page.match(/<details class="card">/g).length, 5);
  for (const word of ['Landed', 'Holding', 'Turbulence', 'Diverted']) assert.ok(page.includes(`>${word}</span>`), word);
  const lines = page.split('class="log"')[1].split('</ol>')[0].match(/<time>/g);
  assert.equal(lines.length, dataOf(page).moments.length);
});

test('what went wrong names the refusal, the red gate, the outages and the restart', () => {
  const wrong = sectionOf(read(site, 'index.html'), 'wrong');
  for (const fact of ['protected path', 'new coverage is 61.5', 'could not reach its model', 'ETIMEDOUT', 'mechanic-repair was cut off']) {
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
  assert.equal(sectionOf(page, 'handover'), '');
  // The start, the Announcer and the end.
  assert.equal(dataOf(page).moments.length, 3);
  assert.match(page, /<h1>No red PRs/);
  assert.doesNotMatch(page, /class="counted"/);
  assert.match(page, /6 h 30 min/);
});

const cardOf = (page, name) => page.split('<details class="card">').find((part) => part.startsWith(`<summary>${name}:`));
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

test('the headline of the Announcer stands beside the counted numbers', () => {
  const page = read(site, 'index.html');
  assert.match(page, /<h1>PR 12 is repaired/);
  assert.match(page, /class="counted">.*1 of 5 flights landed\. 2 need you\./);
  assert.ok(page.indexOf('class="counted"') < page.indexOf('class="numbers"'));
  const other = readdirSync(join(site, 'nights')).find((name) => name !== `${busy}.html`);
  assert.match(sectionOf(read(site, 'nights', other), 'record'), /PR 12 is repaired.*1 of 5 flights landed/);
});

test('a hostile pull request stays text on every page', () => {
  const page = read(site, 'index.html');
  assert.equal(page.match(/<script/g).length, 2);
  assert.equal(page.match(/<\/script>/g).length, 2);
  assert.doesNotMatch(page, /<img|<b>|javascript:|\u202E/);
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
  assert.equal(page.match(/<script/g).length, 2);
  // eslint-disable-next-line no-control-regex
  assert.doesNotMatch(page, /href="javascript|[\u001B\u202E\u2028]/);
  for (const [, address] of page.matchAll(/href="([^"]*)"/g)) assert.match(address, /^(?:\.|https:\/\/sonarcloud\.io\/)/);
});

test('no script or style is inline and nothing is loaded from elsewhere', () => {
  const page = read(site, 'index.html');
  const policy = /Content-Security-Policy" content="([^"]*)"/.exec(page)[1];
  assert.match(policy, /default-src &#39;none&#39;/);
  assert.doesNotMatch(policy, /unsafe|https?:|\*/);
  assert.doesNotMatch(page, /<style|<[^>]*\s(?:style|on[a-z]+)=|src="https?:/);
  for (const file of ['style.css', 'player.mjs', 'replay.mjs']) {
    assert.doesNotMatch(read(site, file), /https?:|@import|url\(|innerHTML|insertAdjacentHTML|\beval\b/);
  }
});

test('invented flights are marked, recorded ones are not', (t) => {
  for (const name of ['index.html', ...readdirSync(join(site, 'nights')).map((file) => join('nights', file))]) {
    assert.match(read(site, name), /<title>Sample: /);
    assert.match(read(site, name), /<p class="sample">/);
  }
  const { page: real } = siteOf(t, { summary: { shift: {}, results: [] }, log: '' });
  assert.doesNotMatch(real, /[Ss]ample/);
  assert.ok(existsSync(join(runs, SAMPLE_MARK)));
});

test('a night with next to nothing in it still gets a page', (t) => {
  for (const summary of [null, [], {}, { shift: null, results: [null, 7, {}] }, { results: [{ repairs: [null, {}], gate: 'x', fix: 'y' }] }]) {
    const { page } = siteOf(t, { summary, log: '7\nnull\n{}\n' });
    assert.match(page, /<h1>[^<]+<\/h1>/);
    assert.doesNotMatch(page, /undefined|NaN|\[object/);
  }
});

test('a missing or damaged log costs the replay and is admitted', (t) => {
  const summary = { shift: { restarts: 2, polls: 0 }, results: [{ id: 'a', number: 1, status: 'landed' }] };
  const missing = siteOf(t, { summary });
  assert.doesNotMatch(missing.page, /<script|\.jsonl/);
  assert.match(sectionOf(missing.page, 'wrong'), /missing.*2 restarts.*never polled/s);
  const damaged = siteOf(t, { summary, log: '{"a"\n{}\n' });
  assert.match(sectionOf(damaged.page, 'wrong'), /damaged/);
  assert.equal(damaged.warnings.length, 1);
  assert.ok(!damaged.page.includes('corrupt line'), 'the local path stays off the page');
});

test('a flight that never got a result is shown as open, not as a success', (t) => {
  const log = `${JSON.stringify({ at: '2026-12-21T18:00:00Z', agent: 'tower', event: 'flight-booked', flight: 'pr9-abc' })}\n`;
  const { page } = siteOf(t, { summary: { shift: {}, results: [] }, log });
  assert.match(page, /0 of 1 flight landed/);
  assert.match(page, /1 booked/);
  assert.match(sectionOf(page, 'flights'), /no result for this flight/);
});

test('the handover is played when it was recorded, and shown when it was written', (t) => {
  const summary = { shift: {}, results: [] };
  const both = siteOf(t, { summary, log: '', files: { 'n1-handover.wav': 'RIFF', 'n1-handover.txt': 'One.\r\n\r\nTwo.', 'n2-handover.mp3': 'x' } });
  assert.match(both.page, /<audio controls[^>]* src="\.\/audio\/n1\.wav"/);
  assert.match(both.page, /<p>One\.<\/p>\s*<p>Two\.<\/p>/);
  assert.deepEqual(readdirSync(join(both.out, 'audio')), ['n1.wav']);
  const silent = siteOf(t, { summary, log: '', files: { 'n1-handover.mp3': 'x' } });
  assert.match(silent.page, /No transcript/);
  const written = siteOf(t, { summary, log: '', files: { 'n1-handover.txt': 'Words.' } });
  assert.doesNotMatch(written.page, /<audio/);
  assert.match(written.page, /<p>Words\.<\/p>/);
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
  assert.ok(existsSync(join(cwd, 'site', 'style.css')));
});

const coloursOf = (css) => {
  const [screen] = css.split('@media print');
  return new Map([...screen.matchAll(/(?:--|\.|data-tone=")([a-z-]+)(?:"\])?(?: \{ --tone)?: (#[\da-f]{6});/g)].map(([, name, colour]) => [name, colour]));
};

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('the colours are those of the board and can be read', () => {
  const colours = coloursOf(read(site, 'style.css'));
  assert.deepEqual(colours, coloursOf(renderBoard({ shift: {}, results: [] }).html));
  assert.equal(colours.size, 17);
  const backs = ['hall', 'board', 'stripe', 'leaf', 'leaf-low'];
  const inks = [...colours].filter(([name]) => ![...backs, 'rule'].includes(name));
  for (const back of backs) {
    for (const [name, ink] of inks) {
      assert.ok((luminance(ink) + 0.05) / (luminance(colours.get(back)) + 0.05) >= 4.5, `${name} on ${back}`);
    }
  }
});
