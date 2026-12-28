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
    const how =
      entry.derivation !== undefined ? 'made by a script (derivation)' : `a building drawn with the free ${WORKBENCH}`;
    err(
      `${how}, so it is a stand-in: add "standIn": true and a standInReason (docs/devlog/art-budget.md, Remaining art)`,
    );
  }
  return standIn === true;
}

/**
 * A stand-in's pixellab block must not pass for a paid generation of its own:
 *  - it states "chargedGenerations": 0;
 *  - a derived one (derivation.from) carries its source entry's id, borrowed
 *    as the trace, never a fresh id;
 *  - any other stand-in carries no generated (non-stand-in) entry's id.
 * Runs over the whole manifest, since ids are compared across entries.
 * @param {Record<string, any>} assets
 * @param {(key: string, msg: string) => void} err
 */
export function checkStandInIds(assets, err) {
  const generated = new Map(); // pixellab.id -> first generated key with it
  for (const [key, e] of Object.entries(assets)) {
    const id = e?.pixellab?.id;
    if (e?.standIn !== true && typeof id === 'string' && !generated.has(id)) generated.set(id, key);
  }
  for (const [key, e] of Object.entries(assets)) {
    if (e?.standIn !== true) continue;
    const p = e.pixellab ?? {};
    if (p.chargedGenerations !== 0) {
      err(
        key,
        `a stand-in must state pixellab.chargedGenerations 0 (got ${JSON.stringify(p.chargedGenerations)}): it was not a paid generation`,
      );
    }
    if (e.derivation !== undefined) {
      const from = e.derivation?.from;
      const source = typeof from === 'string' ? assets[from] : undefined;
      if (!source) err(key, `derivation.from ${JSON.stringify(from)} is not an entry in the manifest`);
      else if (source.pixellab?.id !== p.id) {
        err(
          key,
          `pixellab.id ${JSON.stringify(p.id)} looks like its own generation: a derived stand-in carries its source ${from}'s id (${JSON.stringify(source.pixellab?.id)})`,
        );
      }
    } else if (generated.has(p.id)) {
      err(
        key,
        `pixellab.id ${JSON.stringify(p.id)} is the id of the generated entry ${generated.get(p.id)}: a stand-in must not pass for that generation`,
      );
    }
  }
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
