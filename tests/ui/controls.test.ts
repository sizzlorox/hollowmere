import { dom } from './mini-dom.js';
import { describe, it, expect, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  init,
  tick,
  getState,
  villagers,
  villager,
  villagerPosition,
  tile,
  animals,
  animal,
  buildings,
  building,
  buildingAt,
  treeAt,
  ecologyState,
  climateSnapshot,
  chronicle,
  disasterEvents,
  yearlyRecords,
  getDeathsByCause,
  triggerDisaster,
  save,
  load,
  SAVE_SCHEMA_VERSION,
} from '../../src/worker/index.js';
import { ObserverUI } from '../../src/ui/observer.js';
import { loadFromFile, parseSeed, saveFileName, saveToFile, speedReadout } from '../../src/ui/controls.js';
import { DEBUG_DISASTERS, isDebugMode } from '../../src/ui/debug-menu.js';
import { SPEEDS, type SimBindings, type Speed } from '../../src/ui/types.js';

function hashState(): string {
  return createHash('sha256').update(JSON.stringify(getState())).digest('hex');
}

function bindings(extra: Partial<SimBindings> = {}): SimBindings {
  return {
    init,
    tick,
    getState: () => getState(),
    world: () => {
      throw new Error('world: not used');
    },
    villagers,
    villager,
    villagerPosition,
    tile,
    animals,
    animal,
    buildings,
    building,
    buildingAt,
    treeAt,
    ecologyState,
    climateSnapshot,
    chronicle,
    disasterEvents,
    yearlyRecords,
    getDeathsByCause,
    triggerDisaster,
    save,
    load,
    ...extra,
  };
}

function controlsHtml(): string {
  return (dom.getElementById('controls') as unknown as { innerHTML: string }).innerHTML;
}

const g = globalThis as { location?: { search: string } };
afterEach(() => {
  delete g.location;
});

describe('controls: save and load', () => {
  it('save then load restores the same state hash, and the loaded world runs on identically', async () => {
    init(42);
    for (let i = 0; i < 300; i++) tick();
    const savedHash = hashState();
    const ui = new ObserverUI(bindings());

    let file: { name: string; bytes: Uint8Array } | null = null;
    await saveToFile(ui, 42, (name, bytes) => void (file = { name, bytes }));
    expect(file).not.toBeNull();
    const saved = file as unknown as { name: string; bytes: Uint8Array };
    expect(saved.name).toBe(saveFileName(42, 300));

    for (let i = 0; i < 200; i++) tick();
    const laterHash = hashState();
    expect(laterHash).not.toBe(savedHash);

    // Load from a file the way the browser hands it over (a Blob).
    await loadFromFile(ui, new Blob([saved.bytes]));
    expect(hashState()).toBe(savedHash);

    for (let i = 0; i < 200; i++) tick();
    expect(hashState()).toBe(laterHash);
  });

  it('loads a save from another seed after New World, restoring its hash and seed', async () => {
    init(42);
    for (let i = 0; i < 1500; i++) tick();
    const savedHash = hashState();
    const ui = new ObserverUI(bindings());
    let bytes = new Uint8Array();
    await saveToFile(ui, 42, (_n, b) => void (bytes = b));
    const thenHash = (() => {
      for (let i = 0; i < 100; i++) tick();
      return hashState();
    })();

    ui.newWorld(7);
    for (let i = 0; i < 50; i++) tick();
    expect(getState().world.seed).toBe(7);

    await loadFromFile(ui, bytes);
    expect(getState().world.seed).toBe(42);
    expect(hashState()).toBe(savedHash);
    for (let i = 0; i < 100; i++) tick();
    expect(hashState()).toBe(thenHash);
  });

  it('a failed load from another seed leaves the running world in place', async () => {
    init(42);
    for (let i = 0; i < 20; i++) tick();
    const ui = new ObserverUI(bindings());
    let bytes = new Uint8Array();
    await saveToFile(ui, 42, (_n, b) => void (bytes = b));
    const json = JSON.parse(gunzipSync(bytes).toString('utf8'));
    json.state = { nonsense: true };
    const broken = new Uint8Array(gzipSync(JSON.stringify(json)));

    ui.newWorld(7);
    for (let i = 0; i < 30; i++) tick();
    const before = hashState();
    await expect(loadFromFile(ui, broken)).rejects.toThrow();
    expect(hashState()).toBe(before);
    expect(getState().world.seed).toBe(7);
    tick();
    expect(getState().tickCount).toBe(31);
  });

  it('the downloaded file is versioned gzipped JSON of the full world', async () => {
    init(5);
    for (let i = 0; i < 10; i++) tick();
    const ui = new ObserverUI(bindings());
    let bytes = new Uint8Array();
    await saveToFile(ui, 5, (_name, b) => void (bytes = b));
    const json = JSON.parse(gunzipSync(bytes).toString('utf8'));
    expect(json.version).toBe(SAVE_SCHEMA_VERSION);
    expect(json.worldSeed).toBe(5);
    expect(json.state.tickCount).toBe(10);
    expect(json.climate).toBeTruthy();
    expect(json.ecology).toBeTruthy();
  });

  it('a corrupt file is rejected and leaves the world untouched', async () => {
    init(9);
    for (let i = 0; i < 20; i++) tick();
    const before = hashState();
    const ui = new ObserverUI(bindings());
    await expect(loadFromFile(ui, new Blob([new Uint8Array([1, 2, 3])]))).rejects.toThrow();
    expect(hashState()).toBe(before);
  });
});

