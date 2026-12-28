/**
 * scripts/provenance.js: every manifest entry's pixellab.id must be a real
 * PixelLab call, found either in the art budget ledger or in a PixelLab tool
 * call/result of a session transcript. Mentions outside PixelLab calls (an
 * agent reading manifest.json, a Bash grep) prove nothing and must not count.
 */
import { describe, expect, it } from 'vitest';
import { auditProvenance, pixellabIdsInTranscript } from '../../scripts/provenance.js';

const A = '1eefca7c-3e4b-4ab8-b0ef-fc9774b396dd';
const B = '88dfb53a-31b8-4483-bead-c6538e044146';
const C = 'b7ed391c-7b80-4744-8659-7a9ddbbd5538';

function line(o: unknown): string {
  return JSON.stringify(o);
}

function toolUse(id: string, name: string, input: unknown): string {
  return line({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
}

function toolResult(id: string, text: string): string {
  return line({
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }] }] },
  });
}

describe('pixellabIdsInTranscript', () => {
  it('collects ids from PixelLab tool results and inputs', () => {
    const jsonl = [
      toolUse('t1', 'mcp__pixellab__create_character', { description: 'wolf' }),
      toolResult('t1', `Character created: ${A}`),
      toolUse('t2', 'mcp__pixellab__get_character', { character_id: B }),
      toolResult('t2', 'ok'),
    ].join('\n');
    expect([...pixellabIdsInTranscript(jsonl)].sort()).toEqual([A, B].sort());
  });

  it('ignores ids that only appear in non-PixelLab tool calls', () => {
    const jsonl = [
      toolUse('t1', 'Read', { file_path: 'assets/manifest.json' }),
      toolResult('t1', `"id": "${A}"`),
      toolUse('t2', 'Bash', { command: `grep ${B} docs` }),
      toolResult('t2', B),
      line({ type: 'user', message: { content: `please use ${C}` } }),
    ].join('\n');
    expect(pixellabIdsInTranscript(jsonl).size).toBe(0);
  });

  it('survives truncated or non-JSON lines', () => {
    const jsonl = ['{"type":"assist', 'not json', toolUse('t1', 'mcp__pixellab__get_balance', { x: A })].join('\n');
    expect([...pixellabIdsInTranscript(jsonl)]).toEqual([A]);
  });
});

describe('auditProvenance', () => {
  const manifest = {
    style: { reference: { file: 'r.png', pixellab: { tool: 'create_image_pro_flash', id: C } } },
    assets: {
      'animal/wolf/walk': { file: 'w.png', pixellab: { tool: 'animate_character', id: B } },
      'character/villager_base': { file: 'v.png', pixellab: { tool: 'create_character', id: A } },
    },
  };

  it('passes when every id is in the ledger or a transcript, and says where', () => {
    const ledger = `| tent \`${C.slice(0, 8)}\` | 5 |`;
    const r = auditProvenance({ manifest, ledger, transcriptIds: new Set([A, B]) });
    expect(r.missing).toEqual([]);
    expect(r.checked).toBe(3);
    expect(r.fromLedger).toBe(1);
    expect(r.fromTranscripts).toBe(2);
  });

  it('fails an id found nowhere, naming the entry', () => {
    const r = auditProvenance({ manifest, ledger: `job \`${C}\``, transcriptIds: new Set([A]) });
    expect(r.missing).toEqual([{ key: 'animal/wolf/walk', id: B, tool: 'animate_character' }]);
  });

  it('does not accept a bare 8-char prefix inside another word of the ledger', () => {
    const r = auditProvenance({ manifest, ledger: `x${C.slice(0, 8)}y ${A} ${B}`, transcriptIds: new Set() });
    expect(r.missing.map((m) => m.key)).toEqual(['style.reference']);
  });

  it('fails an entry with no pixellab provenance at all', () => {
    const bad = { assets: { 'tree/pine/young/Summer': { file: 't.png' } } };
    const r = auditProvenance({ manifest: bad, ledger: '', transcriptIds: new Set() });
    expect(r.missing).toEqual([{ key: 'tree/pine/young/Summer', id: null, tool: null }]);
  });
});
