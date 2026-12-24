// Replace each script's own "was I started?" comparison of process.argv[1]
// with isMain(import.meta.url) (scripts/is-main.mjs), and drop the path and
// url imports that only the comparison used. Re-runnable.

export const description = 'Ask scripts/is-main.mjs whether a script was started';

/** Globs (repo-relative) this codemod may touch. */
export const files = ['scripts/*.mjs', 'scripts/*.js', 'scripts/*.mts'];

const GUARD = /^if \(process\.argv\[1\] && .*?(?:\.href|fileURLToPath\(import\.meta\.url\))\)/m;
const IMPORT = /^import \{ ([^}]+) \} from '(node:path|node:url)';\r?\n/gm;
const DROPPABLE = new Set(['resolve', 'pathToFileURL', 'fileURLToPath']);

/**
 * Return the new source, or undefined to leave the file untouched.
 * @param {string} source
 * @param {{ path: string }} info
 */
export function transform(source, info) {
  if (info.path.endsWith('is-main.mjs') || !GUARD.test(source)) return undefined;
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  let next = source.replace(GUARD, 'if (isMain(import.meta.url))');
  const body = next.replace(IMPORT, '');
  next = next.replace(IMPORT, (line, names, from) => {
    const kept = names.split(',').map((n) => n.trim()).filter((n) => !DROPPABLE.has(n) || new RegExp(`\\b${n}\\b`).test(body));
    return kept.length === 0 ? '' : `import { ${kept.join(', ')} } from '${from}';${eol}`;
  });
  // After the last import statement, single-line or the closing line of a list.
  const imports = [...next.matchAll(/^(?:import .*|\} from )'[^']+';\r?\n/gm)];
  const last = imports.at(-1);
  if (!last) throw new Error(`${info.path}: no import to put isMain after`);
  const at = last.index + last[0].length;
  return `${next.slice(0, at)}import { isMain } from './is-main.mjs';${eol}${next.slice(at)}`;
}
