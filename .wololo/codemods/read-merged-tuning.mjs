// Read the merged tuning (data/tuning.ts) instead of data/sim.json, which now
// holds only the shared part of it. Re-runnable.

export const description = 'Import data/tuning.js instead of data/sim.json';

/** Globs (repo-relative) this codemod may touch. */
export const files = ['src/**/*.ts', 'tests/**/*.ts'];

/** Another step owns this file; it reads only values that stay in data/sim.json. */
const SKIP = 'tests/sim/jobs.test.ts';

/**
 * Return the new source, or undefined to leave the file untouched.
 * @param {string} source
 * @param {{ path: string }} info
 */
export function transform(source, info) {
  const path = info.path.replaceAll('\\', '/');
  if (path.endsWith(SKIP)) return undefined;
  const imported = source.replace(/^(import \w+ from '(?:\.\.\/)+data\/)sim\.json';/gm, "$1tuning.js';");
  let next = imported
    .replaceAll("JSON.parse(readFileSync(join(REPO, 'data', 'sim.json'), 'utf8'))", 'simData')
    .replaceAll("readJson('data', 'sim.json')", 'simData');
  if (next !== imported && !/^import simData /m.test(next)) {
    const last = [...next.matchAll(/^(?:import .*|\} from )'[^']+';\r?\n/gm)].at(-1);
    const at = last.index + last[0].length;
    const eol = last[0].endsWith('\r\n') ? '\r\n' : '\n';
    const up = '../'.repeat(path.split('/').length - 1);
    next = `${next.slice(0, at)}import simData from '${up}data/tuning.js';${eol}${next.slice(at)}`;
  }
  // In src, comments name where a section is tuned.
  if (/(^|\/)src\//.test(path)) next = next.replaceAll('data/sim.json', 'data/tuning.ts');
  return next === source ? undefined : next;
}
