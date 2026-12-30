/**
 * BRIEF M4 "plausible age pyramid and life expectancy": old age takes a rising
 * share of the elders each year (lifecycle.oldAgeDeathByAge), so a quiet town
 * does not fill up with people who all live to `maxAgeYears`.
 */
import { describe, expect, it } from 'vitest';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { World } from '../../src/sim/ecs.js';
import { LifecycleSystem } from '../../src/sim/lifecycle.js';
import { Villager } from '../../src/sim/villager.js';
import simData from '../../data/tuning.js';

const DAYS_PER_YEAR = 360;
const { maxAgeYears, elderMinYears, oldAgeDeathByAge } = simData.lifecycle;

/** How many of `people` villagers aged `ageYears` old age takes within `years`. */
function takenByAge(ageYears: number, years: number, people = 400): number {
  const world = new World();
  const lifecycle = new LifecycleSystem(9);
  for (let i = 0; i < people; i++) {
    world.addComponent(world.createEntity(), Villager, {
      name: `v${i}`,
      sex: 'male',
      ageYears,
      mother: null,
      father: null,
      spouse: null,
      children: [],
      traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
      skills: { farming: 0, woodcutting: 0, building: 0, hunting: 0, crafting: 0, healing: 0, teaching: 0 },
      weightLimitKg: 15,
      home: null,
      workplace: null,
    });
  }
  let taken = 0;
  for (let day = 0; day < years * DAYS_PER_YEAR; day++) {
    const { deaths } = lifecycle.tick(world, day * TICKS_PER_DAY);
    for (const { cause } of deaths) if (cause === 'oldAge') taken++;
  }
  return taken;
}

describe('old age', () => {
  it('takes some of the elders long before the greatest age', () => {
    const share = takenByAge(elderMinYears, 10) / 400;
    expect(share).toBeGreaterThan(0.15);
    expect(share).toBeLessThan(0.6);
  });

  it('takes more of them the older they are', () => {
    expect(takenByAge(maxAgeYears - 5, 4)).toBeGreaterThan(2 * takenByAge(elderMinYears, 4));
  });

  it('takes nobody of working age', () => {
    expect(takenByAge(elderMinYears - 5, 4)).toBe(0);
  });

  it('leaves some who reach the greatest age', () => {
    expect(takenByAge(elderMinYears, maxAgeYears - elderMinYears - 1)).toBeLessThan(0.9 * 400);
  });

  it('its yearly chances start with the elders and rise', () => {
    expect(oldAgeDeathByAge[0].fromYears).toBe(elderMinYears);
    for (let i = 1; i < oldAgeDeathByAge.length; i++) {
      expect(oldAgeDeathByAge[i].fromYears).toBeGreaterThan(oldAgeDeathByAge[i - 1].fromYears);
      expect(oldAgeDeathByAge[i].perYear).toBeGreaterThan(oldAgeDeathByAge[i - 1].perYear);
    }
  });
});
