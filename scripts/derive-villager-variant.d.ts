// Hand-written typings for ./derive-villager-variant.js: not generated (tsc runs with noEmit). Guarded by tests/repo-hygiene.test.ts.
/** Types for derive-villager-variant.js. */
export type DeriveOp =
  | {
      op: 'map';
      colours: Record<string, string>;
      fromFoot?: [number, number];
      fromTop?: [number, number];
      interior?: boolean;
      halfWidth?: number;
      beyond?: number;
    }
  | { op: 'sink'; above: number; by: number; byFrame?: number[]; lean?: number }
  | { op: 'stamp'; rows: string[]; colours: Record<string, string>; top: number; front: number; side: number }
  | { op: 'scale'; factor: number };

export interface DeriveFrameData {
  frameWidth: number;
  frameHeight: number;
  frameCount: number;
  directions: number;
  directionOrder?: string[];
}

export function deriveSheet(
  src: { width: number; height: number; rgba: Uint8Array },
  frameData: DeriveFrameData,
  anchor: readonly [number, number] | number[],
  ops: DeriveOp[],
): Uint8Array;
