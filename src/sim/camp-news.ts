/** What the chronicle says when the camp's tents are struck or pitched. Pure. */

/** One villager's home index before and after the town spread its homes. */
export interface HomeMove {
  readonly from: number | null;
  readonly to: number | null;
  /** Died since the homes were last spread. */
  readonly dead: boolean;
}

export interface CampNews {
  /** The first tent the line is about. */
  readonly tent: number;
  readonly text: string;
}

const tentsAre = (n: number): string => (n === 1 ? 'A tent is' : `${n} tents are`);
const people = (n: number): string => `${n} ${n === 1 ? 'person' : 'people'}`;

/** Why the `struck` tents emptied: where their dwellers went. */
function whyStruck(moves: readonly HomeMove[], struck: readonly number[], tents: number): string {
  const left = moves.filter((m) => m.from !== null && struck.includes(m.from));
  const alive = left.filter((m) => !m.dead);
  const toHouses = alive.flatMap((m) => (m.to !== null && m.to >= tents ? [m.to] : []));
  const toTents = alive.flatMap((m) => (m.to !== null && m.to < tents ? [m.to] : []));
  const homeless = alive.filter((m) => m.to === null).length;
  const died = left.length - alive.length;
  const why: string[] = [];
  /** `n` with who they are and what they do; short after the first. */
  const tell = (n: number, one: string, many: string, short = n === 1 ? one : many): void => {
    if (n > 0) why.push(why.length === 0 ? `${people(n)} ${n === 1 ? one : many}` : `${n} ${short}`);
  };
  const into = (homes: number[], one: string, many: string): void => {
    const where = new Set(homes).size === 1 ? one : many;
    tell(homes.length, `moves ${where}`, `move ${where}`, where);
  };
  into(toHouses, 'into a house', 'into houses');
  into(toTents, 'into another tent', 'into other tents');
  tell(homeless, 'is left without a home', 'are left without a home');
  tell(died, 'has died', 'have died');
  return why.join(', ');
}

/** A line for the tents `moves` struck and a line for those it pitched. Homes
 *  below `tents` are tents, the rest houses. */
export function campNews(moves: readonly HomeMove[], tents: number): CampNews[] {
  const lived = (homes: ReadonlyArray<number | null>): Set<number> =>
    new Set(homes.filter((h): h is number => h !== null && h < tents));
  const before = lived(moves.map((m) => m.from));
  const after = lived(moves.map((m) => m.to));
  const struck = [...before].filter((t) => !after.has(t)).sort((a, b) => a - b);
  const pitched = [...after].filter((t) => !before.has(t)).sort((a, b) => a - b);
  const out: CampNews[] = [];
  if (struck.length > 0) {
    out.push({ tent: struck[0], text: `${tentsAre(struck.length)} struck: ${whyStruck(moves, struck, tents)}` });
  }
  if (pitched.length > 0) {
    const campers = moves.filter((m) => m.to !== null && pitched.includes(m.to)).length;
    out.push({
      tent: pitched[0],
      text: `${tentsAre(pitched.length)} pitched: no house has room for ${people(campers)}`,
    });
  }
  return out;
}
