import { describe, expect, it } from 'vitest';
import {
  GL_OBJECT_GROWTH,
  HEAP_GROWTH_MB,
  MAX_DOM_NODES,
  MAX_STALL_BURST,
  MAX_TEXTURES,
  memoryCheckProblems,
  type MemorySample,
  type MemorySession,
} from '../scripts/memory-check.js';
import { STREAM_WINDOW } from '../src/worker/stream-flow.js';

const GL = { buffer: 8, texture: 140, framebuffer: 0, renderbuffer: 0, vertexArray: 4 };

function sample(t: number, over: Partial<MemorySample> = {}): MemorySample {
  return { t, tick: t * 6000, heapMB: 26, nodes: 900, gl: { ...GL }, ...over };
}

/** The town as measured on the fixed build: flat heap, GL objects steady. */
function good(): MemorySession {
  return {
    samples: [
      sample(0),
      sample(15, { heapMB: 27.5 }),
      sample(30, { heapMB: 26.8, nodes: 1100 }),
      sample(45, { heapMB: 28 }),
    ],
    stallBurst: 9,
  };
}

describe('memoryCheckProblems', () => {
  it('passes a town whose memory stays within its bounds', () => {
    expect(memoryCheckProblems(good())).toEqual([]);
  });

  it('fails a JS heap that climbs past the bound', () => {
    const s = good();
    s.samples[3] = sample(45, { heapMB: 26 + HEAP_GROWTH_MB + 1 });
    expect(memoryCheckProblems(s).join('\n')).toMatch(/JS heap grew/);
  });

  it('fails DOM nodes past the ceiling', () => {
    const s = good();
    s.samples[2] = sample(30, { nodes: MAX_DOM_NODES + 1 });
    expect(memoryCheckProblems(s).join('\n')).toMatch(/DOM nodes/);
  });

  it('fails GL buffers or framebuffers created and never deleted', () => {
    for (const kind of ['buffer', 'framebuffer', 'renderbuffer', 'vertexArray'] as const) {
      const s = good();
      s.samples[3] = sample(45, { gl: { ...GL, [kind]: GL[kind] + GL_OBJECT_GROWTH + 1 } });
      expect(memoryCheckProblems(s).join('\n')).toMatch(new RegExp(`live GL ${kind}`));
    }
  });

  it('allows textures to load (art arrives over time) but not past the ceiling', () => {
    const s = good();
    s.samples[3] = sample(45, { gl: { ...GL, texture: 400 } });
    expect(memoryCheckProblems(s)).toEqual([]);
    s.samples[3] = sample(45, { gl: { ...GL, texture: MAX_TEXTURES + 1 } });
    expect(memoryCheckProblems(s).join('\n')).toMatch(/live GL textures/);
  });

  it('fails render packets that queued up while the main thread was stalled', () => {
    const s = good();
    s.stallBurst = MAX_STALL_BURST + 1;
    expect(memoryCheckProblems(s).join('\n')).toMatch(/queued/);
  });

  it('fails a session where the sim did not run, or too few samples were taken', () => {
    const still = good();
    still.samples = still.samples.map((x) => ({ ...x, tick: 100 }));
    expect(memoryCheckProblems(still).join('\n')).toMatch(/did not advance/);
    expect(memoryCheckProblems({ samples: [sample(0)], stallBurst: 0 }).join('\n')).toMatch(/samples/);
  });

  it('allows the burst a flow-controlled stream can deliver, far below a queued stall', () => {
    // After a stall the window's packets, one owed packet and the pumps of the
    // measuring span arrive; a 3 s stall without flow control queues ~180.
    expect(MAX_STALL_BURST).toBeGreaterThan(STREAM_WINDOW + 1);
    expect(MAX_STALL_BURST).toBeLessThan(60);
  });
});
