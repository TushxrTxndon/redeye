import { byCodeUnit } from './order.mjs';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
// Markup that carries no elements. '<!' must stay after the longer '<!' openers.
const IGNORED = [['<!--', '-->'], ['<![CDATA[', ']]>'], ['<?', '?>'], ['<!', '>']];
const OUTCOMES = { failure: 'failed', error: 'failed', skipped: 'skipped' };
const ROOTS = new Set(['testsuites', 'testsuite']);
const MESSAGE_LIMIT = 1500;

function malformed() {
  throw new Error('malformed junit XML');
}

function decodeEntity(whole, body) {
  if (!body.startsWith('#')) return ENTITIES[body] ?? whole;
  const code = body.startsWith('#x') ? Number.parseInt(body.slice(2), 16) : Number(body.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
}

const decode = (text) => text.replaceAll(/&(#x[\da-fA-F]+|#\d+|[a-z]+);/g, decodeEntity);

function parseAttributes(source) {
  const attributes = {};
  let from = 0;
  for (const match of source.matchAll(/"[^"]*"|'[^']*'/g)) {
    const key = source.slice(from, match.index).trim();
    if (!key.endsWith('=')) malformed();
    attributes[key.slice(0, -1).trim()] = decode(match[0].slice(1, -1));
    from = match.index + match[0].length;
  }
  if (!['', '/'].includes(source.slice(from).trim())) malformed();
  return attributes;
}

// Index of the '>' that ends the tag opened at `start`; a '>' inside quotes does not count.
function tagEnd(xml, start) {
  let quote = '';
  for (let i = start + 1; i < xml.length; i += 1) {
    const char = xml[i];
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '>') {
      return i;
    } else if (char === '<') {
      break;
    }
  }
  return malformed();
}

function parseTag(body) {
  const match = /^(\/?)([A-Za-z_][\w:.-]*)(?=[\s/]|$)/.exec(body) ?? malformed();
  const [head, slash, name] = match;
  const closing = slash === '/';
  const rest = body.slice(head.length);
  if (closing && rest.trim()) malformed();
  return { name, closing, selfClosing: body.endsWith('/'), attributes: parseAttributes(rest), content: '', messages: [] };
}

function* scan(xml) {
  let at = 0;
  while (at < xml.length) {
    const start = xml.indexOf('<', at);
    if (start === -1) break;
    yield { text: decode(xml.slice(at, start)) };
    const ignored = IGNORED.find(([open]) => xml.startsWith(open, start));
    if (ignored) {
      const [open, close] = ignored;
      const end = xml.indexOf(close, start + open.length);
      if (end === -1) malformed();
      if (open === '<![CDATA[') yield { text: xml.slice(start + open.length, end) };
      at = end + close.length;
    } else {
      const end = tagEnd(xml, start);
      yield parseTag(xml.slice(start + 1, end));
      at = end + 1;
    }
  }
  yield { text: xml.slice(at) };
}

function testId(ancestors, { classname, name }) {
  const suites = ancestors.filter((node) => node.name === 'testsuite').map((node) => node.attributes.name);
  if (suites[0] === 'pytest') suites.shift();
  const group = classname === 'test' ? '' : classname;
  return [...suites, group, name].filter(Boolean).join(' > ');
}

function collectCases(xml) {
  const cases = [];
  const stack = [];
  let rooted = false;

  const open = (tag) => {
    const parent = stack.at(-1);
    if (!parent) {
      if (rooted || !ROOTS.has(tag.name)) malformed();
      rooted = true;
    }
    const outcome = OUTCOMES[tag.name];
    if (outcome && parent?.name === 'testcase') parent[outcome] = true;
    stack.push(tag);
  };

  const close = (name) => {
    const node = stack.pop();
    if (node?.name !== name) malformed();
    const parent = stack.at(-1);
    if (OUTCOMES[name] === 'failed') parent?.messages.push(node.attributes.message, node.content.trim());
    if (name !== 'testcase') return;
    const message = node.messages.filter(Boolean).join('\n');
    cases.push({ id: testId(stack, node.attributes), failed: node.failed, skipped: node.skipped, message });
  };

  for (const token of scan(xml)) {
    if (token.text !== undefined) {
      if (stack.length) stack.at(-1).content += token.text;
      else if (token.text.trim()) malformed();
      continue;
    }
    if (!token.closing) open(token);
    if (token.closing || token.selfClosing) close(token.name);
  }
  if (stack.length) malformed();
  return cases;
}

const unusable = (error) => ({ ran: 0, failed: [], passed: [], messages: {}, error });

// Tests can share an id, and pytest reports a failed teardown as a second case.
function failureTexts(failures) {
  const texts = new Map();
  for (const { id, message } of failures) {
    texts.set(id, [texts.get(id), message].filter(Boolean).join('\n').slice(0, MESSAGE_LIMIT));
  }
  return texts;
}

export function parseJunit(xml) {
  let cases;
  try {
    cases = collectCases(String(xml ?? ''));
  } catch (error) {
    return unusable(error.message);
  }
  if (!cases.length) return unusable('no tests reported');
  const ran = cases.filter((test) => !test.skipped);
  if (!ran.length) return unusable('no test ran');
  const texts = failureTexts(ran.filter((test) => test.failed));
  const passed = new Set(ran.map(({ id }) => id).filter((id) => !texts.has(id)));
  return {
    ran: ran.length, failed: [...texts.keys()].sort(byCodeUnit), passed: [...passed].sort(byCodeUnit),
    messages: Object.fromEntries(texts), error: null,
  };
}
