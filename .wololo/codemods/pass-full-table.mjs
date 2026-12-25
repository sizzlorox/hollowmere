// Pass FULL_TABLE to every economy tick that says nothing about the town's
// meals, now that EconomySystem.tick requires its table. Re-runnable.
import ts from 'typescript';

export const description = 'Pass FULL_TABLE to economy ticks without a table';

/** Globs (repo-relative) this codemod may touch. */
export const files = ['tests/**/*.test.ts'];

const RECEIVERS = new Set(['econ', 'economy', 'clone']);
/** tick(tick, season, population, dayChanged, hearthKg, table) */
const TABLE = 5;
const IMPORT = /^import \{ (EconomySystem\b[^}]*) \} from '((?:\.\.?\/)+src\/sim\/economy\.js)';/m;

/**
 * Return the new source, or undefined to leave the file untouched.
 * @param {string} source
 */
export function transform(source) {
  const file = ts.createSourceFile('test.ts', source, ts.ScriptTarget.Latest, true);
  const edits = [];
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'tick' &&
      RECEIVERS.has(node.expression.expression.getText(file)) &&
      node.arguments.length > 0 &&
      node.arguments.length <= TABLE
    ) {
      const missing = [...Array(TABLE - node.arguments.length).fill('undefined'), 'FULL_TABLE'];
      edits.push({ at: node.arguments.at(-1).getEnd(), text: `, ${missing.join(', ')}` });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (edits.length === 0) return undefined;
  const next = edits.sort((a, b) => b.at - a.at).reduce((s, { at, text }) => s.slice(0, at) + text + s.slice(at), source);
  return next.replace(IMPORT, (line, names, from) => (names.includes('FULL_TABLE') ? line : `import { ${names}, FULL_TABLE } from '${from}';`));
}
