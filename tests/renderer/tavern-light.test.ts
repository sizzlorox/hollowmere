/** The tavern's windows glow while it serves its evening guests, at the panes of its art. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { composeManifest } from '../../scripts/manifest-compose.js';
import { decodePng } from '../../scripts/png-pixels.js';
import { ArtManifest, type Manifest } from '../../src/renderer/art.js';
import { bundledManifestFragments } from '../../src/renderer/manifest-fragments.js';
import { computeVisibleFrame } from '../../src/renderer/frame.js';
import { buildEntities, type SimRenderState } from '../../src/renderer/sim-feed.js';
import { litWindows } from '../../src/renderer/systems/lighting.js';
import { generateWorld } from '../../src/sim/worldgen.js';

const ZOOM = 2;
const NOON = 12 * 60;
const EVENING = 20 * 60;
const REPO = resolve(__dirname, '..', '..');
const world = generateWorld(42);
const root: unknown = JSON.parse(readFileSync(resolve(REPO, 'assets', 'manifest.json'), 'utf8'));
const art = new ArtManifest(composeManifest(root, bundledManifestFragments()).manifest as Manifest);

/** The lit windows of a lone tavern, with the command that draws it. */
function tavernAt(timeOfDay: number, serving: boolean, stage = 'active', season = 1) {
  const state: SimRenderState = {
    tickCount: 0,
    season,
    year: 0,
    month: 0,
    dayOfMonth: 0,
    timeOfDay,
    population: 4,
    food: 0,
    climate: { sunrise: 360, sunset: 1080, temperature: 10, precipitation: 0, snowCover: 0 },
    villagers: [],
    animals: [],
    trees: { full: true, tiles: [] },
    fires: [],
    fields: [],
    wind: { dx: 0, dy: 0 },
    buildings: [
      {
        id: 1,
        typeId: 'tavern',
        x: 98,
        y: 98,
        stage,
        hearth: false,
        serving,
        burning: false,
        footprint: [
          { dx: 0, dy: 0 },
          { dx: 1, dy: 0 },
          { dx: 0, dy: 1 },
          { dx: 1, dy: 1 },
        ],
      },
    ],
  };
  const { commands } = computeVisibleFrame({
    cameraX: 100,
    cameraY: 100,
    zoom: ZOOM,
    world,
    entities: buildEntities(state, ['Spring', 'Summer', 'Autumn', 'Winter'][season]),
    seasonIndex: season,
    artReady: true,
    art,
    screenW: 1280,
    screenH: 720,
    selected: null,
    renderTime: 0,
  });
  return { windows: litWindows(state, commands, ZOOM, art), cmd: commands.find((c) => c.entityKind === 'building')! };
}

describe('the tavern after dark', () => {
  it('glows while it serves guests, and is dark by day or with nobody to serve', () => {
    expect(tavernAt(EVENING, true).windows.map((w) => w.key)).toEqual(['window:1:0', 'window:1:1']);
    expect(tavernAt(EVENING, false).windows).toEqual([]);
    expect(tavernAt(NOON, true).windows).toEqual([]);
  });

  it.each([
    ['active', 1],
    ['active', 2],
    ['active', 3],
  ])('%s in season %i glows on the yellow panes of its art', (stage, season) => {
    const { windows, cmd } = tavernAt(EVENING, true, stage, season);
    expect(cmd.texture).not.toBe(cmd.placeholder);
    const png = decodePng(readFileSync(resolve(REPO, art.entry(cmd.texture)!.file)));
    expect(windows).toHaveLength(2);
    for (const w of windows) {
      const x = Math.floor((w.x - cmd.x) / ZOOM + cmd.anchor[0]);
      const y = Math.floor((w.y - cmd.y) / ZOOM + cmd.anchor[1]);
      // Lamplight in the art: a strong yellow within two pixels of the glow's centre.
      let lamp = 0;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const i = ((y + dy) * png.width + x + dx) * 4;
          if (png.rgba[i] > 150 && png.rgba[i] - png.rgba[i + 2] > 110) lamp++;
        }
      expect(lamp, `window at ${x},${y}`).toBeGreaterThanOrEqual(3);
    }
  });
});
