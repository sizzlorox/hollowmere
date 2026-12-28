/**
 * memory-check.js: the verdict of `npm run check-memory` over one live
 * session (scripts/check-memory.mjs samples the page). Pure.
 *
 * The town runs at full speed for a fixed time. Each sample, taken after a
 * forced GC, has the JS heap, the DOM node count and the live WebGL objects
 * (counted by wrapping the context's create and delete calls). Then the main
 * thread is stalled for a few seconds and the render packets that arrive in
 * the moment after are counted: the worker must not queue a packet per pump
 * for a main thread that is not reading them (src/worker/stream-flow.ts).
 *
 * The bounds are ceilings, not "no growth": art textures load as new things
 * come into view and the chronicle fills up to its 80 rows. A leak climbs
 * through them; the fixed build sits far below each one.
 */

/** JS heap growth allowed between the first and last sample (MB). */
export const HEAP_GROWTH_MB = 24;
/** DOM nodes allowed at any sample: HUD, panels and 80 chronicle rows are
 *  about 1500. */
export const MAX_DOM_NODES = 5000;
/** Growth allowed in live GL buffers, framebuffers, renderbuffers and vertex
 *  arrays: Pixi makes a few as layers first draw, never one per frame. */
export const GL_OBJECT_GROWTH = 8;
/** Live GL textures allowed: one per loaded art sheet and atlas page. */
export const MAX_TEXTURES = 2048;
/** Render packets allowed in the 200 ms after a main-thread stall: the
 *  stream window, one owed packet and the pumps of that span (about 15).
 *  Without flow control a 3 s stall queues about 180. */
export const MAX_STALL_BURST = 30;

/** GL object kinds held to GL_OBJECT_GROWTH (textures have their own ceiling). */
const GL_KINDS = ['buffer', 'framebuffer', 'renderbuffer', 'vertexArray'];

/**
 * Everything wrong with one session; empty when it passes.
 * @param {import('./memory-check.js').MemorySession} session
 * @returns {string[]}
 */
export function memoryCheckProblems(session) {
  const { samples, stallBurst } = session;
  if (samples.length < 3) return [`only ${samples.length} samples; need at least 3 to judge growth`];
  const problems = [];
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (last.tick <= first.tick)
    problems.push(`the sim did not advance (tick ${first.tick} -> ${last.tick}): nothing was measured`);
  const heapGrowth = last.heapMB - first.heapMB;
  if (heapGrowth > HEAP_GROWTH_MB) {
    problems.push(
      `JS heap grew ${heapGrowth.toFixed(1)} MB (${first.heapMB.toFixed(1)} -> ${last.heapMB.toFixed(1)}), bound ${HEAP_GROWTH_MB} MB`,
    );
  }
  const nodes = Math.max(...samples.map((s) => s.nodes));
  if (nodes > MAX_DOM_NODES) problems.push(`DOM nodes reached ${nodes}, bound ${MAX_DOM_NODES}`);
  for (const kind of GL_KINDS) {
    const growth = last.gl[kind] - first.gl[kind];
    if (growth > GL_OBJECT_GROWTH) {
      problems.push(
        `live GL ${kind} objects grew by ${growth} (${first.gl[kind]} -> ${last.gl[kind]}), bound ${GL_OBJECT_GROWTH}`,
      );
    }
  }
  const textures = Math.max(...samples.map((s) => s.gl.texture));
  if (textures > MAX_TEXTURES) problems.push(`live GL textures reached ${textures}, bound ${MAX_TEXTURES}`);
  if (stallBurst > MAX_STALL_BURST) {
    problems.push(
      `${stallBurst} render packets queued during a main-thread stall arrived at once, bound ${MAX_STALL_BURST}`,
    );
  }
  return problems;
}
