// Hand-written typings for ./provenance.js: not generated (tsc runs with noEmit). Guarded by tests/repo-hygiene.test.ts.
export interface ProvenanceMiss {
  key: string;
  id: string | null;
  tool: string | null;
}

export interface ProvenanceResult {
  checked: number;
  fromLedger: number;
  fromTranscripts: number;
  missing: ProvenanceMiss[];
}

export function pixellabIdsInTranscript(jsonl: string): Set<string>;

export function auditProvenance(input: {
  manifest: unknown;
  ledger: string;
  transcriptIds: Set<string>;
}): ProvenanceResult;
