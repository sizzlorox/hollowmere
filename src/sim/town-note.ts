/** A dated line a town system logs for the chronicle, and the tile it is about. */
export interface TownNote {
  readonly tick: number;
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

/** Whether `value`, from a save, is a log of notes. */
export function isTownLog(value: unknown): value is TownNote[] {
  return (
    Array.isArray(value) &&
    value.every((n: TownNote | null) => typeof n?.text === 'string' && [n.tick, n.x, n.y].every(Number.isInteger))
  );
}
