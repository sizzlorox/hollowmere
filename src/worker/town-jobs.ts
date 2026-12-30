/**
 * Who does what in the town, for the town view's jobs list (BRIEF: "a list of
 * jobs with how many people hold each"). Counted from the working-age
 * villagers themselves, each exactly once, so holders and labourers always sum
 * to the working population. Pure reads.
 */
import simData from '../../data/tuning.js';
import { Building } from '../sim/building.js';
import type { World } from '../sim/ecs.js';
import { jobSkillOf } from '../sim/jobs.js';
import { Stockpile } from '../sim/storage.js';
import { Villager } from '../sim/villager.js';

/** One job and how many hold it; 0 when a workplace stands with nobody in it. */
export interface TownJob {
  readonly job: string;
  readonly holders: number;
}

/** The trade each kind of workplace employs. */
export const JOB_TITLES: Readonly<Record<string, string>> = {
  woodcutter: 'woodcutter',
  forester: 'forester',
  charcoalKiln: 'charcoaler',
  field: 'farmer',
  orchard: 'orchardist',
  pasture: 'herder',
  dairy: 'dairy worker',
  foragerHut: 'forager',
  mill: 'miller',
  bakery: 'baker',
  bloomery: 'smelter',
  smithy: 'smith',
  tanner: 'tanner',
  tailor: 'tailor',
  potter: 'potter',
  smokehouse: 'smoker',
  malthouse: 'maltster',
  brewhouse: 'brewer',
  quarry: 'quarrier',
  mine: 'miner',
  herbalist: 'herbalist',
  hunterLodge: 'hunter',
  fisherHut: 'fisher',
};

/** Working on a site or a repair, whatever is being built. */
const BUILDER = 'builder';
/** Founders chopping and gathering for the camp stockpile (sim/jobs.ts
 *  CampChores); the inspector names the workplace the same. */
const CAMP_CHORES = 'camp chores';

function jobAt(b: Building): string {
  // A building with no trade of its own (a house just finished) had a builder.
  if (b.wantsBuilder() || jobSkillOf(b.typeId, b.state) === null) return BUILDER;
  return JOB_TITLES[b.typeId] ?? b.typeId;
}

/** Every job in the town with its holders, and the working-age villagers with
 *  none (the labourers). */
export function townJobs(world: World): { jobs: TownJob[]; labourers: number } {
  const holders = new Map<string, number>();
  for (const [, b] of world.query(Building)) {
    if (!b.wantsBuilder() && jobSkillOf(b.typeId, b.state) !== null) holders.set(jobAt(b), 0);
  }
  let labourers = 0;
  for (const [, v] of world.query(Villager)) {
    if (v.dead || v.ageYears < simData.lifecycle.childMaxYears) continue;
    const building = v.workplace === null ? undefined : world.getComponent(v.workplace, Building);
    const camp = v.workplace !== null && world.hasComponent(v.workplace, Stockpile);
    const job = building ? jobAt(building) : camp ? CAMP_CHORES : null;
    if (job === null) labourers++;
    else holders.set(job, (holders.get(job) ?? 0) + 1);
  }
  return { jobs: [...holders].map(([job, n]) => ({ job, holders: n })), labourers };
}
