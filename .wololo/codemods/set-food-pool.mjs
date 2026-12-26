// SimState.food only reads the economy's books: a test that assigned it now
// says setFoodPool(<town>.economy, kg) (tests/food-pool.ts). Re-runnable.
import ts from 'typescript';

export const description = 'Set the food pool through the economy in tests';

/** Globs (repo-relative) this codemod may touch. */
export const files = ['tests/**/*.test.ts'];

const LAST_IMPORT = /^(?:import .*|\} from )'[^']+';\r?\n/gm;

/**
 * Return the new source, or undefined to leave the file untouched.
 * @param {string} source
 * @param {{ path: string }} info
 */
export function transform(source, info) {
  const file = ts.createSourceFile('test.ts', source, ts.ScriptTarget.Latest, true);
  const edits = [];
  const visit = (node) => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      node.left.name.text === 'food' &&
      ts.isPropertyAccessExpression(node.left.expression) &&
      node.left.expression.name.text === 'state'
    ) {
      const town = node.left.expression.expression.getText(file);
      edits.push({ from: node.getStart(file), to: node.getEnd(), text: `setFoodPool(${town}.economy, ${node.right.getText(file)})` });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (edits.length === 0) return undefined;
  const next = edits.sort((a, b) => b.from - a.from).reduce((s, { from, to, text }) => s.slice(0, from) + text + s.slice(to), source);
  if (/import \{[^}]*\bsetFoodPool\b/.test(next)) return next;
  const eol = next.includes('\r\n') ? '\r\n' : '\n';
  const last = [...next.matchAll(LAST_IMPORT)].at(-1);
  const at = last.index + last[0].length;
  const depth = info.path.replaceAll('\\', '/').split('/').length - 2;
  return `${next.slice(0, at)}import { setFoodPool } from '${depth === 0 ? './' : '../'.repeat(depth)}food-pool.js';${eol}${next.slice(at)}`;
}
