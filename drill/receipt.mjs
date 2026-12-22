import { findPackageJSON } from 'node:module';
import { release, type } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, writeAtomic } from '../src/files.mjs';
import { git } from './sample.mjs';

const HOME = fileURLToPath(new URL('..', import.meta.url));

/** A copy without its git history can still run the drill. */
async function commitOf(folder) {
  try {
    const commit = await git(['-C', folder, 'rev-parse', 'HEAD']);
    const changes = await git(['-C', folder, 'status', '--porcelain', '--', 'src', 'drill']);
    return changes === '' ? commit : `${commit} with uncommitted changes`;
  } catch {
    return 'unknown';
  }
}

/** The packages may lie in a folder above the checkout, so Node does the looking. */
function omegaVersion(folder) {
  try {
    const path = findPackageJSON('@future-agi/omega-core', join(folder, 'package.json'));
    return (path && readJson(path, {}).version) ?? 'unknown';
  } catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND') return 'unknown';
    throw error;
  }
}

export async function readVersions(folder = HOME) {
  return {
    redeye: await commitOf(folder),
    omega: omegaVersion(folder),
    node: process.version,
    system: `${type()} ${release()} ${process.arch}`,
  };
}

/** Writes `drill-receipt.json` and returns its path. */
export async function writeReceipt(folder, { startedAt, mode, realTirion, verdict, passed, clean, kills }) {
  const path = join(folder, 'drill-receipt.json');
  const receipt = {
    verdict,
    passed,
    mode,
    startedAt,
    finishedAt: new Date().toISOString(),
    versions: await readVersions(),
    standIns: ['GitHub', 'SonarQube', ...(realTirion ? [] : ['Tirion'])],
    clean,
    kills,
  };
  writeAtomic(path, `${JSON.stringify(receipt, null, 2)}\n`);
  return path;
}
