import { describe, it, expect } from 'vitest';
import { Disasters, type DisasterType, type DisasterOutcome } from '../src/sim/disasters.js';

const W = 9;
const H = 9;

/** Build a small world where every tile is configured. */
function makeWorld(): Disasters {
  const d = new Disasters(42, W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const index = y * W + x;
      const wooden = x >= 3 && x <= 5 && y >= 3 && y <= 5;
      const well = x === 4 && y === 4;
      d.configureTile(index, x, y, {
        flammable: wooden,
        material: wooden ? 'wood' : 'stone',
        hasWell: well,
        hasBuilding: wooden,
      });
    }
  }
  return d;
}

function baseInputs(overrides: Partial<Parameters<Disasters['advanceDay']>[0]> = {}): Parameters<Disasters['advanceDay']>[0] {
  return {
    tick: 0,
    dayOfYear: 100, // summer
    season: 1,
    temperature: 20,
    precipitation: 0,
    wind: { dx: 0, dy: 0 },
    foodStockKg: 1000,
    population: 50,
    herdSize: 20,
    cropAcres: 10,
    wolfPop: 4,
    hasHealer: false,
    hasQuarantine: false,
    hasTrader: false,
    hasMigrant: false,
    hasRiver: false,
    malnutrition: 0,
    crowding: 0,
    ...overrides,
  };
}

function eventTypes(outcome: DisasterOutcome): DisasterType[] {
  return outcome.events.map((e) => e.type);
}

describe('disasters: fire spread and bucket lines', () => {
  it('spreads fire to flammable wooden neighbours', () => {
    const d = makeWorld();
    d.ignite(4 * W + 4, 'hearth');
    const outcome = d.advanceDay(baseInputs());
    expect(eventTypes(outcome)).toContain('fire');
    const ignites = outcome.effects.filter((e) => e.kind === 'ignite');
    expect(ignites.length).toBeGreaterThan(0);
  });

  it('does not spread to stone neighbours', () => {
    const d = new Disasters(7, W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        d.configureTile(y * W + x, x, y, {
          flammable: false,
          material: 'stone',
          hasWell: false,
          hasBuilding: true,
        });
      }
    }
    d.ignite(0, 'forced');
    const outcome = d.advanceDay(baseInputs());
    const ignites = outcome.effects.filter((e) => e.kind === 'ignite');
    expect(ignites.length).toBe(0);
  });

  it('bucket lines from a well extinguish a burning tile', () => {
    const d = new Disasters(7, W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        d.configureTile(y * W + x, x, y, {
          flammable: false,
          material: 'stone',
          hasWell: false,
          hasBuilding: true,
        });
      }
    }
    // One burning wood tile with the well adjacent; stone surroundings
    // prevent spread so the well can extinguish it.
    d.configureTile(4 * W + 4, 4, 4, { flammable: true, material: 'wood', hasWell: false, hasBuilding: true });
    d.configureTile(3 * W + 4, 3, 4, { flammable: false, material: 'stone', hasWell: true, hasBuilding: false });
    d.ignite(4 * W + 4, 'hearth');

    let burning = 1;
    let days = 0;
    while (burning > 0 && days < 12) {
      const outcome = d.advanceDay(baseInputs());
      burning = outcome.burning.size;
      days += 1;
    }
    expect(burning).toBe(0);
  });

  it('burns out after burnDurationDays even without a well', () => {
    const d = new Disasters(7, W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        d.configureTile(y * W + x, x, y, {
          flammable: true,
          material: 'wood',
          hasWell: false,
          hasBuilding: true,
        });
      }
    }
    d.ignite(4 * W + 4, 'hearth');
    let burning = 1;
    let days = 0;
    while (burning > 0 && days < 20) {
      const outcome = d.advanceDay(baseInputs());
      burning = outcome.burning.size;
      days += 1;
    }
    expect(burning).toBe(0);
    expect(days).toBeGreaterThan(0);
  });

  it('is deterministic for a fixed seed', () => {
    const a = makeWorld();
    a.ignite(4 * W + 4, 'hearth');
    const oa = a.advanceDay(baseInputs());

    const b = makeWorld();
    b.ignite(4 * W + 4, 'hearth');
    const ob = b.advanceDay(baseInputs());

    expect(oa.events).toEqual(ob.events);
    expect([...oa.burning.keys()].sort()).toEqual([...ob.burning.keys()].sort());
  });
});

