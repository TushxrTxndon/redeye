import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { boardPage } from '../nightdesk/board.mjs';
import { chatLines, discordText, slackText } from '../nightdesk/chat.mjs';
import { factsOf } from '../nightdesk/facts.mjs';
import { buildSite } from '../nightdesk/index.mjs';
import { gmailLink, mailOf, mailtoLink } from '../nightdesk/mail.mjs';
import { readNights } from '../nightdesk/nights.mjs';
import { describeNight } from '../nightdesk/report.mjs';
import { fitting, stripOf } from '../nightdesk/strip.mjs';
import { previewOf } from '../nightdesk/ways.mjs';

const RUNS = join(import.meta.dirname, '../runs');
const LONG_NIGHT = '20261222-224152-402f';
let root;
let out;
let nights;
let long;

before(() => {
  root = mkdtempSync(join(tmpdir(), 'night ways '));
  out = join(root, 'site');
  buildSite({ runs: RUNS, out, warn() {} });
  nights = readNights(RUNS, () => {}).map((night) => describeNight(night));
  long = nights.find(({ runId }) => runId === LONG_NIGHT);
});
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

const read = (...path) => readFileSync(join(out, ...path), 'utf8');
const plain = (markup) => markup.replaceAll(/<[^>]*>/g, ' ').replaceAll('&#39;', "'").replaceAll('&nbsp;', ' ').replaceAll(/\s+/g, ' ').trim();
const waysIn = (page) => /<section class="ways" id="ways".*?<\/section>/s.exec(page)[0];
const count = (text, part) => text.split(part).length - 1;

/** The description of one handmade night. */
function nightOf(t, results, shift = {}) {
  const runs = mkdtempSync(join(root, 'made '));
  t.after(() => rmSync(runs, { recursive: true, force: true, maxRetries: 5 }));
  writeFileSync(join(runs, 'n1-summary.json'), JSON.stringify({ shift: { polls: 1, baseBranch: 'main', ...shift }, results }));
  return describeNight(readNights(runs, () => {})[0]);
}

const STATES = ['landed', 'holding', 'diverted'];
const flight = (number, status = STATES[number % 3]) => ({
  id: `a${number}`, number, status, title: `Title ${number}`, failedChecks: ['lint'],
  fix: status === 'landed' ? { number: number + 100, url: `https://github.com/a/b/pull/${number + 100}` } : null,
});
const crowd = (size) => Array.from({ length: size }, (_, index) => flight(index + 1));

test('every night has its email, its comic and its board, and the front page leads to its own', () => {
  assert.ok(nights.length >= 5);
  for (const night of nights) {
    assert.equal(read('mail', `${night.runId}.eml`), mailOf(night));
    assert.equal(read('comic', `${night.runId}.svg`), stripOf(night));
    assert.ok(existsSync(join(out, 'board', `${night.runId}.html`)));
  }
  for (const [page, way] of [['index.html', './'], [`nights/${LONG_NIGHT}.html`, '../']]) {
    const ways = waysIn(read(page));
    for (const target of [`mail/${LONG_NIGHT}.eml`, `board/${LONG_NIGHT}.html`, `comic/${LONG_NIGHT}.svg`]) assert.ok(ways.includes(`href="${way}${target}"`), target);
  }
});

test('the section stands between the opening and the picture, with six panels in their order', () => {
  const page = read('index.html');
  const places = ['class="briefing"', 'id="ways"', 'class="field"'].map((text) => page.indexOf(text));
  assert.ok(places[0] > 0 && places[0] < places[1] && places[1] < places[2]);
  const ways = waysIn(page);
  assert.match(ways, /<h2 id="ways-title">Take the report your way<\/h2>/);
  assert.deepEqual([...ways.matchAll(/<h3>([^<]*)<\/h3>/g)].map(([, name]) => name), ['Slack', 'Discord', 'Email', 'One page', 'Voice note', 'Comic strip']);
  assert.match(ways, /<a class="way-file" href="\.\/mail\/[\w-]+\.eml" download>/);
  assert.match(plain(ways), /Copy and open Slack .*Copy and open Discord .*Open in Gmail Open in my mail app .*Opens a new message\. You choose who gets it\..*30 seconds\. Read aloud after the night, by an AI voice \(Kokoro\)\..*Or send it by itself: npm run tell /);
  assert.doesNotMatch(plain(ways), /\b(?:was|were|been) sent\b/);
  assert.equal(count(ways, '<svg class="way-art" viewBox="0 0 120 80" aria-hidden="true">'), 3);
});

