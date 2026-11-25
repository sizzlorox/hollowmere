import { describe, it, expect } from 'vitest';
import * as PIXI from 'pixi.js';
import {
  ArtManifest,
  animationFrame,
  frameRect,
  loadManifest,
  type AnimationDef,
  type AssetEntry,
  type FrameData,
  type Manifest,
} from '../../src/renderer/art.js';

const baseStyle: Manifest['style'] = {
  palette: ['#2b1f1a'],
  view: 'high top-down',
  viewAngleDegrees: 35,
  projection: '2:1 dimetric',
  tileSize: [64, 32],
  characterSize: [48, 48],
  directions: 8,
  anchor: 'foot',
};

function manifest(assets: Record<string, AssetEntry>): Manifest {
  return {
    version: 1,
    style: baseStyle,
    seasons: ['Summer'],
    assets,
  } as unknown as Manifest; // test fixture: Manifest built from typed assets
}

function fd(
  frameCount: number,
  directions: number,
  animations?: Record<string, AnimationDef>,
): FrameData {
  return {
    frameWidth: 10,
    frameHeight: 10,
    frameCount,
    directions,
    seasons: 1,
    animations: animations ?? {},
  };
}

/** Build a FrameData whose `animations` key is absent at runtime, matching the
 *  shape the validator accepts (it treats missing animations as optional). */
function fdNoAnims(): FrameData {
  const d = { frameWidth: 10, frameHeight: 10, frameCount: 4, directions: 4, seasons: 1 };
  return d as unknown as FrameData; // deliberate: runtime lacks `animations`
}

describe('frameRect', () => {
  it('returns null for a single-frame asset (whole texture)', () => {
    expect(frameRect(fd(1, 1))).toBeNull();
    expect(frameRect(fd(1, 8))).toBeNull();
    expect(frameRect(fd(0, 1))).toBeNull();
  });

  it('clamps out-of-range direction and frame', () => {
    // 8 dirs x 1 frame/dir: direction 9 -> last row, frame 9 -> only column
    const r = frameRect(fd(8, 8), 9, 9);
    expect(r).toEqual(new PIXI.Rectangle(0, 70, 10, 10));
    // negative direction/frame clamp to 0
    const r2 = frameRect(fd(16, 8), -1, -1);
    expect(r2).toEqual(new PIXI.Rectangle(0, 0, 10, 10));
  });

  it('maps sprite index = direction * framesPerDir + frameWithinDir', () => {
    const r = frameRect(fd(16, 8), 2, 1); // dirs 8, framesPerDir 2 -> index 2*2+1 = 5
    expect(r).toEqual(new PIXI.Rectangle(10, 20, 10, 10));
  });
});

describe('animationFrame', () => {
  it('does not throw and returns null when frameData has no animations', () => {
    const d = fdNoAnims();
    expect(() => animationFrame(d, 'walk', 0, 500)).not.toThrow();
    expect(animationFrame(d, 'walk', 0, 500)).toBeNull();
  });

  it('returns null for an unknown action', () => {
    const d = fd(16, 4, { walk: { framesPerDirection: 4, fps: 10 } });
    expect(animationFrame(d, 'nope', 0, 0)).toBeNull();
  });

  it('computes the animated frame index and source rect', () => {
    const d = fd(16, 4, { walk: { framesPerDirection: 4, fps: 10 } });
    // 0.25s * 10 fps = 2.5 -> floor 2, 2 % 4 = 2; direction 1 -> row 1
    const r = animationFrame(d, 'walk', 1, 250);
    expect(r).not.toBeNull();
    expect(r!.frameIndex).toBe(2);
    expect(r!.rect).toEqual(new PIXI.Rectangle(2 * 10, 1 * 10, 10, 10));
  });
});

describe('ArtManifest.resolve', () => {
  function entry(
    animations: AssetEntry['frameData']['animations'],
    opts: { frameCount?: number; directions?: number } = {},
  ): AssetEntry {
    return {
      pixellabId: 'pl_villager',
      file: 'assets/missing.png',
      anchor: [24, 24],
      frameData: {
        frameWidth: 48,
        frameHeight: 48,
        frameCount: opts.frameCount ?? 4,
        directions: opts.directions ?? 4,
        seasons: 1,
        animations,
      },
      category: 'character',
    };
  }

  it('does not throw when an asset has frameData but no animations and an action is requested', async () => {
    const art = new ArtManifest(
      manifest({ 'character/villager_base': entry(undefined as unknown as Record<string, AnimationDef>) }),
    );
    const res = await art.resolve({
      gameId: 'character/villager_base',
      action: 'walk',
      direction: 2,
      elapsedMs: 500,
    });
    expect(res.texture).toBeNull(); // missing file -> placeholder fallback
    expect(res.frameIndex).toBe(0);
    expect(res.anchor).toEqual([24, 24]);
  });

  it('resolves an animated asset when animations are present', async () => {
    const art = new ArtManifest(
      manifest({
        'character/villager_base': entry({ walk: { framesPerDirection: 4, fps: 10 } }, {
          frameCount: 16,
          directions: 4,
        }),
      }),
    );
    const res = await art.resolve({
      gameId: 'character/villager_base',
      action: 'walk',
      direction: 1,
      elapsedMs: 250,
    });
    expect(res.texture).toBeNull();
    expect(res.frameIndex).toBe(2);
    expect(res.frame).toEqual(new PIXI.Rectangle(2 * 48, 1 * 48, 48, 48));
  });

  it('returns a safe default for an unknown game id', async () => {
    const art = new ArtManifest(manifest({}));
    const res = await art.resolve({ gameId: 'does/not/exist', action: 'walk' });
    expect(res.texture).toBeNull();
    expect(res.frame).toBeNull();
    expect(res.anchor).toEqual([0, 0]);
    expect(res.frameIndex).toBe(0);
  });
});

describe('loadManifest', () => {
  it('rejects a missing manifest file', async () => {
    await expect(loadManifest('does/not/exist.json')).rejects.toThrow();
  });
});
