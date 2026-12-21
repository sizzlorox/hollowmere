// Hand-written typings for ./memory-check.js: not generated (tsc runs with noEmit). Guarded by tests/repo-hygiene.test.ts.
export interface GlCounts {
  buffer: number;
  texture: number;
  framebuffer: number;
  renderbuffer: number;
  vertexArray: number;
}

/** One sample of the page, after a forced GC. `t` is seconds since the first. */
export interface MemorySample {
  t: number;
  tick: number;
  heapMB: number;
  nodes: number;
  gl: GlCounts;
}

export interface MemorySession {
  samples: MemorySample[];
  /** Render packets that arrived in the 200 ms after a main-thread stall. */
  stallBurst: number;
}

export const HEAP_GROWTH_MB: number;
export const MAX_DOM_NODES: number;
export const GL_OBJECT_GROWTH: number;
export const MAX_TEXTURES: number;
export const MAX_STALL_BURST: number;

export function memoryCheckProblems(session: MemorySession): string[];
