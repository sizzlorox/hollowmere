/**
 * provenance.js: is every manifest entry's art a real PixelLab call?
 *
 * An entry's `pixellab.id` counts as evidenced when it appears in
 *   - the art budget ledger (docs/devlog/art-budget.md), in full or as the
 *     8-character prefix the ledger abbreviates ids to, as a whole word; or
 *   - a session transcript, inside an `mcp__pixellab__*` tool call's input or
 *     its tool result. Ids mentioned anywhere else in a transcript (a Read of
 *     manifest.json, a grep) are not evidence and are ignored.
 *
 * Pure: no file system. scripts/audit-provenance.mjs does the I/O.
 */

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const PIXELLAB_TOOL = 'mcp__pixellab__';

/** Ids in the PixelLab tool calls and results of one JSONL transcript. */
export function pixellabIdsInTranscript(jsonl) {
  const ids = new Set();
  const pixellabCalls = new Set();
  const collect = (value) => {
    for (const m of JSON.stringify(value ?? '').matchAll(UUID)) ids.add(m[0]);
  };
  for (const line of jsonl.split('\n')) {
    if (!line.includes(PIXELLAB_TOOL) && !line.includes('tool_result')) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue; // a truncated line (session cut off mid-write)
    }
    const content = entry?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block?.type === 'tool_use' && String(block.name).startsWith(PIXELLAB_TOOL)) {
        pixellabCalls.add(block.id);
        collect(block.input);
      } else if (block?.type === 'tool_result' && pixellabCalls.has(block.tool_use_id)) {
        collect(block.content);
      }
    }
  }
  return ids;
}

/** Ids the ledger names: full ids and whole-word 8-hex-digit prefixes. */
function ledgerIds(ledger) {
  const full = new Set(ledger.match(UUID) ?? []);
  const short = new Set();
  for (const m of ledger.matchAll(/(?<![0-9a-zA-Z])([0-9a-f]{8})(?![0-9a-zA-Z])/g)) short.add(m[1]);
  for (const id of full) short.add(id.slice(0, 8));
  return { full, short };
}

/** Every [key, entry] with art: the style reference plus every asset. */
function entriesOf(manifest) {
  const out = [];
  if (manifest?.style?.reference) out.push(['style.reference', manifest.style.reference]);
  for (const [key, entry] of Object.entries(manifest?.assets ?? {})) out.push([key, entry]);
  return out;
}

/**
 * @param {{ manifest: object, ledger: string, transcriptIds: Set<string> }} input
 * @returns {{ checked: number, fromLedger: number, fromTranscripts: number,
 *             missing: { key: string, id: string | null, tool: string | null }[] }}
 */
export function auditProvenance({ manifest, ledger, transcriptIds }) {
  const inLedger = ledgerIds(ledger);
  const result = { checked: 0, fromLedger: 0, fromTranscripts: 0, missing: [] };
  for (const [key, entry] of entriesOf(manifest)) {
    result.checked++;
    const id = typeof entry?.pixellab?.id === 'string' ? entry.pixellab.id : null;
    const tool = typeof entry?.pixellab?.tool === 'string' ? entry.pixellab.tool : null;
    if (id !== null && (inLedger.full.has(id) || inLedger.short.has(id.slice(0, 8)))) result.fromLedger++;
    else if (id !== null && transcriptIds.has(id)) result.fromTranscripts++;
    else result.missing.push({ key, id, tool });
  }
  return result;
}
