#!/usr/bin/env node
/**
 * npm run check-memory [-- --seconds 45] [--speed 100]
 *
 * Does the running town hold its memory? One headless page (software GL)
 * runs seed 42 at full speed. After a 15 s warm-up it samples every 15 s for
 * --seconds, each sample after a forced GC: JS heap, DOM nodes and the live
 * WebGL objects (an init script counts the context's create and delete calls).
 * Then it stalls the page's main thread for 3 s and counts the render packets
 * that arrive in the 200 ms after: a worker that queues a packet per pump for
 * a main thread that is not reading them shows up as a burst of ~180.
 * scripts/memory-check.js gives the verdict. One page, no loops: it must not
 * load the machine.
 *
 * Exits 0 when the town stays within every bound, 1 otherwise.
 */
import { openHarness } from './screenshot.mjs';
import { memoryCheckProblems } from './memory-check.js';

const WARMUP_MS = 15_000;
const SAMPLE_EVERY_MS = 15_000;
const STALL_MS = 3_000;
const BURST_MS = 200;

function parseArgs(argv) {
  const args = { seconds: 45, speed: 100 };
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    if (flag === '--seconds') args.seconds = Number(value);
    else if (flag === '--speed') args.speed = Number(value);
    else throw new Error(`unknown flag ${flag}; flags: --seconds <s> --speed <0|1|3|10|30|100>`);
  }
  if (!(args.seconds >= 30)) throw new Error('--seconds must be at least 30 (three samples)');
  return args;
}

/** Page init script: count live WebGL objects, and when each render packet
 *  (tickResult) arrives from the sim worker. */
function instrument() {
  const live = { buffer: 0, texture: 0, framebuffer: 0, renderbuffer: 0, vertexArray: 0 };
  const arrivals = [];
  window.__memoryCheck = { live, arrivals };
  for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!C) continue;
    const p = C.prototype;
    for (const kind of Object.keys(live)) {
      const name = kind[0].toUpperCase() + kind.slice(1);
      const create = p[`create${name}`];
      const del = p[`delete${name}`];
      if (!create || !del) continue;
      p[`create${name}`] = function (...a) {
        const o = create.apply(this, a);
        if (o) live[kind]++;
        return o;
      };
      p[`delete${name}`] = function (o) {
        if (o) live[kind]--;
        return del.call(this, o);
      };
    }
  }
  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker {
    constructor(...a) {
      super(...a);
      this.addEventListener('message', (e) => {
        if (e.data?.type === 'tickResult') arrivals.push(performance.now());
      });
    }
  };
}

async function sample(page, cdp, t0) {
  await cdp.send('HeapProfiler.collectGarbage');
  const metrics = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  const { tick, gl } = await page.evaluate(() => ({
    tick: window.Hollowmere?.status?.()?.tickCount ?? 0,
    gl: { ...window.__memoryCheck.live },
  }));
  const s = {
    t: Math.round((Date.now() - t0) / 1000),
    tick,
    heapMB: metrics.JSHeapUsedSize / 1048576,
    nodes: metrics.Nodes,
    gl,
  };
  console.log(
    `check-memory: ${s.t}s tick ${tick}  heap ${s.heapMB.toFixed(1)} MB  DOM ${s.nodes}  GL buffers ${gl.buffer} textures ${gl.texture} framebuffers ${gl.framebuffer} VAOs ${gl.vertexArray}`,
  );
  return s;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const harness = await openHarness();
  try {
    const page = await harness.browser.newPage({ viewport: { width: 1280, height: 720 } });
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.addInitScript(instrument);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    await page.goto(`${harness.base}?seed=42&speed=${args.speed}`);
    await page.waitForFunction(() => (window.Hollowmere?.status?.()?.tickCount ?? 0) > 0, null, { timeout: 120_000 });
    console.log(`check-memory: town live at ${args.speed}x; warming up ${WARMUP_MS / 1000}s`);
    await page.waitForTimeout(WARMUP_MS);

    const samples = [];
    const t0 = Date.now();
    for (;;) {
      samples.push(await sample(page, cdp, t0));
      if (Date.now() - t0 >= args.seconds * 1000) break;
      await page.waitForTimeout(SAMPLE_EVERY_MS);
    }

    // Stall the main thread; count packets delivered in the moment after.
    const stallEnd = await page.evaluate((ms) => {
      const end = performance.now() + ms;
      while (performance.now() < end);
      return performance.now();
    }, STALL_MS);
    await page.waitForTimeout(BURST_MS + 300);
    const stallBurst = await page.evaluate(
      ({ from, span }) => window.__memoryCheck.arrivals.filter((t) => t >= from && t < from + span).length,
      { from: stallEnd, span: BURST_MS },
    );
    console.log(
      `check-memory: ${stallBurst} render packets arrived in the ${BURST_MS} ms after a ${STALL_MS / 1000}s main-thread stall`,
    );

    const problems = memoryCheckProblems({ samples, stallBurst });
    for (const e of pageErrors) problems.push(`page error: ${e}`);
    if (problems.length > 0) {
      for (const p of problems) console.error(`check-memory: FAIL ${p}`);
      process.exitCode = 1;
    } else {
      console.log('check-memory: memory holds while the town runs');
    }
  } finally {
    await harness.close();
  }
}

main().catch((err) => {
  console.error(`check-memory: ${err instanceof Error ? err.stack : String(err)}`);
  process.exitCode = 1;
});
