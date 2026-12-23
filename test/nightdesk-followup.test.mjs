import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, main } from '../nightdesk/index.mjs';

const RUNS = join(import.meta.dirname, '../runs');
const RECEIPTS = join(import.meta.dirname, '../docs/receipts');
const LONG_NIGHT = '20261222-224152-402f';
const GITHUB = 'https://github.com/TushxrTxndon/redeye/blob/main/docs';
const HEADING = 'Checked after the shift, 23 December 2026';
const DOUBT = 'The fix for PR 48 passed SonarQube, but its new code has no test of its own.';
let root;

before(() => { root = mkdtempSync(join(tmpdir(), 'night followup ')); });
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

const real = (name) => JSON.parse(readFileSync(join(RECEIPTS, `examples-${name}.json`), 'utf8'));
const plain = (markup) => markup.replaceAll(/<[^>]*>/g, '').replaceAll('&#39;', "'").replaceAll(/\s+/g, ' ').trim();

/** The page of the real long night, built with these receipts: { name: text or object }. Null builds it without the option. */
function pageWith(t, files) {
  const folder = mkdtempSync(join(root, 'site '));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  const receipts = join(folder, 'receipts');
  mkdirSync(receipts);
  for (const [name, content] of Object.entries(files ?? {})) {
    writeFileSync(join(receipts, name), typeof content === 'string' ? content : JSON.stringify(content));
  }
  const [out, warnings] = [join(folder, 'site'), []];
  buildSite({ runs: RUNS, out, warn: (text) => warnings.push(text), ...(files && { receipts }) });
  return { page: readFileSync(join(out, 'nights', `${LONG_NIGHT}.html`), 'utf8'), warnings, out };
}

/** The block in the card of a flight, or undefined. */
const blockOf = (page, flight) => new RegExp(`<div class="followup" id="after-flight-${flight}-\\w+">.*?</div>`, 's').exec(page)?.[0];
const doubtOf = (page) => plain(/to doubt<\/span><\/strong> <span class="todo">(.*?)<\/span>/s.exec(page)[1]);

/** The receipt of PR 48 with other answers after the repair for one example, and the verdict that follows from them. */
function changed(id, repair, verdict) {
  const receipt = real('pr48');
  const example = receipt.examples.find((one) => one.id === id);
  example.answers.repair = repair;
  example.verdict = verdict;
  return receipt;
}
const twice = (answer) => [answer, answer];

test('recorded: the examples of PR 48 stand in its card, in the briefing and behind the doubt in the story', (t) => {
  const { page, warnings } = pageWith(t, { 'examples-pr48.json': real('pr48') });
  assert.deepEqual(warnings, []);
  const block = blockOf(page, 'pr48');
  assert.equal(plain(block), `${HEADING} 7 examples that were wrong on the author's commit are right after the repair. 2 that were right stayed right. `
    + "1 is open, because the author's wish is not clear. This was not part of the night. It is still no test in the draft. Every answer, and all examples in words.");
  assert.match(block, new RegExp(`<h4>${HEADING}</h4>`));
  assert.ok(block.includes(`<a href="${GITHUB}/receipts/examples-pr48.json">Every answer</a>`));
  assert.ok(block.includes(`<a href="${GITHUB}/EXAMPLES.md">`));
  assert.doesNotMatch(block, /data-word="fail"/);
  assert.ok(page.indexOf('How the repair was checked<span class="hidden">, PR 48<') < page.indexOf(block));
  assert.equal(doubtOf(page), `${DOUBT} Checked after the shift: 7 of 7 wrong examples are right now, 2 of 2 stayed right.`);
  const story = page.split('<section ').find((part) => part.includes('<h2 id="story"'));
  const [, target] = new RegExp(`<p><a href="#([\\w-]+)">${HEADING}</a>\\.</p>`).exec(story);
  assert.equal(page.split(` id="${target}"`).length, 2);
});

