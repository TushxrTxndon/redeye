import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const RENAME_ATTEMPTS = 5;

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Windows refuses a rename while a scanner or reader holds the target open. */
function renameWithRetry(from, to, { rename, platform, wait }) {
  for (let attempt = 1; ; attempt++) {
    try {
      return rename(from, to);
    } catch (error) {
      const busy = platform === 'win32' && (error.code === 'EPERM' || error.code === 'EBUSY');
      if (!busy || attempt === RENAME_ATTEMPTS) throw error;
      wait(attempt * 20);
    }
  }
}

export function writeAtomic(path, text, { rename = renameSync, platform = process.platform, wait = sleep } = {}) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, text);
    renameWithRetry(temp, path, { rename, platform, wait });
  } finally {
    rmSync(temp, { force: true });
  }
}

export function readJson(path, fallback) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`corrupt JSON in ${path}: ${error.message}`, { cause: error });
  }
}

export function appendLine(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${text}\n`);
}
