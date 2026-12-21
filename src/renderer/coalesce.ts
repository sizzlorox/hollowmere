/**
 * Coalesce bursts of requests into one run of `work` at the next `schedule`
 * slot (in the browser, the next animation frame). The worker answers one
 * observer refresh with a batch of replies, each arriving as its own task;
 * without this every reply rebuilt the inspector, chronicle and statistics
 * DOM, and the 4x-throttled bench lost its slowest frames to it
 * (docs/devlog/34-throttled-fps.md).
 */
export function coalesce(work: () => void, schedule: (cb: () => void) => void): () => void {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    schedule(() => {
      queued = false;
      work();
    });
  };
}
