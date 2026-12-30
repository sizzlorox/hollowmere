/**
 * Merges the tuning pieces (data/tuning.d) into one object. Sections merge key
 * by key and lists of named entries (nameOf) are joined, so a piece can add to a
 * section or a list another piece started. A value has one owner: giving the
 * same one twice throws, whichever piece comes first.
 */
type Section = Record<string, unknown>;
type KeyOf<Pieces> = Pieces extends unknown ? keyof Pieces : never;
type ValueAt<Pieces, K extends PropertyKey> = Pieces extends unknown
  ? K extends keyof Pieces
    ? Pieces[K]
    : never
  : never;

/** One type for a joined list's entries: a key that only some of them have is optional. */
type AnyOf<Entry> = [Entry] extends [readonly unknown[]]
  ? Entry
  : [Entry] extends [object]
    ? EachAnyOf<Pick<Entry, keyof Entry>> & {
        [K in Exclude<KeyOf<Entry>, keyof Entry>]?: AnyOf<ValueAt<Entry, K>>;
      }
    : Entry;
type EachAnyOf<Entry> = { [K in keyof Entry]: AnyOf<Entry[K]> };

/** What the pieces of the union `Pieces` make together. */
export type Composed<Pieces> = [Pieces] extends [readonly unknown[]]
  ? AnyOf<Pieces[number]>[]
  : [Pieces] extends [object]
    ? { [K in KeyOf<Pieces>]: Composed<ValueAt<Pieces, K>> }
    : Pieces;

const isSection = (value: unknown): value is Section =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
/** Goods and buildings go by their id, recipes by what they make. */
const nameOf = (entry: unknown): unknown => (isSection(entry) ? (entry.id ?? entry.outputId) : undefined);
const isNamed = (entry: unknown): boolean => typeof nameOf(entry) === 'string';
/** A list is one of named entries when any of its entries has a name. */
const isEntryList = (value: unknown): value is unknown[] =>
  Array.isArray(value) && (value.length === 0 || value.some(isNamed));

function join(a: unknown[], b: unknown[], path: string): unknown[] {
  const names = new Set(a.map(nameOf));
  for (const entry of b) {
    if (!isNamed(entry)) throw new Error(`tuning ${path}: ${JSON.stringify(entry)} has no id or outputId`);
    const name = nameOf(entry);
    if (names.has(name)) throw new Error(`tuning ${path}[${name}] is given twice: keep one`);
    names.add(name);
  }
  return [...a, ...b];
}

/** `value` as the first to be given at `path`, held to the same rules as what joins it. */
function first(value: unknown, path: string): unknown {
  if (isSection(value)) return merge({}, value, path);
  return isEntryList(value) ? join([], value, path) : value;
}

function merge(a: unknown, b: unknown, path: string): unknown {
  if (isSection(a) && isSection(b)) {
    const merged: Section = { ...a };
    for (const [key, value] of Object.entries(b)) {
      const at = path === '' ? key : `${path}.${key}`;
      merged[key] = Object.hasOwn(a, key) ? merge(a[key], value, at) : first(value, at);
    }
    return merged;
  }
  if (isEntryList(a) && Array.isArray(b) && b.every(isSection)) return join(a, b, path);
  throw new Error(`tuning ${path} is given twice: keep one`);
}

export function composeTuning<Piece extends object>(...pieces: Piece[]): Composed<Piece> {
  return pieces.reduce<unknown>((all, piece) => merge(all, piece, ''), {}) as Composed<Piece>;
}
