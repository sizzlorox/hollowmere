// Turn each `const q = new StandingQuery(A, B)` and its `q.rows(world)` into
// `const q = World.standing(A, B)` and `q(world)` (src/sim/ecs.ts), importing
// World as a value and dropping the StandingQuery import. Re-runnable.

export const description = 'Ask standing queries through World.standing';

/** Globs (repo-relative) this codemod may touch. */
export const files = ['src/sim/**/*.ts'];

const DECLARED = /\bconst (\w+) = new StandingQuery\(/g;
const OLD_IMPORT = /^import \{ StandingQuery \} from '((?:\.\.?\/)+)standing-query\.js';\r?\n/m;
const ECS_IMPORT = /^import (type )?\{ ([^}]+) \} from '((?:\.\.?\/)+)ecs\.js';/m;

/** The ecs import with World among its values. */
function importWorld(line, typeOnly, names, from) {
  const all = names.split(',').map((n) => n.trim());
  if (!typeOnly && all.includes('World')) return line;
  const others = all.map((n) => n.replace(/^type /, '')).filter((n) => n !== 'World');
  return `import { ${['World', ...others.map((n) => `type ${n}`)].join(', ')} } from '${from}ecs.js';`;
}

/**
 * Return the new source, or undefined to leave the file untouched.
 * @param {string} source
 */
export function transform(source) {
  const queries = [...source.matchAll(DECLARED)].map((m) => m[1]);
  if (queries.length === 0) return undefined;
  let next = source.replace(DECLARED, 'const $1 = World.standing(');
  for (const name of queries) {
    next = next.replace(new RegExp(`\\b${name}\\.rows\\(`, 'g'), `${name}(`).replace(new RegExp(`\\btypeof ${name}\\.rows\\b`, 'g'), `typeof ${name}`);
  }
  if (!ECS_IMPORT.test(next)) return next.replace(OLD_IMPORT, (line, from) => line.replace('StandingQuery', 'World').replace(`${from}standing-query.js`, `${from}ecs.js`));
  return next.replace(OLD_IMPORT, '').replace(ECS_IMPORT, importWorld);
}
