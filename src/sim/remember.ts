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
 */
export function remember<S extends object, I extends readonly unknown[], A>(
  work: (subject: S, ...inputs: I) => A,
): (subject: S, ...inputs: I) => A {
  const kept = new WeakMap<S, { readonly inputs: I; readonly answer: A }>();
  // Asked a dozen times every game minute: `inputs` is copied only when it is
  // kept, so an ask that finds its answer allocates nothing.
  return (subject, ...inputs) => {
    const last = kept.get(subject);
    let same = last !== undefined;
    for (let i = 0; same && i < inputs.length; i++) same = inputs[i] === last!.inputs[i];
    if (same) return last!.answer;
    const answer = work(subject, ...inputs);
    kept.set(subject, { inputs: [...inputs] as unknown as I, answer });
    return answer;
  };
}
