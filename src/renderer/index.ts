/**
 * Renderer entry point. index.html does
 * `import { bootstrap } from '/src/renderer/index.ts'`, so this file stays a
 * thin re-export; the pieces live in feature modules:
 *   bootstrap.ts   wires renderer, sim worker and Observer UI
 *   sim-client.ts  worker-backed SimBindings and request plumbing
 *   sim-feed.ts    SimFeed system and buildEntities
 *   inspect.ts     click-to-inspect: front-most entity or tile under the cursor
 *   follow.ts      follow mode: keep the selected villager/animal centred
 */
export { bootstrap } from './bootstrap.js';
export { ClickToInspectSystem, pickAt } from './inspect.js';
export { FollowSystem } from './follow.js';
export { SimFeed, buildEntities, type SimRenderState } from './sim-feed.js';
export { createSimClient, type SimClient } from './sim-client.js';
