import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildSite } from '../nightdesk/index.mjs';
import { nextOf, nextSection, spanOf } from '../nightdesk/next.mjs';

const RUNS = join(import.meta.dirname, '../runs');
const FRONT = '20261222-224152-402f';
const LATER = '20261223-112556-4bed';
const plain = (markup) => String(markup).replaceAll(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim();
const bandIn = (page) => /<section class="sequel" id="next".*?<\/section>/s.exec(page)?.[0];

/** The site made of some recorded runs. `change` can edit the summary of the later one. */
function siteOf(t, runIds, change) {
  const root = mkdtempSync(join(tmpdir(), 'night next '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const [runs, out] = [join(root, 'runs'), join(root, 'site')];
  for (const name of readdirSync(RUNS).filter((file) => runIds.some((runId) => file.startsWith(runId)))) cpSync(join(RUNS, name), join(runs, name));
  if (change) {
    const path = join(runs, `${LATER}-summary.json`);
    const summary = JSON.parse(readFileSync(path, 'utf8'));
    change(summary);
    writeFileSync(path, JSON.stringify(summary));
  }
  buildSite({ runs, out, warn() {} });
  return { out, read: (...path) => readFileSync(join(out, ...path), 'utf8') };
}

test('recorded: the front page tells what the later run did, between the opening and the ways', (t) => {
  const { out, read } = siteOf(t, ['2026']);
  const page = read('index.html');
  const places = ['class="briefing"', 'id="next"', 'id="ways"'].map((text) => page.indexOf(text));
  assert.ok(places[0] > 0 && places[0] < places[1] && places[1] < places[2]);
  const band = bandIn(page);
  assert.match(plain(band), /^What happened next A second run took 16 of them and opened 11 drafts\. 5 still need a person\. 23 December 2026, 16:55 to 19:56 IST 1 of these drafts is wrong Open the second run Its board Its comic$/);
  const targets = [...band.matchAll(/href="\.\/([^"]*)"/g)].map(([, target]) => target);
  assert.deepEqual(targets, [`nights/${LATER}.html`, `board/${LATER}.html`, `comic/${LATER}.svg`]);
  for (const target of targets) assert.ok(existsSync(join(out, target)), target);
  for (const name of readdirSync(join(out, 'nights'))) assert.equal(bandIn(read('nights', name)), undefined, name);
});

test('without a later run there is no band', (t) => {
  assert.equal(bandIn(siteOf(t, [FRONT]).read('index.html')), undefined);
});

test('a later run of another repository, or one that has not ended, is not told', (t) => {
  const other = siteOf(t, [FRONT, LATER], ({ shift }) => { shift.repo = 'someone/else'; });
  assert.equal(bandIn(other.read('index.html')), undefined);
  const open = siteOf(t, [FRONT, LATER], ({ shift }) => { delete shift.finishedAt; });
  assert.equal(bandIn(open.read('index.html')), undefined);
});

test('the newest run that started after the end is taken', () => {
  const nightOf = (runId, from, to, repo = 'a/b') => ({ runId, span: spanOf({ repo, startedAt: `2026-01-0${from}T00:00:00Z`, finishedAt: `2026-01-0${to}T00:00:00Z` }) });
  const front = nightOf('front', 2, 4);
  const nights = [nightOf('during', 3, 5), nightOf('first', 5, 6), nightOf('last', 7, 8), front, nightOf('before', 1, 2)];
  assert.equal(nextOf(front, nights).runId, 'last');
  assert.equal(nextOf(front, [nights[0], front, nights[4]]), null);
  assert.equal(nextOf(undefined, []), null);
});

test('singular, plural and none are told right', () => {
  /** A run with one flight for each verdict; null is a flight without a draft, which needs a person. */
  const runOf = (first, verdicts) => {
    const flights = verdicts.map((verdict, index) => ({ number: first + index, isNewest: true, review: verdict === null ? null : { verdict } }));
    const asked = flights.filter(({ review }) => !review).map((flight) => ({ flight }));
    return { runId: 'n2', time: { day: 'today', hours: 'now', iso: '' }, flights, questions: [{ flights: asked }] };
  };
  const front = runOf(1, [null, null, null]);
  const said = (first, verdicts) => plain(nextSection(front, runOf(first, verdicts), './'));
  assert.match(said(1, ['wrong']), /took 1 of them and opened 1 draft\. None still needs a person\..*This draft is wrong/);
  assert.match(said(1, ['wrong', 'wrong', null]), /took 3 of them and opened 2 drafts\. 1 still needs a person\..*2 of these drafts are wrong/);
  assert.match(said(3, ['right', '']), /took 1 of them and 1 other pull request and opened 2 drafts\./);
  assert.doesNotMatch(said(3, ['right', '']), /wrong/);
  assert.match(said(8, [null, null]), /took 2 other pull requests and opened no draft\. 2 still need a person\./);
  assert.match(said(1, []), /took no pull request and opened no draft\./);
});
