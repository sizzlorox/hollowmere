/**
 * Seen in the running game: animals played their walk animation but stayed on
 * one tile for days (the herd moved only at midnight, all steps at once), and
 * villagers stood hammering with goal 'work' for days: jobless villagers kept a
 * 'work' goal with nowhere to go, and builders were sent to sites still waiting
 * for materials.
 *
 * Seed 42, 60 game days, every entity sampled each game hour:
 *  - an animal drawn walking moved in its latest behaviour step, and one that
 *    walks most of a day covers ground that day;
 *  - no villager keeps the same work goal and target for more than a game day
 *    without the work progressing, and no villager stays stuck on a trip;
 *  - the animation the renderer picks matches the sim: an idle villager
 *    stands idle, a work pose only at the workplace.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { init, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { renderState } from '../../src/worker/render-state.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { MindComponent } from '../../src/sim/mind.js';
import { Movement, Villager } from '../../src/sim/villager.js';
import { Building } from '../../src/sim/building.js';
import { Position } from '../../src/sim/position.js';
import { SkillPracticeComponent } from '../../src/sim/skills-social.js';
import { buildEntities, ANIMAL_ENTITY_ID_OFFSET } from '../../src/renderer/sim-feed.js';
import { entityAnimation } from '../../src/renderer/art.js';
import simData from '../../data/tuning.js';

const SEED = 42;
const DAYS = 60;
const HOUR = 60;
/** Game minutes between two animal behaviour steps. */
const STEP_TICKS =
  TICKS_PER_DAY / (simData.ecology.animal as unknown as { individual: { stepsPerDay: number } }).individual.stepsPerDay;
/** Tiles a mostly-walking animal must cover in a day. */
const MIN_TILES_PER_WALKING_DAY = 3;
/** Hourly samples a villager may go without progress: one game day. */
const MAX_STALL_HOURS = 24;
const WORK_POSES = new Set(['build', 'chop', 'farm', 'gather']);

interface Violation {
  hour: number;
  what: string;
}

/** Chebyshev distance from (x, y) to the nearest tile of a building. */
function distanceToBuilding(x: number, y: number, workplace: number): number {
  const world = ww.settlement!.agentView().world;
  const b = world.getComponent(workplace, Building);
  const pos = world.getComponent(workplace, Position);
  if (!b || !pos) return Infinity;
  let best = Infinity;
  for (const f of b.footprint) best = Math.min(best, Math.max(Math.abs(pos.x + f.dx - x), Math.abs(pos.y + f.dy - y)));
  return best;
}

/** What "the work moved on" means for a villager: where it is, and for a
 *  building site the site's state; for a finished workplace, its practice. */
function progressSignature(entity: number, v: Villager, pos: Position): string {
  const world = ww.settlement!.agentView().world;
  const parts = [`${pos.x},${pos.y}`];
  if (v.workplace !== null) {
    const b = world.getComponent(v.workplace, Building);
    if (b && b.wantsBuilder()) parts.push(`${b.state}:${b.progress.toFixed(6)}:${b.condition.toFixed(6)}`);
    else {
      const practice = world.getComponent(entity, SkillPracticeComponent);
      parts.push(practice ? String(Math.max(...Object.values(practice.practicedAt))) : '-');
    }
  }
  return parts.join('|');
}