describe('disasters: each type is triggerable', () => {
  const types: DisasterType[] = [
    'fire',
    'disease',
    'famine',
    'cold',
    'storm',
    'flood',
    'wolf',
    'blight',
    'livestock',
    'accident',
  ];

  for (const type of types) {
    it(`triggers ${type}`, () => {
      const d = makeWorld();
      d.trigger(type, { x: 4, y: 4, severity: 0.5 });
      const outcome = d.advanceDay(baseInputs());
      expect(outcome.events.some((e) => e.type === type)).toBe(true);
      if (type !== 'disease') {
        // Disease arrives with no tile position (seedDisease logs at 0,0).
        expect(outcome.events.some((e) => e.x === 4 && e.y === 4)).toBe(true);
      }
    });
  }

  it('fire trigger ignites a flammable tile', () => {
    const d = makeWorld();
    d.trigger('fire', { x: 4, y: 4, severity: 0.5 });
    expect(d.isBurning(4 * W + 4)).toBe(true);
  });

  it('fire trigger on a non-flammable tile does not ignite but still logs', () => {
    const d = makeWorld();
    d.trigger('fire', { x: 0, y: 0, severity: 0.5 });
    expect(d.isBurning(0)).toBe(false);
    const outcome = d.advanceDay(baseInputs());
    expect(outcome.events.some((e) => e.type === 'fire')).toBe(true);
  });
});

describe('disasters: SIR disease dynamics', () => {
  it('infects a population and becomes active', () => {
    const d = new Disasters(1, W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        d.configureTile(y * W + x, x, y, {
          flammable: false,
          material: 'stone',
          hasWell: false,
          hasBuilding: false,
        });
      }
    }
    d.seedDisease(5);
    const inputs = baseInputs({ population: 100, hasHealer: false, hasQuarantine: false });
    let infectedSeen = 0;
    for (let day = 0; day < 60; day++) {
      const outcome = d.advanceDay({ ...inputs, tick: day * 1440, dayOfYear: day % 360 });
      if (outcome.events.some((e) => e.type === 'disease')) infectedSeen += 1;
    }
    expect(infectedSeen).toBeGreaterThan(0);
  });
});