test('the command for the chat message names the night of its page', () => {
  for (const { runId } of nights) {
    const commands = [...waysIn(read('nights', `${runId}.html`)).matchAll(/<code class="command" data-command="the chat message">([^<]*)<\/code>/g)];
    assert.deepEqual(commands.map(([, command]) => command), [`npm run tell -- ${runId}`], 'once for both programs');
  }
});

const ENTITIES = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&amp;': '&' };
const unescaped = (text) => text.replaceAll(/&(?:lt|gt|quot|#39|amp);/g, (entity) => ENTITIES[entity]);

test('both previews have whole sentences of the message, and the rest of the section is short', () => {
  assert.equal(previewOf('One is here. Two is here. Three.', 25), 'One is here. Two is here.');
  assert.equal(previewOf('One is here. Two is here. Three.', 24), 'One is here.');
  assert.equal(previewOf('The module was not found for it.', 26), 'The module was not found…');
  assert.equal(previewOf('x'.repeat(30), 10), `${'x'.repeat(9)}…`);
  const ways = waysIn(read('index.html'));
  const previews = ways.match(/<div class="chat chat-.*?<\/div><\/div><\/div>/gs);
  assert.equal(previews.length, 2);
  const { title, lines } = chatLines(long);
  for (const preview of previews) {
    const seen = unescaped(plain(preview));
    for (const text of [title, ...lines.map(({ label, text: said }) => `${label} ${previewOf(said)}`)]) assert.ok(seen.includes(text.replaceAll(/\s+/g, ' ').trim()), text);
    assert.doesNotMatch(preview, /<a /);
  }
  const rest = ways.replaceAll(/<div class="chat chat-.*?<\/div><\/div><\/div>|<pre id="message-\w+" hidden>.*?<\/pre>/gs, '');
  assert.ok(plain(rest).split(' ').length <= 100);
});

test('the messages to copy stand in the page as hidden text, line by line, and the only new addresses are fixed', () => {
  for (const night of nights) {
    const ways = waysIn(read('nights', `${night.runId}.html`));
    for (const [kind, name, address, text] of [['slack', 'Slack', 'https://app.slack.com/client', slackText(night)], ['discord', 'Discord', 'https://discord.com/channels/@me', discordText(night)]]) {
      assert.ok(ways.includes(`<a class="button" href="${address}" target="_blank" rel="noopener noreferrer" data-message="message-${kind}">Copy and open ${name}</a>`));
      const [, message] = new RegExp(`<pre id="message-${kind}" hidden>([^<]*)</pre>`).exec(ways);
      assert.equal(unescaped(message).trim(), text);
    }
    const outside = [...ways.matchAll(/<a [^>]*href="((?:https?|mailto):[^"]*)"[^>]*>/g)];
    assert.deepEqual(outside.map(([, address]) => unescaped(address)), ['https://app.slack.com/client', 'https://discord.com/channels/@me', gmailLink(night), mailtoLink(night)]);
    for (const [tag] of outside.slice(0, 3)) assert.match(tag, / target="_blank" rel="noopener noreferrer"/);
  }
});

test('the panels stand in rows of three, two or one, and on a phone the mail program comes first', () => {
  const css = read('style.css');
  assert.match(css, /\.ways > ul \{ display: grid; grid-template-columns: repeat\(3, /);
  assert.match(css, /max-width: 56\.25rem\) \{\s+\.ways > ul \{ grid-template-columns: repeat\(2, /);
  assert.match(css, /max-width: 40rem\) \{[^@]*\.ways > ul, [^{]*\{ grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /@media \(pointer: coarse\) \{\s+\.way-do \.way-app \{ order: -1; \}/);
});

test('a night without a recording has no voice note', () => {
  const silent = nights.find(({ recording }) => !recording);
  const ways = waysIn(read('nights', `${silent.runId}.html`));
  assert.equal(count(ways, '<li class="way '), 5);
  assert.doesNotMatch(ways, /Voice note|#handover/);
});

test('the comic stands alone: six panels, a title, and nothing from outside', (t) => {
  const sizes = [0, 1, 60].map((size) => nightOf(t, crowd(size)));
  for (const night of [...nights, ...sizes]) {
    const svg = stripOf(night);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="1600" height="1574" /);
    assert.match(svg, /<title>[^<]+<\/title><desc>[^<]+<\/desc>/);
    assert.equal(count(svg, 'class="panel"'), 6);
    assert.doesNotMatch(svg, /undefined|NaN|\[object|<(?:script|a|image|use|foreignObject)\b|\s(?:href|src|style|on\w+)=|@import|@font-face/);
    const ids = [...svg.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id);
    assert.equal(new Set(ids).size, ids.length);
    for (const [, id] of svg.matchAll(/url\(#([\w-]+)\)/g)) assert.ok(ids.includes(id), id);
  }
});

test('recorded: the comic tells the numbers of the long night', () => {
  const [, about] = /<desc>([^<]*)<\/desc>/.exec(stripOf(long));
  for (const text of ['42 red pull requests.', '17 did nothing wrong.', '9 repaired!', '8 refused! SonarQube refused 4 repairs, our checks 4 more. The power was cut 3 times, as planned.', '60% of the new lines are tested', '9 drafts wait for you.', '16 need you, captain.']) assert.ok(about.includes(text), text);
});

test('a night without repairs gets fitting panels', (t) => {
  const about = (results) => /<desc>([^<]*)<\/desc>/.exec(stripOf(nightOf(t, results)))[1];
  assert.match(about([]), /Nothing is red tonight\..*Nobody was held\..*Nothing to repair\..*None refused\..*No draft waits\..*Sleep on, captain\./);
  assert.match(about([flight(1, 'diverted')]), /1 red pull request\..*No repair tonight\..*1 needs you, captain\./);
  assert.doesNotMatch(about([flight(1, 'diverted')]), /Tirion writes/);
});

test('a line is never wider than its box, and what does not fit is left out as a whole sentence', () => {
  assert.deepEqual(fitting('one two', 20, 3), ['one two']);
  assert.deepEqual(fitting('one two', 2.3, 3), ['one', 'two']);
  const lines = fitting('x'.repeat(30), 6.1, 4);
  assert.equal(lines.join(''), 'x'.repeat(30));
  assert.ok(lines.every((line) => line.length <= 10));
  const wide = fitting('漢'.repeat(20), 6, 9);
  assert.equal(wide.join(''), '漢'.repeat(20));
  assert.ok(wide.every((line) => [...line].length <= 5), 'wide signs need more room');
  assert.deepEqual(fitting('It is 0.5 here. The rest is much too long.', 12, 1), ['It is 0.5 here.']);
  assert.deepEqual(fitting('All is well. This was cut…', 40, 3), ['All is well.']);
  assert.deepEqual(fitting('x'.repeat(90), 6.1, 3), []);
});

/** The boxes in the title bar as { lines, top, bottom }. */
const titleBoxes = (svg) => [...svg.split('class="panel"')[0].matchAll(/<g class="(?:balloon|note)"><path [^>]*d="M\d+ (\d+)[^"]*"\/><g [^>]*font-size="(\d+)">(.*?)<\/g><\/g>/g)]
  .map(([, top, size, inside]) => {
    const lines = [...inside.matchAll(/<text x="\d+" y="\d+">([^<]*)/g)].map(([, text]) => text);
    return { lines, top: Number(top), bottom: Number(top) + Math.ceil(lines.length * size * 1.25) + 20 };
  });

test('no text of the comic is cut, and the headline has room above the repository', () => {
  const headline = '1 red pull request. It is repaired, and the draft waits for your review.';
  for (const night of [...nights, { ...long, headline, sample: true }, { ...long, headline, sample: true, repo: 'a'.repeat(200) }]) {
    const svg = stripOf(night);
    assert.doesNotMatch(svg, /…<\/text>/);
    const boxes = titleBoxes(svg);
    assert.equal(boxes.length, 2);
    const [title, owner] = boxes;
    assert.equal(owner.lines.length, 1);
    assert.ok(title.bottom + 2 < owner.top, `${title.bottom} is above ${owner.top}`);
    if (night.sample) assert.match(owner.lines[0], /^Sample\. These flights are invented\. .*23 December 2026$/);
  }
});

test('the board has one linked plane for each pull request, and its links lead somewhere', () => {
  for (const night of nights) {
    const page = read('board', `${night.runId}.html`);
    const report = read('nights', `${night.runId}.html`);
    const planes = [...page.matchAll(/<li data-place="(\w+)"><a href="([^"#]*)#([^"]*)"/g)];
    assert.deepEqual(planes.map(([, place]) => place), night.flights.filter(({ isNewest }) => isNewest).map(({ place }) => place));
    for (const [, target, id] of page.matchAll(/href="(\.[^"#]*)(?:#([^"]*))?"/g)) {
      assert.ok(existsSync(join(out, 'board', target)), target);
      if (id) assert.equal(count(report, ` id="${id}"`), 1, id);
    }
    assert.match(page, /Content-Security-Policy" content="default-src &#39;none&#39;;/);
    assert.match(page, /<link rel="stylesheet" href="\.\.\/style\.css">/);
    assert.doesNotMatch(page, /<script|<style|\sstyle=|undefined|NaN|\[object/);
  }
});

test('recorded: the five numbers of the board are those of the report', () => {
  const page = read('board', `${LONG_NIGHT}.html`);
  const [figures] = /<ul class="figures">.*?<\/ul>/s.exec(page);
  assert.equal(plain(figures), '42 red 17 not at fault 9 drafts 16 without a repair 16 need you');
  const report = plain(read('nights', `${LONG_NIGHT}.html`));
  for (const text of ['42 red', '17 of them not at fault', '16 planes on the near apron', '9 drafts at the gates wait', 'What went wrong: 18']) assert.ok(report.includes(text), text);
  for (const { fix } of long.reviews) assert.ok(page.includes(`<a href="${fix.url}">${fix.text}</a>`), fix.text);
  assert.match(plain(page), /23 December 2026, 04:11 to 12:12 IST.*Open the full report.*What went wrong: 18/);
});

test('the text of a stranger stays text in the comic and on the board', (t) => {
  const evil = '"><script>alert(1)</script>\u202E';
  const night = nightOf(t, [{ id: evil, number: 1, status: 'holding', title: evil, failedChecks: [evil], why: evil }], { repo: evil, baseBranch: evil });
  for (const text of [stripOf(night), boardPage(night)]) {
    assert.doesNotMatch(text, /<script|\u202E/);
    assert.ok(text.includes('&quot;&gt;&lt;script&gt;'));
  }
});

test('a power cut that nobody planned is not called planned', (t) => {
  const night = nightOf(t, []);
  const crashOf = (...kills) => factsOf({ ...night, moments: kills.map((kill) => ({ trouble: 'restart', kill })) }).crash;
  assert.equal(crashOf(), '');
  assert.equal(crashOf({}), 'The power was cut once, as planned. Redeye came back.');
  assert.equal(crashOf({}, undefined), 'Redeye stopped 2 times and started again.');
});

test('the board prints on one sheet in landscape, and the section leaves the paper to the report', () => {
  const css = read('style.css');
  assert.match(css, /@page board \{ size: A4 landscape;/);
  const paper = css.split('@media print').at(-1);
  assert.match(paper, /\.ways \{ display: none; \}/);
  assert.match(paper, /body:has\(> \.one-page\) \{ page: board; \}/);
  assert.match(css, /\.way > a:focus-visible \{ outline: 4px solid/);
});
