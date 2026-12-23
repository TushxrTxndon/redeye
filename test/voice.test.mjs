import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, win32 } from 'node:path';
import { test } from 'node:test';
import { main as say } from '../nightdesk/say.mjs';
import { speak } from '../nightdesk/voice.mjs';
import { run as runProgram } from '../src/exec.mjs';

const TEXT = 'Good morning. 22 flights are held on the ground.';

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'redeye-voice-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

function chunk(id, body, size = body.length) {
  const head = Buffer.alloc(8);
  head.write(id, 'latin1');
  head.writeUInt32LE(size, 4);
  return Buffer.concat([head, body, Buffer.alloc(body.length % 2)]);
}

/** What a speech program leaves behind; each option spoils or varies one thing. */
function wav({ tag = 1, channels = 1, rate = 22_050, bits = 16, data = Buffer.alloc(2000, 7), size, before = [], magic = 'RIFF' } = {}) {
  const format = Buffer.alloc(16);
  format.writeUInt16LE(tag, 0);
  format.writeUInt16LE(channels, 2);
  format.writeUInt32LE(rate, 4);
  format.writeUInt32LE(rate * channels * bits / 8, 8);
  format.writeUInt16LE(channels * bits / 8, 12);
  format.writeUInt16LE(bits, 14);
  return chunk(magic, Buffer.concat([Buffer.from('WAVE'), chunk('fmt ', format), ...before, chunk('data', data, size)]));
}

/** A speech program that writes `file` where it was told to, and notes how it was called. */
function speaker(file, calls = []) {
  return async (program, args, options) => {
    calls.push({ program, args, options });
    if (file) writeFileSync(join(options.cwd, 'speech.wav'), file);
    return '';
  };
}

test('the chime and the speech become one valid file, at the rate of the speech', async (t) => {
  const data = Buffer.from(Array.from({ length: 3000 }, (_, index) => index % 251));
  for (const rate of [16_000, 22_050]) {
    const out = join(tempDir(t), 'runs', 'n1-handover.wav');
    // An odd chunk in front of the sound has a byte of padding after it.
    const file = wav({ rate, data, before: [chunk('LIST', Buffer.from('abc'))] });
    assert.equal(await speak({ text: TEXT, out, run: speaker(file), platform: 'linux' }), true);

    const made = readFileSync(out);
    assert.equal(made.toString('latin1', 0, 4) + made.toString('latin1', 8, 16), 'RIFFWAVEfmt ');
    assert.equal(made.readUInt32LE(4), made.length - 8);
    assert.deepEqual([made.readUInt16LE(20), made.readUInt16LE(22), made.readUInt16LE(34)], [1, 1, 16]);
    assert.deepEqual([made.readUInt32LE(24), made.readUInt32LE(28), made.readUInt16LE(32)], [rate, rate * 2, 2]);
    assert.equal(made.toString('latin1', 36, 40), 'data');
    assert.equal(made.readUInt32LE(40), made.length - 44);
    assert.deepEqual(made.subarray(-data.length), data);

    const chime = made.subarray(44, -data.length);
    const seconds = chime.length / 2 / rate;
    assert.ok(seconds > 0.5 && seconds < 2, `the chime takes ${seconds} s`);
    assert.ok(chime.some((byte) => byte !== 0));
  }
});

test('the chime has two tones, the second one lower', async (t) => {
  const out = join(tempDir(t), 'x.wav');
  const data = Buffer.alloc(2);
  await speak({ text: TEXT, out, run: speaker(wav({ data })), platform: 'linux' });
  const chime = readFileSync(out).subarray(44, -data.length);
  const crossings = (from) => {
    let found = 0;
    for (let index = from; index < from + 4000; index += 1) {
      if (chime.readInt16LE(index * 2) < 0 !== chime.readInt16LE(index * 2 + 2) < 0) found += 1;
    }
    return found;
  };
  assert.ok(crossings(0) > crossings(9000) && crossings(9000) > 50);
});

test('each system uses its own program, by its full path, with the text on stdin only', async (t) => {
  const programs = { win32: /\\powershell\.exe$/, darwin: /^\/usr\/bin\/say$/, linux: /^\/usr\/bin\/espeak-ng$/ };
  for (const [platform, program] of Object.entries(programs)) {
    const calls = [];
    const out = join(tempDir(t), 'x.wav');
    assert.equal(await speak({ text: TEXT, out, run: speaker(wav(), calls), platform }), true);
    assert.equal(calls.length, 1);
    const [call] = calls;
    const shown = platform === 'win32' ? call.program.replaceAll('/', '\\') : call.program;
    assert.match(shown, program);
    assert.ok(platform === 'win32' ? win32.isAbsolute(shown) : isAbsolute(shown));
    assert.equal(call.options.input, TEXT);
    assert.ok(call.options.timeoutMs > 0);
    assert.ok(!call.args.join(' ').includes('Good morning') && !call.args.join(' ').includes(out));
    assert.equal(existsSync(call.options.cwd), false, 'the work folder is removed');
  }
});

test('commands to the voice inside the text are taken out', async (t) => {
  const calls = [];
  const text = 'PR 5 [[slnc 90000]] is\u001B ready.\nBye.';
  await speak({ text, out: join(tempDir(t), 'x.wav'), run: speaker(wav(), calls), platform: 'darwin' });
  assert.equal(calls[0].options.input, 'PR 5 slnc 90000 is ready. Bye.');
});

