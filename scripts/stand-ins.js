/**
 * stand-ins.js: art made without a paid PixelLab generation, in place of one.
 *
 * The art budget ran out (docs/devlog/art-budget.md, "Remaining art"), so some
 * manifest entries are stand-ins that wait for real generations. Each carries
 *
 *   "standIn": true, "standInReason": "<how it was made and what it waits for>"
 *
 * so the status is machine-readable: `npm run validate-art` counts and lists
 * them, and the renderer counts stand-in frames on screen
 * (window.Hollowmere.standInCount, the screenshot reports).
 *
 * The ledger's definition decides what must be flagged:
 *  - an entry with a `derivation` (made by a script from other art), or
 *  - a `building/...` entry drawn with the free `pixelart_workbench`.
 * An entry may also be flagged for another reason, as long as it gives one.
 */

const WORKBENCH = 'pixelart_workbench';

/** True when the ledger counts this entry as a stand-in, flag or not. */
export function madeWithoutGeneration(key, entry) {
  if (entry.derivation !== undefined) return true;
  return key.startsWith('building/') && entry.pixellab?.tool === WORKBENCH;
}

/** Check one entry's stand-in fields; returns true when it is a stand-in. */
export function checkStandIn(key, entry, err) {
  const { standIn, standInReason } = entry;
  if (standIn !== undefined && standIn !== true) {
    err(`standIn must be true (or absent), got ${JSON.stringify(standIn)}`);
  }
  if (standIn === true && (typeof standInReason !== 'string' || standInReason.trim() === '')) {
    err('a stand-in needs a standInReason: how it was made and what real art it waits for');
  }
  if (standIn !== true && standInReason !== undefined) {
    err('standInReason is set but standIn is not true: flag the entry "standIn": true or drop the reason');
  }
  if (standIn !== true && madeWithoutGeneration(key, entry)) {
    const how = entry.derivation !== undefined ? 'made by a script (derivation)' : `a building drawn with the free ${WORKBENCH}`;
    err(`${how}, so it is a stand-in: add "standIn": true and a standInReason (docs/devlog/art-budget.md, Remaining art)`);
  }
  return standIn === true;
}

/**
 * Report lines for the stand-ins, grouped by fragment:
 *   stand-ins: N (...)
 *     <fragment> (n)
 *       <key>: <reason>
 * @param {{ key: string, source: string, reason: string }[]} standIns
 */
export function standInReport(standIns) {
  const lines = [
    `stand-ins: ${standIns.length} (art made without a paid PixelLab generation; waits for real art, docs/devlog/art-budget.md)`,
  ];
  const bySource = new Map();
  for (const s of standIns) {
    if (!bySource.has(s.source)) bySource.set(s.source, []);
    bySource.get(s.source).push(s);
  }
  for (const [source, list] of [...bySource].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    lines.push(`  ${source} (${list.length})`);
    for (const s of list) lines.push(`    ${s.key}: ${s.reason}`);
  }
  return lines;
}
