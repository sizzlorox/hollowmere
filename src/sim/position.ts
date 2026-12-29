/**
 * World-space position for simulation entities (villagers, stockpiles, item
 * piles). Coordinates are tile coordinates on the procedural world grid.
 *
 * Kept separate from the renderer so the simulation stays pure TypeScript with
 * no DOM and runs identically headless in Node and in the Web Worker.
 *
 * Deterministic: plain numbers, no Math.random, no Date.now.
 */
export class Position {
  x: number;
  y: number;

  constructor(...args: unknown[]) {
    const [source] = args as [{ x?: number; y?: number } | undefined];
    this.x = source?.x ?? 0;
    this.y = source?.y ?? 0;
  }

  /** Manhattan distance to another position. */
  distanceTo(other: Position): number {
    return Math.abs(this.x - other.x) + Math.abs(this.y - other.y);
  }

  /** True when this position equals `other`. */
  equals(other: Position): boolean {
    return this.x === other.x && this.y === other.y;
  }

  clone(): Position {
    return new Position({ x: this.x, y: this.y });
  }
}

export const MAX_SAVED_COORDINATE = 1e9;

/** Why a saved position cannot be stood on; undefined when it can. */
export function savedPositionProblem({ x, y }: { x?: unknown; y?: unknown }): string | undefined {
  for (const [axis, at] of Object.entries({ x, y })) {
    if (!Number.isInteger(at) || Math.abs(at as number) > MAX_SAVED_COORDINATE) return `${axis} is not a whole tile`;
  }
  return undefined;
}

/** One number per tile, for sets and maps of tiles (maps are far narrower than
 *  65536 tiles): much cheaper than an "x,y" string where a whole town or map
 *  is gone over. */
export function tileKey(x: number, y: number): number {
  return x * 65536 + y;
}
