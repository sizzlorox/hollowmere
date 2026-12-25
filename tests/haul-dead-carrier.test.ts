import { it, expect } from 'vitest';
import { World } from '../src/sim/ecs.js';
import { Position } from '../src/sim/position.js';
import { Villager } from '../src/sim/villager.js';
import { Hauling, HaulSystem } from '../src/sim/haul.js';
import { WorkLoadSystem } from '../src/sim/work-loads.js';
import { Stockpile } from '../src/sim/storage.js';
import { Building } from '../src/sim/building.js';

it('probe: a dead worker stops hauling', () => {
  const world = new World();
  const wp = world.createEntity();
  world.addComponent(wp, Position, { x: 12, y: 4 });
  world.addComponent(wp, Building, { typeId: 'woodcutter', state: 'active' });
  const w = world.createEntity();
  world.addComponent(w, Position, { x: 12, y: 5 });
  world.addComponent(w, Villager, {
    name: 'T', sex: 'male', ageYears: 30, mother: null, father: null, spouse: null, children: [],
    traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
    skills: { farming: 0, woodcutting: 0, building: 0, hunting: 0, crafting: 0, healing: 0, teaching: 0 },
    weightLimitKg: 15, home: null, workplace: null,
  });
  world.addComponent(w, Hauling);
  const y = world.createEntity();
  world.addComponent(y, Position, { x: 2, y: 5 });
  world.addComponent(y, Stockpile, { typeId: 'stockpileYard', capacityKg: 5000 } as never);
  const work = new WorkLoadSystem();
  const haul = new HaulSystem();
  let t = 0;
  while (!world.getComponent(w, Hauling)!.jobEntity && t < 500) {
    t++;
    work.tick(world, t, [{ entity: w, workplace: wp }], y, () => 1);
    haul.tick(world);
  }
  expect(world.getComponent(w, Hauling)!.jobEntity).not.toBeNull();
  world.getComponent(w, Villager)!.dead = true;
  const p0 = { ...world.getComponent(w, Position)! };
  for (let i = 0; i < 5; i++) haul.tick(world);
  const p1 = world.getComponent(w, Position)!;
  expect([p1.x, p1.y]).toEqual([p0.x, p0.y]);
});