describe('controls: seed, new world, speed', () => {
  it('parses the seed field: non-negative integers only', () => {
    expect(parseSeed('123')).toBe(123);
    expect(parseSeed(' 7 ')).toBe(7);
    expect(parseSeed('0')).toBe(0);
    for (const bad of ['', '-1', '1.5', 'abc', '1e3', '99999999999999999999']) expect(parseSeed(bad)).toBeNull();
  });

  it('renders every speed, a seed field with the current seed and New World / Save / Load', () => {
    const ui = new ObserverUI(bindings({ seed: () => 1234 }));
    ui.mount(dom.body as unknown as HTMLElement);
    const html = controlsHtml();
    for (const s of SPEEDS) expect(html).toContain(`data-speed="${s}"`);
    expect(html).toContain('id="observer-seed"');
    expect(html).toContain('value="1234"');
    for (const a of ['new-world', 'save', 'load']) expect(html).toContain(`data-action="${a}"`);
    ui.unmount();
  });

  it('speedReadout names the speed and the real time one game day takes', () => {
    expect(speedReadout(0)).toBe('Paused');
    expect(speedReadout(1)).toBe('1× · a day in 360 s');
    expect(speedReadout(3)).toBe('3× · a day in 120 s');
    expect(speedReadout(10)).toBe('10× · a day in 36 s');
    expect(speedReadout(30)).toBe('30× · a day in 12 s');
    expect(speedReadout(100)).toBe('100× · a day in 3.6 s');
  });

  it('the control bar shows the running speed and follows a speed change', () => {
    const ui = new ObserverUI(bindings());
    ui.mount(dom.body as unknown as HTMLElement);
    expect(controlsHtml()).toMatch(/id="observer-speed-readout"[^>]*>1× · a day in 360 s</);
    ui.setSpeed(0);
    ui.renderAll();
    expect(controlsHtml()).toMatch(/id="observer-speed-readout"[^>]*>Paused</);
    ui.setSpeed(100);
    ui.renderAll();
    expect(controlsHtml()).toMatch(/id="observer-speed-readout"[^>]*>100× · a day in 3.6 s</);
    ui.unmount();
  });

  it('setSpeed reaches the worker clock binding', () => {
    const sent: Speed[] = [];
    const ui = new ObserverUI(bindings({ setSpeed: (s) => void sent.push(s) }));
    ui.setSpeed(100);
    ui.setSpeed(0);
    expect(sent).toEqual([100, 0]);
  });

  it('shows a pause the clock made by itself, without sending it back', () => {
    const sent: Speed[] = [];
    const ui = new ObserverUI(bindings({ setSpeed: (s) => void sent.push(s) }));
    ui.mount(dom.body as unknown as HTMLElement);
    ui.setSpeed(100);
    ui.showSpeed(0);
    expect(controlsHtml()).toContain('data-speed="0" aria-pressed="true"');
    expect(controlsHtml()).toContain('>Paused<');
    expect(sent).toEqual([100]);
    ui.unmount();
  });
});

describe('debug disaster menu', () => {
  it('is absent without ?debug', () => {
    expect(isDebugMode('')).toBe(false);
    expect(isDebugMode('?seed=4')).toBe(false);
    expect(isDebugMode('?debug=fertility')).toBe(false);
    const ui = new ObserverUI(bindings());
    ui.mount(dom.body as unknown as HTMLElement);
    expect(controlsHtml()).not.toContain('data-disaster');
    expect(controlsHtml()).not.toContain('debug-menu');
    ui.unmount();
  });

  it('is shown with ?debug=1 and offers every brief disaster', () => {
    expect(isDebugMode('?debug=1')).toBe(true);
    g.location = { search: '?seed=3&debug=1' };
    const ui = new ObserverUI(bindings());
    ui.mount(dom.body as unknown as HTMLElement);
    const html = controlsHtml();
    expect(DEBUG_DISASTERS.map((d) => d.type)).toEqual(['fire', 'disease', 'storm', 'flood', 'cold', 'wolf', 'blight']);
    for (const d of DEBUG_DISASTERS) expect(html).toContain(`data-disaster="${d.type}"`);
    ui.unmount();
  });
});
