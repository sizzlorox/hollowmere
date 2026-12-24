/**
 * `work`, remembering its answer for the last subject it was asked about.
 *
 * For what follows from a list that is handed out unchanged until something
 * in it comes or goes (World.query): the per-tick systems ask for it every
 * game minute, and it changes a few times a day. `work` must depend on the
 * subject's identity alone.
 */
export function rememberLast<S extends object, A>(work: (subject: S) => A): (subject: S) => A {
  let last: { readonly subject: S; readonly answer: A } | null = null;
  return (subject) => {
    if (last === null || last.subject !== subject) last = { subject, answer: work(subject) };
    return last.answer;
  };
}
