import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inSystem32, run as runProgram } from '../src/exec.mjs';
import { writeAtomic } from '../src/files.mjs';
import { flatten } from './text.mjs';

const TIMEOUT_MS = 60_000;
const SPEECH = 'speech.wav';
const RATE = 22_050; // asked for where a program lets us; what it really used is read from its file
const RATES = { lowest: 8000, highest: 48_000 };
const PCM = 1;
const SAMPLE_BYTES = 2;
const HEADER_BYTES = 44;

// An airport's "bing, bong", then a breath before the first word.
const TONES = [{ hertz: 880, seconds: 0.4 }, { hertz: 659, seconds: 0.7 }];
const PAUSE_SECONDS = 0.3;
const LOUDNESS = 0.35;
const ATTACK_SECONDS = 0.01;
const FADE = 5;

// The text comes on stdin as UTF-8, which Windows PowerShell would not assume. The file goes to the current folder.
const WINDOWS_SPEECH = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Speech',
  '$text = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.UTF8Encoding]::new($false)).ReadToEnd()',
  `$format = [Speech.AudioFormat.SpeechAudioFormatInfo]::new(${RATE}, 'Sixteen', 'Mono')`,
  '$voice = [Speech.Synthesis.SpeechSynthesizer]::new()',
  `try { $voice.SetOutputToWaveFile((Join-Path $PWD.ProviderPath '${SPEECH}'), $format); $voice.Speak($text) } finally { $voice.Dispose() }`,
].join('; ');

const SPEAKERS = new Map([
  ['win32', [inSystem32('WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_SPEECH]]],
  ['darwin', ['/usr/bin/say', ['-f', '-', '-o', SPEECH, '--file-format=WAVE', `--data-format=LEI16@${RATE}`]]],
  ['linux', ['/usr/bin/espeak-ng', ['--stdin', '-b', '1', '-w', SPEECH]]],
]);

/** `say` and `espeak-ng` take what stands in double square brackets for commands. */
const speakable = (text) => flatten(flatten(text).replaceAll(/[[\]]/g, ' '));

/** The chunks of a WAV file by name. One that ends after the file does was cut off, and is an error. */
function chunksOf(file) {
  if (file.toString('latin1', 0, 4) !== 'RIFF' || file.toString('latin1', 8, 12) !== 'WAVE') throw new Error('not a WAV file');
  const chunks = new Map();
  for (let at = 12; at + 8 <= file.length;) {
    const start = at + 8;
    const end = start + file.readUInt32LE(at + 4);
    if (end > file.length) throw new Error('the WAV file is cut off');
    chunks.set(file.toString('latin1', at, at + 4), file.subarray(start, end));
    at = end + (end - start) % 2; // chunks start at even places
  }
  return chunks;
}

/** The sound of a WAV file and its rate, provided that it is 16-bit mono PCM like the chime. */
function readSpeech(file) {
  const chunks = chunksOf(file);
  const format = chunks.get('fmt ');
  const data = chunks.get('data');
  if (!format || !data?.length || data.length % SAMPLE_BYTES !== 0) throw new Error('the WAV file has no whole sound');
  const [tag, channels, bits] = [0, 2, 14].map((place) => format.readUInt16LE(place));
  const rate = format.readUInt32LE(4);
  const isOurs = tag === PCM && channels === 1 && bits === SAMPLE_BYTES * 8 && rate >= RATES.lowest && rate <= RATES.highest;
  if (!isOurs) throw new Error('the WAV file is not 16-bit mono PCM');
  return { data, rate };
}

/** How long a WAV file plays, or null when it does not say so. */
export function wavSeconds(file) {
  try {
    const chunks = chunksOf(file);
    const seconds = chunks.get('data').length / chunks.get('fmt ').readUInt32LE(8);
    return Number.isFinite(seconds) ? seconds : null;
  } catch {
    return null;
  }
}

function tone({ hertz, seconds }, rate) {
  const samples = Buffer.alloc(Math.round(seconds * rate) * SAMPLE_BYTES);
  for (let at = 0; at < samples.length; at += SAMPLE_BYTES) {
    const time = at / SAMPLE_BYTES / rate;
    // Without the short attack, and an end near silence, each tone would click.
    const volume = LOUDNESS * Math.min(1, time / ATTACK_SECONDS) * Math.exp(-FADE * time / seconds);
    samples.writeInt16LE(Math.round(32_767 * volume * Math.sin(2 * Math.PI * hertz * time)), at);
  }
  return samples;
}

const chime = (rate) => [...TONES.map((each) => tone(each, rate)), Buffer.alloc(Math.round(PAUSE_SECONDS * rate) * SAMPLE_BYTES)];

function toWav(parts, rate) {
  const data = Buffer.concat(parts);
  const header = Buffer.alloc(HEADER_BYTES);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(HEADER_BYTES - 8 + data.length, 4);
  header.write('WAVEfmt ', 8, 'latin1');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(PCM, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * SAMPLE_BYTES, 28);
  header.writeUInt16LE(SAMPLE_BYTES, 32);
  header.writeUInt16LE(SAMPLE_BYTES * 8, 34);
  header.write('data', 36, 'latin1');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** Works in a folder of its own, so that the program writes nothing next to `out`. */
async function record([program, args], { input, run, timeoutMs }) {
  const cwd = await mkdtemp(join(tmpdir(), 'redeye-voice-'));
  try {
    await run(program, args, { cwd, input, timeoutMs });
    return readSpeech(await readFile(join(cwd, SPEECH)));
  } finally {
    // A program that was just ended can hold its file for a moment on Windows. What stays is only a temp file.
    await rm(cwd, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}

/**
 * Writes `text`, spoken by the voice of the system after a chime, to the WAV file `out`. Resolves to whether it did:
 * the night is over by then, and a missing voice must not cost it its report.
 */
export async function speak({ text, out, run = runProgram, platform = process.platform, timeoutMs = TIMEOUT_MS } = {}) {
  const speaker = SPEAKERS.get(platform);
  try {
    const input = speakable(text);
    if (!speaker || !input) return false;
    const { data, rate } = await record(speaker, { input, run, timeoutMs });
    writeAtomic(out, toWav([...chime(rate), data], rate));
    return true;
  } catch {
    return false;
  }
}
