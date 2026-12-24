/** Which bucket lines reach a tile of the disaster system's fire grid. */

export class BucketReach {
  /** Every well by its grid coordinates, on the grid or off it, with its
   *  bucket line as a share of a full one (0..1). */
  private readonly wells = new Map<string, { x: number; y: number; share: number }>();

  set(x: number, y: number, share: number): void {
    this.wells.set(`${x},${y}`, { x, y, share });
  }

  delete(x: number, y: number): void {
    this.wells.delete(`${x},${y}`);
  }

  clear(): void {
    this.wells.clear();
  }

  /** The fullest line within `range` steps of (x, y); 0 when none is. */
  at(x: number, y: number, range: number): number {
    let line = 0;
    for (const w of this.wells.values()) {
      if (Math.abs(x - w.x) + Math.abs(y - w.y) <= range) line = Math.max(line, w.share);
    }
    return line;
  }
}