describe('disasters: save/load round-trip', () => {
  it('preserves burning state', () => {
    const d = makeWorld();
    d.ignite(4 * W + 4, 'hearth');
    d.advanceDay(baseInputs());
    const state = d.getState();

    const d2 = new Disasters(42, W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const wooden = x >= 3 && x <= 5 && y >= 3 && y <= 5;
        d2.configureTile(y * W + x, x, y, {
          flammable: wooden,
          material: wooden ? 'wood' : 'stone',
          hasWell: x === 4 && y === 4,
          hasBuilding: wooden,
        });
      }
    }
    d2.setState(state);
    const stillBurning: number[] = [];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (d2.isBurning(y * W + x)) stillBurning.push(y * W + x);
      }
    }
    expect(stillBurning.sort((a, b) => a - b)).toEqual([...state.burning].map(([index]) => index).sort((a, b) => a - b));
  });
  it('preserves disease SIR compartments above one person across save/load', () => {
    const d = new Disasters(1, W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        d.configureTile(y * W + x, x, y, {
          flammable: false,
          material: 'stone',
          hasWell: false,
          hasBuilding: false,
        });
      }
    }
    const inputs = baseInputs({ population: 100 });
    // Seed an outbreak and run it long enough for the SIR compartments to exceed
    // one person: these are counts (susceptible = population - infected), not
    // fractions bounded to [0, 1], so legitimate save state can be above 1.
    d.seedDisease(1);
    for (let day = 0; day < 40; day++) {
      d.advanceDay({ ...inputs, tick: day * 1440, dayOfYear: day % 360 });
    }
    const state = d.getState();
    expect(state.infected).toBeGreaterThan(1);
    expect(state.susceptible).toBeGreaterThan(1);

    const d2 = new Disasters(1, W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        d2.configureTile(y * W + x, x, y, {
          flammable: false,
          material: 'stone',
          hasWell: false,
          hasBuilding: false,
        });
      }
    }
    d2.setState(state);
    const restored = d2.getState();
    expect(restored.susceptible).toBe(state.susceptible);
    expect(restored.infected).toBe(state.infected);
    expect(restored.recovered).toBe(state.recovered);
    expect(restored.diseaseActive).toBe(state.diseaseActive);
  });
});
describe('disasters: event isolation and input validation', () => {
  it('does not leak previous days events into the next advanceDay outcome', () => {
    const d = makeWorld();
    d.ignite(4 * W + 4, 'hearth');
    const day1 = d.advanceDay(baseInputs());
    const day1Events = day1.events;
    const day1Count = day1Events.length;

    d.advanceDay(baseInputs({ tick: 1440, dayOfYear: 101 }));

    // The day-1 snapshot must not grow when day 2 advances.
    expect(day1Events.length).toBe(day1Count);
    // Day 2's outcome must not contain day 1's fire events.
    const day2 = d.advanceDay(baseInputs({ tick: 2880, dayOfYear: 102 }));
    expect(day2.events.some((e) => e.description.includes('(4,4)'))).toBe(false);
  });

  it('spreads fire at most one hop per day (no same-day cascade)', () => {
    const d = new Disasters(1, W, H);
    // One-tile-wide wood corridor along y=4; ignite the left end.
    for (let x = 0; x < W; x++) {
      d.configureTile(4 * W + x, x, 4, {
        flammable: true,
        material: 'wood',
        hasWell: false,
        hasBuilding: true,
      });
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (y !== 4) {
          d.configureTile(y * W + x, x, y, {
            flammable: false,
            material: 'stone',
            hasWell: false,
            hasBuilding: false,
          });
        }
      }
    }
    d.ignite(4 * W + 0, 'hearth');
    const outcome = d.advanceDay(baseInputs());

    // Only direct neighbours (x=1) may ignite on day 1; nothing 2+ hops away.
    const farIgnites = outcome.effects.filter(
      (e) => e.kind === 'ignite' && e.x >= 2,
    );
    expect(farIgnites.length).toBe(0);
  });

  it('setState rejects out-of-bounds burning indices instead of crashing later', () => {
    const d = new Disasters(1, W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        d.configureTile(y * W + x, x, y, {
          flammable: false,
          material: 'stone',
          hasWell: false,
          hasBuilding: false,
        });
      }
    }

    expect(() =>
      d.setState({
        rng: [1, 2, 3, 4],
        burning: [[9999, 2]],
        burnt: [],
        susceptible: 0,
        infected: 0,
        recovered: 0,
        diseaseActive: false,
        famineActive: false,
        coldActive: false,
      }),
    ).toThrow();

    // After a rejected restore, the world is unchanged and safe to advance.
    expect(d.isBurning(9999)).toBe(false);
    expect(() => d.advanceDay(baseInputs())).not.toThrow();
  });
  it('setState rejection leaves the world unchanged (atomic restore)', () => {
    const d = makeWorld();
    d.ignite(30, 'hearth'); // (3, 3), wooden
    d.ignite(40, 'hearth'); // (4, 4), wooden well
    const beforeBurning = [...d.getState().burning].map(([i]) => i).sort();
    const beforeBurnt = [...d.getState().burnt].sort();

    // A valid burning entry followed by an out-of-bounds one must reject and
    // not partially apply.
    expect(() =>
      d.setState({
        rng: [1, 2, 3, 4],
        burning: [[3, 3], [9999, 1]],
        burnt: [],
        susceptible: 0,
        infected: 0,
        recovered: 0,
        diseaseActive: false,
        famineActive: false,
        coldActive: false,
      }),
    ).toThrow();
    expect([...d.getState().burning].map(([i]) => i).sort()).toEqual(beforeBurning);
    expect([...d.getState().burnt].sort()).toEqual(beforeBurnt);

    // An out-of-bounds burnt index after valid entries must also reject cleanly.
    expect(() =>
      d.setState({
        rng: [1, 2, 3, 4],
        burning: [[3, 2]],
        burnt: [1, 9999],
        susceptible: 0,
        infected: 0,
        recovered: 0,
        diseaseActive: false,
        famineActive: false,
        coldActive: false,
      }),
    ).toThrow();
    expect([...d.getState().burning].map(([i]) => i).sort()).toEqual(beforeBurning);
    expect([...d.getState().burnt].sort()).toEqual(beforeBurnt);

    // World is still safe to advance after a rejected restore.
    expect(() => d.advanceDay(baseInputs())).not.toThrow();
  });
  it('setState rejects NaN and non-integer burning indices, leaving the world unchanged', () => {
    const d = makeWorld();
    d.ignite(30, 'hearth');
    const beforeBurning = [...d.getState().burning].map(([i]) => i).sort();
    const beforeBurnt = [...d.getState().burnt].sort();

    for (const bad of [[NaN, 3], [3.5, 3], [-0.5, 3], [81, 3]] as [number, number][]) {
      expect(() =>
        d.setState({
          rng: [1, 2, 3, 4],
          burning: [bad],
          burnt: [],
          susceptible: 0,
          infected: 0,
          recovered: 0,
          diseaseActive: false,
          famineActive: false,
          coldActive: false,
        }),
      ).toThrow();
      expect([...d.getState().burning].map(([i]) => i).sort()).toEqual(beforeBurning);
      expect([...d.getState().burnt].sort()).toEqual(beforeBurnt);
    }
    expect(() => d.advanceDay(baseInputs())).not.toThrow();
  });
  it('setState rejects NaN and non-finite burning days, leaving the world unchanged', () => {
    const d = makeWorld();
    d.ignite(30, 'hearth');
    const beforeBurning = [...d.getState().burning].map(([i]) => i).sort();
    const beforeBurnt = [...d.getState().burnt].sort();

    for (const bad of [[3, NaN], [3, Infinity], [3, -Infinity]] as [number, number][]) {
      expect(() =>
        d.setState({
          rng: [1, 2, 3, 4],
          burning: [bad],
          burnt: [],
          susceptible: 0,
          infected: 0,
          recovered: 0,
          diseaseActive: false,
          famineActive: false,
          coldActive: false,
        }),
      ).toThrow();
      expect([...d.getState().burning].map(([i]) => i).sort()).toEqual(beforeBurning);
      expect([...d.getState().burnt].sort()).toEqual(beforeBurnt);
    }
    expect(() => d.advanceDay(baseInputs())).not.toThrow();
  });
  it('setState does not leave NaN SIR compartments after restore', () => {
    const d = makeWorld();
    d.setState({
      rng: [1, 2, 3, 4],
      burning: [],
      burnt: [],
      susceptible: NaN,
      infected: Infinity,
      recovered: -Infinity,
      diseaseActive: false,
      famineActive: false,
      coldActive: false,
    });
    const s = d.getState();
    expect(s.susceptible).toBe(0);
    expect(s.infected).toBe(1);
    expect(s.recovered).toBe(0);
  });
});
