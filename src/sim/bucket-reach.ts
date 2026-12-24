/** Which bucket lines reach a tile of the disaster system's fire grid. */

/** A well in grid coordinates, on the grid or off it, and its bucket line as a
 *  share of a full one (0..1). */
export interface ReachingWell {
  readonly x: number;
  readonly y: number;
  readonly share: number;
}

export class BucketReach {
  /** Wells on the grid, by tile index. */
  private readonly near = new Map<number, ReachingWell>();
  private far: ReadonlyArray<ReachingWell> = [];

  /** The well on grid tile `index`, or none there. */
  setTile(index: number, well: ReachingWell | null): void {
    if (well) this.near.set(index, well);
    else this.near.delete(index);
  }

  /** The wells standing beyond the grid; their lines still reach into it. */
  setFar(wells: ReadonlyArray<ReachingWell>): void {
    this.far = wells;
  }

  /** The fullest line within `range` steps of (x, y); 0 when none is. */
  at(x: number, y: number, range: number): number {
    let line = 0;
    for (const wells of [this.near.values(), this.far]) {
      for (const w of wells) {
        if (Math.abs(x - w.x) + Math.abs(y - w.y) <= range) line = Math.max(line, w.share);
      }
    }
    return line;
  }
}
