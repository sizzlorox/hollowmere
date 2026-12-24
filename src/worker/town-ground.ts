/**
 * The town fells the trees on the ground it takes: building sites, fields
 * and roads. Around the camp the forest thins to groves (ecology-trees.ts
 * treeline) that the town grows into; without this a house could go up
 * inside a grove and draw through its trees.
 */
import { townGround } from '../sim/land.js';
import { registerSystem, type WorkerContext } from './lifecycle.js';

function clear(ctx: WorkerContext): void {
  ctx.ecology.trees.clearGround(townGround(ctx.settlement));
}

// Runs after the ecology's day (registered after lifecycle's built-ins), so
// a seedling of the day never stands on taken ground in the next frame.
registerSystem({ name: 'town-ground', onInit: clear, onDay: clear });