describe(`seed ${SEED}: animals and villagers move and finish work (${DAYS} game days, hourly)`, () => {
  const animalWalkWithoutStep: Violation[] = [];
  const animalLazyDays: Violation[] = [];
  const workStalls: Violation[] = [];
  const stuckTrips: Violation[] = [];
  const idleNotIdle: Violation[] = [];
  const poseAwayFromWork: Violation[] = [];
  let animalWalkSamples = 0;
  let villagerWorkSamples = 0;

  beforeAll(() => {
    init(SEED);
    const world = () => ww.settlement!.agentView().world;
    const prevVillager = new Map<number, { x: number; y: number }>();
    const stall = new Map<number, { key: string; sig: string; hours: number }>();
    const trip = new Map<number, { key: string; hours: number }>();
    const walkHours = new Map<number, number>();
    const pathTiles = new Map<number, number>();
    const lastAnimal = new Map<number, { x: number; y: number }>();

    for (let hour = 1; hour <= DAYS * 24; hour++) {
      for (let t = 0; t < HOUR - STEP_TICKS; t++) tick();
      const beforeStep = new Map(renderState().animals.map((a) => [a.id, { x: a.x, y: a.y }] as const));
      for (let t = 0; t < STEP_TICKS; t++) tick();
      const rs = renderState();

      // ---- animals -------------------------------------------------------
      const entities = buildEntities(rs, 'Summer');
      const animalEntities = new Map(
        entities.filter((e) => e.kind === 'animal').map((e) => [e.id - ANIMAL_ENTITY_ID_OFFSET, e] as const),
      );
      for (const a of rs.animals) {
        const before = beforeStep.get(a.id);
        const anim = entityAnimation(animalEntities.get(a.id)!);
        if (anim === 'walk') {
          animalWalkSamples++;
          walkHours.set(a.id, (walkHours.get(a.id) ?? 0) + 1);
          if (before && before.x === a.x && before.y === a.y) {
            animalWalkWithoutStep.push({
              hour,
              what: `animal ${a.id} (${a.species}) drawn walking (${a.state}) but did not move in its last step at ${a.x},${a.y}`,
            });
          }
        }
        const last = lastAnimal.get(a.id);
        if (last)
          pathTiles.set(a.id, (pathTiles.get(a.id) ?? 0) + Math.max(Math.abs(a.x - last.x), Math.abs(a.y - last.y)));
        lastAnimal.set(a.id, { x: a.x, y: a.y });
      }
      if (hour % 24 === 0) {
        for (const [id, hours] of walkHours) {
          const tiles = pathTiles.get(id) ?? 0;
          if (hours >= 12 && tiles < MIN_TILES_PER_WALKING_DAY) {
            animalLazyDays.push({
              hour,
              what: `animal ${id} drawn walking ${hours}/24 h but covered ${tiles} tiles that day`,
            });
          }
        }
        walkHours.clear();
        pathTiles.clear();
      }

      // ---- villagers -----------------------------------------------------
      const villagerEntities = new Map(entities.filter((e) => e.kind === 'villager').map((e) => [e.id, e] as const));
      for (const rv of rs.villagers) {
        if (rv.dead) continue;
        const w = world();
        // Render ids are genealogy ids; the ECS needs the entity.
        const entity = ww.settlement!.agentView().entityOf(rv.id)!;
        const v = w.getComponent(entity, Villager);
        const pos = w.getComponent(entity, Position);
        const mind = w.getComponent(entity, MindComponent);
        const move = w.getComponent(entity, Movement);
        if (!v || !pos || !mind) continue;
        const prev = prevVillager.get(rv.id);
        prevVillager.set(rv.id, { x: rv.x, y: rv.y });
        const place = villagerEntities.get(rv.id);
        if (!place || !prev) continue;
        const anim = entityAnimation({ ...place, prevTx: prev.x, prevTy: prev.y });
        const moved = prev.x !== rv.x || prev.y !== rv.y;

        if (mind.currentGoalId === null && !moved && anim !== 'idle') {
          idleNotIdle.push({
            hour,
            what: `villager ${rv.id} has no goal and stands still but is drawn '${anim}' (action ${rv.action})`,
          });
        }
        if (WORK_POSES.has(anim) && rv.action === 'work at job') {
          villagerWorkSamples++;
          // A camp chore (sim/jobs.ts CampChores) works for the stockpile, no
          // building: its place of work is the chore tile it was given. A
          // logger's is the tree it is felling (sim/systems/logging.ts).
          const choreTile =
            ww.settlement!.treeBeingFelled(entity) ??
            (v.workplace !== null && !w.hasComponent(v.workplace, Building) ? ww.settlement!.jobTileOf(entity) : null);
          const away =
            v.workplace === null
              ? Infinity
              : choreTile
                ? Math.max(Math.abs(rv.x - choreTile[0]), Math.abs(rv.y - choreTile[1]))
                : distanceToBuilding(rv.x, rv.y, v.workplace);
          if (away > 1)
            poseAwayFromWork.push({
              hour,
              what: `villager ${rv.id} drawn '${anim}' ${away} tiles from its workplace ${v.workplace}`,
            });
        }

        const dest = move?.destination ? `${move.destination[0]},${move.destination[1]}` : 'none';
        if (mind.currentGoalId === 'work') {
          const key = `${v.workplace}|${dest}`;
          const sig = progressSignature(entity, v, pos);
          const s = stall.get(rv.id);
          if (s && s.key === key && s.sig === sig) {
            s.hours++;
            if (s.hours === MAX_STALL_HOURS + 1) {
              workStalls.push({
                hour,
                what: `villager ${rv.id} at ${rv.x},${rv.y}: goal work, workplace ${v.workplace}, destination ${dest}, no progress for over a game day`,
              });
            }
          } else stall.set(rv.id, { key, sig, hours: 0 });
        }
        // Hours on another goal (a meal, a chat) neither count nor excuse: a
        // worker who keeps coming back to the same stalled job is stalled.

        if (move?.destination) {
          const key = `${dest}|${rv.x},${rv.y}`;
          const tr = trip.get(rv.id);
          if (tr && tr.key === key) {
            tr.hours++;
            if (tr.hours === MAX_STALL_HOURS + 1)
              stuckTrips.push({
                hour,
                what: `villager ${rv.id} stuck at ${rv.x},${rv.y} heading for ${dest} for a game day`,
              });
          } else trip.set(rv.id, { key, hours: 0 });
        } else trip.delete(rv.id);
      }
    }
  }, 600_000);

  const show = (v: Violation[]): string =>
    v
      .slice(0, 8)
      .map((x) => `day ${Math.floor(x.hour / 24)} h${x.hour % 24}: ${x.what}`)
      .join('\n');

  it('animals are drawn walking at times (the check is not vacuous)', () => {
    expect(animalWalkSamples).toBeGreaterThan(1000);
  });

  it('an animal drawn walking moved in its latest behaviour step', () => {
    expect(animalWalkWithoutStep.length, show(animalWalkWithoutStep)).toBe(0);
  });

  it(`an animal drawn walking most of a day covers at least ${MIN_TILES_PER_WALKING_DAY} tiles that day`, () => {
    expect(animalLazyDays.length, show(animalLazyDays)).toBe(0);
  });

  it('villagers are drawn working at times (the check is not vacuous)', () => {
    expect(villagerWorkSamples).toBeGreaterThan(100);
  });

  it('no villager keeps the same work goal and target for over a game day without progress', () => {
    expect(workStalls.length, show(workStalls)).toBe(0);
  });

  it('no villager stays stuck on a trip for a game day', () => {
    expect(stuckTrips.length, show(stuckTrips)).toBe(0);
  });

  it('a villager with no goal standing still is drawn idle', () => {
    expect(idleNotIdle.length, show(idleNotIdle)).toBe(0);
  });

  it('a villager is drawn in a work pose only at its workplace', () => {
    expect(poseAwayFromWork.length, show(poseAwayFromWork)).toBe(0);
  });
});
