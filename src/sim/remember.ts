/**
 * `work`, remembering its answer for each subject until another input differs.
 *
 * The one way the simulation keeps what it worked out until something changes:
 * a world's query results until an entity comes or goes, the tiles under the
 * buildings until the list of them is another. Everything the answer depends
 * on is an input, or is told by one that changes with it (a revision, a key);
 * inputs are compared by identity.
 *
 * An answer lives no longer than its subject, so a world replaced by a load
 * takes everything remembered about it along. Give the subject that lives as
 * long as the answer is wanted: the world, the grid, the list of buildings.
 *
 * Asked dozens of times every game minute, so the inputs, five at most, are
 * named: collecting them into a list to compare them costs more than the rest.
 */
export function remember<S extends object, I extends UpToFive, A>(
  work: (subject: S, ...inputs: I) => A,
): (subject: S, ...inputs: I) => A {
  const kept = new WeakMap<S, Kept<A>>();
  const workOut = work as unknown as (subject: S, ...inputs: unknown[]) => A;
  const ask = (subject: S, a?: unknown, b?: unknown, c?: unknown, d?: unknown, e?: unknown): A => {
    const last = kept.get(subject);
    if (last !== undefined && last.a === a && last.b === b && last.c === c && last.d === d && last.e === e)
      return last.answer;
    const answer = workOut(subject, a, b, c, d, e);
    if (last === undefined) kept.set(subject, { a, b, c, d, e, answer });
    else {
      last.a = a;
      last.b = b;
      last.c = c;
      last.d = d;
      last.e = e;
      last.answer = answer;
    }
    return answer;
  };
  return ask as unknown as (subject: S, ...inputs: I) => A;
}

type UpToFive = readonly unknown[] & { readonly length: 0 | 1 | 2 | 3 | 4 | 5 };

interface Kept<A> {
  a: unknown;
  b: unknown;
  c: unknown;
  d: unknown;
  e: unknown;
  answer: A;
}
