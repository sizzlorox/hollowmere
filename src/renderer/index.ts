/**
 * Renderer entry point. index.html does
 * `import { bootstrap } from '/src/renderer/index.ts'`, so this file stays a
 * thin re-export; the pieces live in feature modules:
 *   bootstrap.ts   wires renderer, sim worker and Observer UI
 *   sim-client.ts  worker-backed SimBindings and request plumbing
 *   sim-feed.ts    SimFeed system and buildEntities
 *   inspect.ts     click-to-inspect systems (entities, trees)
 */
export { bootstrap } from './bootstrap.js';
export { ClickToInspectSystem, ClickToInspectTreeSystem } from './inspect.js';
export { SimFeed, buildEntities, type SimRenderState } from './sim-feed.js';
export { createSimClient, type SimClient } from './sim-client.js';
