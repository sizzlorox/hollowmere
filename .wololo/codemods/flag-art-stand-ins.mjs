// Flag every script-derived villager animation as a stand-in (scripts/stand-ins.js):
// "standIn": true plus a standInReason, inserted as the first two fields of the
// entry so the hand formatting of the fragment is kept. Re-runnable: an entry
// that already has standIn is left alone. Building stand-ins are written by
// scripts/building-manifest.js from their spec, not by this codemod.

export const description = 'Flag derived villager animations in the manifest as stand-ins with a reason';

/** Globs (repo-relative) this codemod may touch. */
export const files = ['assets/manifest.d/villager-variants.json', 'assets/manifest.d/villager-work.json'];

function reasonFor(entry) {
  const d = entry.derivation;
  return (
    `made by ${d.script} from ${d.from}, not generated: ` +
    'waits for a paid PixelLab animation (credits ran out; docs/devlog/art-budget.md, Remaining art)'
  );
}

/**
 * Return the new source, or undefined to leave the file untouched.
 * @param {string} source
 * @param {{ path: string }} info
 */
export function transform(source, info) {
  void info;
  const assets = JSON.parse(source).assets;
  let next = source;
  for (const [key, entry] of Object.entries(assets)) {
    if (entry.derivation === undefined || entry.standIn !== undefined) continue;
    const open = `\n    ${JSON.stringify(key)}: {\n`;
    const at = next.indexOf(open);
    if (at < 0 || next.indexOf(open, at + 1) >= 0) throw new Error(`${info.path}: cannot find one opening line for ${key}`);
    const fields = `      "standIn": true,\n      "standInReason": ${JSON.stringify(reasonFor(entry))},\n`;
    next = next.slice(0, at + open.length) + fields + next.slice(at + open.length);
  }
  JSON.parse(next); // still valid JSON
  return next === source ? undefined : next;
}