test('a speech file that is not what was asked for is refused, and nothing is left behind', async (t) => {
  const files = {
    missing: null,
    empty: Buffer.alloc(0),
    'cut in its header': wav().subarray(0, 30),
    'cut in its sound': wav().subarray(0, -100),
    'not RIFF': wav({ magic: 'RIFX' }),
    'not WAVE': Buffer.from(wav()).fill('AIFF', 8, 12),
    'not PCM': wav({ tag: 3 }),
    stereo: wav({ channels: 2 }),
    '8 bits': wav({ bits: 8 }),
    'absurd rate': wav({ rate: 0 }),
    'no sound': wav({ data: Buffer.alloc(0) }),
    'half a sample': wav({ data: Buffer.alloc(3) }),
    'a length that was never filled in': wav({ size: 0x7FFFF000 }),
  };
  for (const [name, file] of Object.entries(files)) {
    const dir = tempDir(t);
    assert.equal(await speak({ text: TEXT, out: join(dir, 'x.wav'), run: speaker(file), platform: 'linux' }), false, name);
    assert.deepEqual(readdirSync(dir), [], name);
  }
});

test('a failure answers false, throws nothing and keeps an older recording', async (t) => {
  const dir = tempDir(t);
  const out = join(dir, 'x.wav');
  writeFileSync(out, 'old');
  let folder;
  const broken = async (program, args, { cwd }) => {
    folder = cwd;
    writeFileSync(join(cwd, 'speech.wav'), wav());
    throw new Error('no voice is installed');
  };
  assert.equal(await speak({ text: TEXT, out, run: broken, platform: 'linux' }), false);
  assert.equal(existsSync(folder), false);
  assert.equal(readFileSync(out, 'utf8'), 'old');
  assert.deepEqual(readdirSync(dir), ['x.wav']);

  // A folder in the place of the file.
  assert.equal(await speak({ text: TEXT, out: dir, run: speaker(wav()), platform: 'linux' }), false);
});

test('without words or a known system no program is started', async (t) => {
  const calls = [];
  const out = join(tempDir(t), 'x.wav');
  const run = speaker(wav(), calls);
  for (const text of ['', ' \n', '[[]]', undefined, null]) assert.equal(await speak({ text, out, run, platform: 'linux' }), false);
  assert.equal(await speak({ text: TEXT, out, run, platform: 'aix' }), false);
  assert.equal(await speak(), false);
  assert.equal(calls.length, 0);
});

/** Runs `npm run say` in a folder of its own, with a voice that notes what it was given. */
function sayer(t, files = {}, works = true) {
  const runsDir = tempDir(t);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(runsDir, name), text);
  const [heard, said] = [[], []];
  const voice = async ({ text, out }) => {
    heard.push(text);
    if (works) writeFileSync(out, 'new');
    return works;
  };
  return { runsDir, heard, said, run: (...args) => say(args, { runsDir, print: (text) => said.push(text), speak: voice }) };
}

test('say reads the handover of one night into its recording, and never over an older one', async (t) => {
  const { runsDir, heard, said, run } = sayer(t, { 'n1-handover.txt': TEXT, 'n2-handover.txt': 'Another.' });
  assert.equal(await run('n1'), 0);
  assert.deepEqual(heard, [TEXT]);
  assert.match(said.at(-1), /n1-handover\.wav/);
  assert.deepEqual(readdirSync(runsDir), ['n1-handover.txt', 'n1-handover.wav', 'n2-handover.txt']);

  writeFileSync(join(runsDir, 'n1-handover.wav'), 'old');
  assert.equal(await run('n1'), 1);
  assert.match(said.at(-1), /n1-handover\.wav is there already.*not overwritten/);
  assert.equal(readFileSync(join(runsDir, 'n1-handover.wav'), 'utf8'), 'old');
  assert.equal(heard.length, 1);
});

test('say takes one plain run id and nothing else', async (t) => {
  const { runsDir, heard, said, run } = sayer(t, { 'n1-handover.txt': TEXT });
  for (const args of [[], ['n1', 'n1'], [''], ['--help'], ['../n1'], ['runs/n1'], [String.raw`..\n1`], ['n1.x'], ['n1\n']]) {
    assert.equal(await run(...args), 2, JSON.stringify(args));
    assert.match(said.at(-1), /^Usage: npm run say/);
  }
  assert.equal(heard.length, 0);
  assert.deepEqual(readdirSync(runsDir), ['n1-handover.txt']);
});

test('say admits a missing handover, an empty one and a voice that does not work', async (t) => {
  const { runsDir, heard, said, run } = sayer(t, { 'empty-handover.txt': ' \n', 'n1-handover.txt': TEXT }, false);
  assert.equal(await run('n9'), 1);
  assert.match(said.at(-1), /no .*n9-handover\.txt/);
  assert.equal(await run('empty'), 1);
  assert.match(said.at(-1), /empty-handover\.txt is empty/);
  assert.equal(heard.length, 0);
  assert.equal(await run('n1'), 1);
  assert.match(said.at(-1), /voice of this computer did not work/);
  assert.deepEqual(readdirSync(runsDir), ['empty-handover.txt', 'n1-handover.txt']);
});

test('a speech program that hangs is ended after the time limit', async (t) => {
  const dir = tempDir(t);
  let error;
  const run = (program, args, options) =>
    runProgram(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], options).catch((caught) => {
      error = caught;
      throw caught;
    });
  assert.equal(await speak({ text: TEXT, out: join(dir, 'x.wav'), run, platform: 'linux', timeoutMs: 300 }), false);
  assert.equal(error.code, 'ETIMEDOUT');
  assert.deepEqual(readdirSync(dir), []);
});