test('recorded: the examples of PR 5 are counted, and nothing is said about a test that nobody missed', (t) => {
  const { page, warnings } = pageWith(t, { 'examples-pr5.json': real('pr5') });
  assert.deepEqual(warnings, []);
  const told = plain(blockOf(page, 'pr5'));
  assert.match(told, /4 examples that were wrong on the author's commit are right after the repair\. 5 that were right stayed right\. 1 is open/);
  assert.match(told, /This was not part of the night\. Every answer/);
  assert.equal(doubtOf(page), DOUBT, 'the fix in doubt is another one');
});

test('a block is the only thing that a receipt adds to the numbers and the record of the night', (t) => {
  const made = pageWith(t, { 'examples-pr48.json': real('pr48'), 'examples-pr5.json': real('pr5') });
  const { out } = made;
  // The messages to send have a limit, so there a longer line can push out another one.
  const withoutWays = (text) => text.replace(/<section class="ways" id="ways".*?<\/section>/s, '');
  const page = withoutWays(made.page);
  const without = { page: withoutWays(pageWith(t, null).page) };
  const brief = / Checked after the shift: [^<]*/g;
  assert.equal(page.match(brief).length, 1, 'in the briefing');
  const bare = page.replaceAll(/\n<div class="followup".*?<\/div>/gs, '').replaceAll(brief, '')
    .replace(new RegExp(`<p><a href="#after-[\\w-]+">${HEADING}</a>\\.</p>`), '');
  assert.equal(bare, without.page);
  for (const name of readdirSync(join(out, 'raw'))) assert.deepEqual(readFileSync(join(out, 'raw', name)), readFileSync(join(RUNS, name)), name);
});

test('without a receipt the page is the same as before', (t) => {
  const { page } = pageWith(t, null);
  assert.doesNotMatch(page, /after the shift|followup/i);
  const empty = pageWith(t, { '2026-12-23-held-by-error.json': '{}', 'README.md': 'x' });
  assert.equal(empty.page, page);
  assert.deepEqual(empty.warnings, [], 'other files of the folder are no receipts of examples');
  const [out, warnings] = [join(root, 'no folder'), []];
  buildSite({ runs: RUNS, out, receipts: join(root, 'nowhere'), warn: (text) => warnings.push(text) });
  assert.equal(readFileSync(join(out, 'nights', `${LONG_NIGHT}.html`), 'utf8'), page);
  assert.deepEqual(warnings, []);
});

test('a receipt for anything but the fix of this night is left out with a warning', (t) => {
  const without = pageWith(t, null).page;
  const others = { repair: 'a'.repeat(40), draft: 50, pull: 47, repo: 'TushxrTxndon/arrow' };
  for (const [key, value] of Object.entries(others)) {
    const { page, warnings } = pageWith(t, { 'examples-pr48.json': { ...real('pr48'), [key]: value } });
    assert.equal(page, without, key);
    assert.equal(warnings.length, 1, key);
    assert.match(warnings[0], /^examples-pr48\.json is left out: /);
  }
});

test('a broken receipt is left out with a warning, and the good one beside it still counts', (t) => {
  const [first, ...rest] = real('pr48').examples;
  const broken = {
    'corrupt JSON': '{"repo"', 'no list': 'null', 'a list': '[]', 'without examples': { ...real('pr48'), examples: [] },
    'without a date': { ...real('pr48'), checkedAt: 'today' }, 'a short commit': { ...real('pr48'), repair: 'a07acf2a' },
    'an unknown verdict': { ...real('pr48'), examples: [{ ...first, verdict: 'great' }, ...rest] },
    'a verdict that its answers do not give': { ...real('pr48'), examples: [{ ...first, verdict: 'regressed' }, ...rest] },
    'without answers': { ...real('pr48'), examples: [{ ...first, answers: {} }, ...rest] },
    'an example that is none': { ...real('pr48'), examples: [null] },
    'without what was expected': { ...real('pr48'), examples: [{ ...first, expect: undefined }, ...rest] },
  };
  for (const [why, content] of Object.entries(broken)) {
    const { page, warnings } = pageWith(t, { 'examples-bad.json': content, 'examples-pr5.json': real('pr5') });
    assert.equal(blockOf(page, 'pr48'), undefined, why);
    assert.ok(blockOf(page, 'pr5'), why);
    assert.equal(warnings.length, 1, why);
    assert.match(warnings[0], /^examples-bad\.json is left out: /, why);
  }
});

test('receipts that cannot be read never stop the build', (t) => {
  const folder = mkdtempSync(join(root, 'odd '));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  mkdirSync(join(folder, 'examples-pr48.json'));
  writeFileSync(join(folder, 'file'), 'x');
  for (const receipts of [folder, join(folder, 'file')]) {
    const warnings = [];
    buildSite({ runs: join(folder, 'nothing'), out: join(folder, 'site'), receipts, warn: (text) => warnings.push(text) });
    assert.equal(warnings.length, 1);
  }
});

test('a regressed or still wrong example comes first and is marked, and the briefing says that instead', (t) => {
  const worse = pageWith(t, { 'examples-pr48.json': changed('same-zone', twice({ value: '5' }), 'regressed') }).page;
  const REGRESSED = "1 example that was right on the author's commit is wrong after the repair.";
  assert.match(blockOf(worse, 'pr48'), /<\/h4>\s*<p><strong data-word="fail">1 example that was right on the author&#39;s commit is wrong after the repair\.<\/strong><\/p>/);
  assert.match(plain(blockOf(worse, 'pr48')), /after the repair\. 7 that were wrong on the author's commit are right after the repair\. 1 that was right stayed right\./);
  assert.equal(doubtOf(worse), `${DOUBT} Checked after the shift: ${REGRESSED}`);

  const wrong = pageWith(t, { 'examples-pr48.json': changed('day-after', twice({ value: '9' }), 'still wrong') }).page;
  assert.match(blockOf(wrong, 'pr48'), /<strong data-word="fail">1 example that was wrong on the author&#39;s commit is still wrong after the repair\.</);
  assert.match(doubtOf(wrong), /Checked after the shift: 1 example that was wrong on the author's commit is still wrong after the repair\.$/);
});

test('an example without a steady answer is not counted as right, and one that is only open proves nothing', (t) => {
  const { page } = pageWith(t, { 'examples-pr48.json': changed('day-after', [{ value: '-9' }, null], 'inconclusive') });
  assert.match(plain(blockOf(page, 'pr48')), /6 examples that were wrong .* 1 gave no steady answer\./);
  assert.match(doubtOf(page), /6 of 6 wrong examples are right now, 2 of 2 stayed right, 1 example gave no steady answer\.$/);
  const receipt = real('pr48');
  const only = (...ids) => pageWith(t, { 'examples-pr48.json': { ...receipt, examples: receipt.examples.filter(({ id }) => ids.includes(id)) } }).page;
  const open = only('half-hour');
  assert.match(plain(blockOf(open, 'pr48')), /2026 1 example is open/);
  assert.equal(doubtOf(open), DOUBT);
  assert.match(doubtOf(only('day-after')), /Checked after the shift: 1 of 1 wrong example is right now\.$/);
  assert.match(doubtOf(only('same-zone')), /Checked after the shift: 1 of 1 right examples stayed right\.$/);
});

test('the newest of two receipts for one fix is shown, with its date in India', (t) => {
  const later = { ...changed('same-zone', twice({ value: '5' }), 'regressed'), checkedAt: '2026-12-24T20:00:00.000Z' };
  const { page, warnings } = pageWith(t, { 'examples-a.json': real('pr48'), 'examples-b.json': later });
  assert.match(blockOf(page, 'pr48'), /<h4>Checked after the shift, 25 December 2026<.*examples-b\.json/s);
  assert.equal(page.split('class="followup"').length, 2);
  assert.match(warnings.join('\n'), /^examples-a\.json is left out: [^\n]*$/);
});

test('a fix that waits behind a question has the block in its case', (t) => {
  const receipt = { ...real('pr48'), pull: 10, draft: 35, repair: '960f78bf7198f7bc8334fa062867a14d44abcea6' };
  const { page, warnings } = pageWith(t, { 'examples-pr10.json': receipt });
  assert.deepEqual(warnings, []);
  assert.match(page, /<li id="flight-pr10-b4555ff1"(?:(?!<li id=).)*<div class="followup" id="after-flight-pr10-b4555ff1">/s);
});

test('nothing that a receipt says becomes markup', (t) => {
  const evil = '"><script>alert(1)</script>\u001B[31m';
  const receipt = { ...real('pr48'), file: evil, image: evil, title: evil, original: evil };
  receipt.examples = receipt.examples.map((example) => ({ ...example, id: evil, say: evil }));
  const { page } = pageWith(t, { 'examples-pr48.json': receipt });
  assert.ok(blockOf(page, 'pr48'));
  assert.equal(page.match(/<script/g).length, pageWith(t, null).page.match(/<script/g).length);
  assert.doesNotMatch(page, /alert\(1\)/);
  const { warnings } = pageWith(t, { 'examples-pr48.json': evil });
  assert.equal(warnings.length, 1);
  assert.ok(!warnings[0].includes('\u001B'));
});

test('the command takes the receipts from docs/receipts', (t) => {
  const folder = mkdtempSync(join(root, 'work '));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  mkdirSync(join(folder, 'runs'));
  mkdirSync(join(folder, 'docs', 'receipts'), { recursive: true });
  writeFileSync(join(folder, 'docs', 'receipts', 'examples-pr48.json'), JSON.stringify(real('pr48')));
  writeFileSync(join(folder, 'runs', `${LONG_NIGHT}-summary.json`), readFileSync(join(RUNS, `${LONG_NIGHT}-summary.json`)));
  assert.equal(main([], { folder, print() {}, warn() {} }), 0);
  assert.ok(blockOf(readFileSync(join(folder, 'site', 'index.html'), 'utf8'), 'pr48'));
});

test('a job that is red for another reason than on the base is not called impossible to reproduce', (t) => {
  const cardOf = (why) => {
    const runs = mkdtempSync(join(root, 'made '));
    t.after(() => rmSync(runs, { recursive: true, force: true, maxRetries: 5 }));
    writeFileSync(join(runs, 'n1-summary.json'), JSON.stringify({ shift: { polls: 1 }, results: [{ id: 'pr1-a', number: 1, status: 'diverted', verdict: 'green', why }] }));
    buildSite({ runs, out: join(runs, 'site'), warn() {} });
    return readFileSync(join(runs, 'site', 'index.html'), 'utf8');
  };
  const why = 'build (3.8) is red on main too, but for another reason. Here: No space left. On main: No network.';
  const other = cardOf(why);
  assert.doesNotMatch(other, /could not be reproduced/);
  assert.match(other, /How we know: The tests pass here, and the red check fails for another reason than on the base\.<.*<dt>In the record<\/dt><dd><p>build \(3\.8\) is red on main too, but for another reason\. Here: No space left\. On main: No network\.</s);
  assert.match(cardOf('The tests pass here, so the failure of unit could not be reproduced.'), /How we know: The tests pass here, so the red check could not be reproduced\./);
});
