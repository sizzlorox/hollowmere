/**
 * Textures per sprite batch.
 *
 * Pixi batches sprites that use different textures into one draw call by
 * binding up to `limits.maxBatchableTextures` textures (16 on most GPUs) and
 * picking one per pixel in the fragment shader with an if/else chain over all
 * of them. A software rasteriser (SwiftShader, Chromium's fallback when there
 * is no usable GPU) pays for that chain on every pixel: at 500 villagers the
 * 16-texture shader held software GL at 36 fps. Four textures per batch costs
 * a few dozen draw calls per frame instead of three, which no GPU notices,
 * and took software GL to 78-192 fps (docs/devlog/31-software-gl-fps.md).
 */

/** At most this many textures in one batch (fastest of 1, 2, 4, 8, 16 in the bench). */
export const MAX_BATCH_TEXTURES = 4;

/** Lower the renderer's batch texture limit to MAX_BATCH_TEXTURES (never
 *  raise it). Call after `Application.init` and before the first frame: Pixi
 *  builds its batcher and batch shader from this limit on first use. */
export function capBatchTextures(limits: { maxBatchableTextures: number } | undefined): void {
  if (!limits) return;
  limits.maxBatchableTextures = Math.min(limits.maxBatchableTextures, MAX_BATCH_TEXTURES);
}
