import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJunit } from '../src/junit.mjs';

const pytest = `<?xml version="1.0" encoding="utf-8"?>
<testsuites name="pytest tests">
  <testsuite name="pytest" errors="1" failures="1" skipped="1" tests="4">
    <testcase classname="tests.test_math" name="test_add" time="0.001" />
    <testcase classname="tests.test_math" name="test_sub[a&gt;b]"><failure message="assert 1 > 2">def test(): assert a &lt; b</failure></testcase>
    <testcase classname="" name="tests.test_broken"><error message="collection failure"><![CDATA[<boom> </testcase>]]></error></testcase>
    <testcase classname="tests.test_math" name="test_later"><skipped type="pytest.skip" message="later" /></testcase>
  </testsuite>
</testsuites>`;

const node = `<?xml version="1.0" encoding="utf-8"?>
<testsuites>
\t<testsuite name="outer" tests="2">
\t\t<testsuite name="inner &quot;x&quot;" tests="1">
\t\t\t<testcase name="fails &#38; &#x3C;reports&#x3E;" time="0.1" classname="test">
\t\t\t\t<failure type="testCodeFailure" message="boom">
[Error: boom] { code: 'ERR_TEST_FAILURE' }
\t\t\t\t</failure>
\t\t\t</testcase>
\t\t</testsuite>
\t\t<testcase name="passes" classname="test"/>
\t</testsuite>
\t<testcase name="todo" classname="test"><skipped type="todo" message="true"/></testcase>
\t<testcase name="top" classname="test"><system-out>hi</system-out></testcase>
\t<!-- tests 4 -->
</testsuites>`;

test('reads pytest output, leaving out the outer pytest suite', () => {
  assert.deepEqual(parseJunit(pytest), {
    ran: 3,
    failed: ['tests.test_broken', 'tests.test_math > test_sub[a>b]'],
    passed: ['tests.test_math > test_add'],
    messages: {
      'tests.test_broken': 'collection failure\n<boom> </testcase>',
      'tests.test_math > test_sub[a>b]': 'assert 1 > 2\ndef test(): assert a < b',
    },
    error: null,
  });
});

test('reads nested Node output and decodes entities in ids', () => {
  assert.deepEqual(parseJunit(node), {
    ran: 3,
    failed: ['outer > inner "x" > fails & <reports>'],
    passed: ['outer > passes', 'top'],
    messages: { 'outer > inner "x" > fails & <reports>': "boom\n[Error: boom] { code: 'ERR_TEST_FAILURE' }" },
    error: null,
  });
});

test('keeps a nested suite that happens to be called pytest', () => {
  const xml = '<testsuite name="a"><testsuite name="pytest"><testcase name="t"><error/></testcase></testsuite></testsuite>';
  assert.deepEqual(parseJunit(xml).failed, ['a > pytest > t']);
});

test('returns failed ids sorted and unique', () => {
  const failing = (name) => `<testcase name="${name}"><failure/></testcase>`;
  const xml = `<testsuites>${failing('b')}${failing('a')}${failing('b')}</testsuites>`;
  assert.deepEqual(parseJunit(xml).failed, ['a', 'b']);
});

test('returns passed ids sorted and unique, without one that also failed or was skipped', () => {
  const passed = ['b', 'a', 'b', 'c'].map((name) => `<testcase name="${name}"/>`).join('');
  const xml = `<testsuites>${passed}<testcase name="c"><error/></testcase><testcase name="d"><skipped/></testcase></testsuites>`;
  assert.deepEqual(parseJunit(xml).passed, ['a', 'b']);
});

test('a suite in which every test is skipped ran no test', () => {
  const { error, ran } = parseJunit('<testsuites><testcase name="a"><skipped/></testcase></testsuites>');
  assert.deepEqual([error, ran], ['no test ran', 0]);
});

test('sorts failed ids by code unit, whatever the locale', () => {
  const failing = (name) => `<testcase name="${name}"><failure/></testcase>`;
  const xml = `<testsuites>${['é', 'a', 'Z', 'a10', 'a9'].map(failing).join('')}</testsuites>`;
  assert.deepEqual(parseJunit(xml).failed, ['Z', 'a', 'a10', 'a9', 'é']);
});

test('every failed id has a message, bounded and joined when an id repeats', () => {
  const failing = (name, body) => `<testcase name="${name}"><failure>${body}</failure></testcase>`;
  const cdata = '<![CDATA[&lt;raw&gt;]]>';
  const xml = `<testsuites>${failing('a', `1 &lt; 2 ${cdata}`)}${failing('a', 'again')}${failing('long', 'x'.repeat(9000))}${failing('__proto__', '')}</testsuites>`;
  const { failed, messages } = parseJunit(xml);
  assert.deepEqual(Object.keys(messages).sort(), failed);
  assert.equal(messages.a, '1 < 2 &lt;raw&gt;\nagain');
  assert.equal(messages.long.length, 1500);
});

test('reports an error for input that proves nothing', () => {
  const inputs = [
    undefined,
    '',
    'not xml',
    '<testsuites></testsuites>',
    '<html><testcase name="a"/></html>',
    '<testsuites><testcase name="a"/>',
    '<testsuites><testcase name="a"></testsuite></testsuites>',
    '<testsuites><testcase name="a/></testsuites>',
    '<testsuites><testcase name=a/></testsuites>',
    '<testsuites><testcase name="a"/></testsuites><testsuites/>',
    '<testsuites><testcase name="a"/></testsuites>trailing',
    '<testsuites><!-- <testcase name="a"/></testsuites>',
    pytest.slice(0, pytest.length / 2),
  ];
  for (const input of inputs) {
    const run = parseJunit(input);
    assert.ok(run.error, `expected an error for ${input}`);
    assert.deepEqual([run.ran, run.failed, run.passed, run.messages], [0, [], [], {}]);
  }
});
