/**
 * The town fells the trees on the ground it takes: building sites, fields
 * and roads. Around the camp the forest thins to groves (ecology-trees.ts
 * treeline) that the town grows into; without this a house could go up
 * inside a grove and draw through its trees.
 */
import type { Settlement } from '../sim/settlement.js';
import { registerSystem, type WorkerContext } from './lifecycle.js';

/** Every tile the town has taken, repeats allowed. */
export function* townGround(settlement: Settlement): Generator<{ x: number; y: number }> {
  for (const b of settlement.getBuildingSites()) for (const f of b.footprint) yield { x: b.x + f.dx, y: b.y + f.dy };
  for (const f of settlement.getFields()) yield* f.tiles;
  for (const key of settlement.getRoadTiles()) {
    const [x, y] = key.split(',').map(Number);
    yield { x, y };
  }
}

function clear(ctx: WorkerContext): void {
  ctx.ecology.clearGround(townGround(ctx.settlement));
}

// Runs after the ecology's day (registered after lifecycle's built-ins), so
// a seedling of the day never stands on taken ground in the next frame.
registerSystem({ name: 'town-ground', onInit: clear, onDay: clear });
