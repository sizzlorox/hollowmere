/**
 * The council's elders: how the town elects them, and what their traits make
 * of the council (BRIEF: the council's style "comes from the traits of its
 * elected elders").
 *
 * An elder sits for life. Each free seat goes to one ballot of all grown-ups:
 * everyone votes for the person, never themselves, whose nature is nearest
 * their own, and years win votes too.
 *
 * Deterministic: a ballot depends on the people alone, not on their order.
 */
import simData from '../../data/sim.json';
import type { SimElders } from '../../data/sim.d.js';
import type { CouncilPersonality } from './council.js';
import type { Town } from './town.js';
import { TRAITS } from './traits.js';
import { Villager, type TraitSet } from './villager.js';

/** One who sits on the council, by genealogy id. */
export interface Elder {
  readonly id: number;
  readonly name: string;
  readonly traits: Readonly<TraitSet>;
}

/** A living grown-up, who votes and can be voted for. */
export interface Candidate extends Elder {
  readonly ageYears: number;
}

/** A seat won, with `votes` of the votes of `voters` people. */
export interface Seat {
  readonly candidate: Candidate;
  readonly votes: number;
  readonly voters: number;
}

const tuning: SimElders = simData.council.elders;
/** How many elders a council has. */
export const SEATS = tuning.seats;
const GROWN_UP: number = simData.lifecycle.childMaxYears;
/** More years than these win no more votes. */
const FULL_YEARS = 60;

/** The town's living grown-ups. */
export function grownUps(town: Town): Candidate[] {
  const out: Candidate[] = [];
  for (const [entity, v] of town.world.query(Villager)) {
    const id = town.entityToGenealogy.get(entity);
    if (v.dead || v.ageYears < GROWN_UP || id === undefined) continue;
    out.push({ id, name: v.name, ageYears: v.ageYears, traits: v.traits });
  }
  return out;
}

/** How well `c` stands with everyone, by years lived: 0..1. */
const standing = (c: Candidate): number => Math.min(1, c.ageYears / FULL_YEARS);
/** How unlike each other two people are. */
const difference = (a: Elder, b: Elder): number =>
  TRAITS.reduce((sum, trait) => sum + Math.abs(a.traits[trait] - b.traits[trait]), 0);

/** Who wins `seats` seats, a ballot each, when the people of ids `sitting`
 *  already have one (they vote as well). Fewer when people run out. */
export function electElders(people: readonly Candidate[], sitting: readonly number[], seats: number): Seat[] {
  // Of equals the first wins below: the one of better standing, then who came first.
  let running = people.filter((p) => !sitting.includes(p.id)).sort((a, b) => standing(b) - standing(a) || a.id - b.id);
  const won: Seat[] = [];
  while (won.length < seats && running.length > 0) {
    const votes = new Map<Candidate, number>(running.map((c) => [c, 0]));
    for (const voter of people) {
      let choice: Candidate | null = null;
      let best = -Infinity;
      for (const c of running) {
        if (c.id === voter.id) continue;
        const appeal = standing(c) - difference(voter, c);
        if (appeal > best) {
          best = appeal;
          choice = c;
        }
      }
      if (choice) votes.set(choice, votes.get(choice)! + 1);
    }
    const candidate = running.reduce((lead, c) => (votes.get(c)! > votes.get(lead)! ? c : lead));
    won.push({ candidate, votes: votes.get(candidate)!, voters: people.length });
    running = running.filter((c) => c !== candidate);
  }
  return won;
}

/** The council that `elders`, at least one, make: the even-tempered, 0.5 throughout. */
export function personalityOf(elders: ReadonlyArray<Pick<Elder, 'traits'>>): CouncilPersonality {
  const mean = (trait: keyof TraitSet): number => elders.reduce((sum, e) => sum + e.traits[trait], 0) / elders.length;
  const careful = 1 - mean('bravery');
  return {
    caution: (mean('frugality') + careful) / 2,
    expansionism: (mean('sociability') + mean('bravery')) / 2,
    farmingFirst: (mean('diligence') + careful) / 2,
  };
}

/** Words for the two sides of a scale: below its middle, above it. */
type Sides = readonly [string, string];

const KNOWN_FOR: Readonly<Record<keyof TraitSet, Sides>> = {
  diligence: ['easygoing', 'hard-working'],
  sociability: ['reserved', 'good company'],
  bravery: ['careful', 'brave'],
  frugality: ['open-handed', 'thrifty'],
};

const STYLES: Readonly<Record<keyof CouncilPersonality, Sides>> = {
  caution: ['bold', 'cautious'],
  expansionism: ['content with a small town', 'expansionist'],
  farmingFirst: ['hunting-first', 'farming-first'],
};

/** The side of the middle `value` leans to: -1 below, 1 above, 0 neither. */
export function leaning(value: number): -1 | 0 | 1 {
  if (Math.abs(value - 0.5) < tuning.leaningFrom) return 0;
  return value < 0.5 ? -1 : 1;
}

/** The words for the sides `values` lean to; `none` when they lean to none. */
function inWords<K extends string>(
  words: Readonly<Record<K, Sides>>,
  values: Readonly<Record<K, number>>,
  none: string,
): string {
  const said = (Object.keys(words) as K[]).flatMap((key) => {
    const side = leaning(values[key]);
    return side === 0 ? [] : [words[key][side < 0 ? 0 : 1]];
  });
  return said.length === 0 ? none : said.join(', ');
}

/** Why each seat was won, and what council `personality` is now, line by line. */
export function electionReasons(seats: readonly Seat[], personality: CouncilPersonality): string[] {
  return [
    ...seats.map(({ candidate: { name, ageYears, traits }, votes, voters }) => {
      const result = voters === 1 ? 'the only grown-up' : `${votes} of ${voters} votes`;
      return `${name}, aged ${Math.floor(ageYears)}, ${result}: ${inWords(KNOWN_FOR, traits, 'even-tempered')}`;
    }),
    `the elders' council is ${inWords(STYLES, personality, 'even-handed')}`,
  ];
}

/** Check saved elders, copying them; none for a save from before elections.
 *  Throws a RangeError when malformed. */
export function readElders(value: unknown): Elder[] {
  if (value === undefined) return [];
  const fail = (what: string): never => {
    throw new RangeError(`council.setState: ${what}`);
  };
  if (!Array.isArray(value)) return fail('elders must be a list');
  if (value.length > SEATS) return fail(`elders must number at most ${SEATS}`);
  const seen = new Set<number>();
  return value.map((raw: unknown, i): Elder => {
    const { id, name, traits } = (raw ?? {}) as Partial<Elder>;
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || seen.has(id))
      return fail(`elder ${i} has no villager id of their own`);
    if (typeof name !== 'string') return fail(`elder ${i} has no name`);
    seen.add(id);
    const checked = TRAITS.map((trait): [string, number] => {
      const amount = traits?.[trait];
      return typeof amount === 'number' && amount >= 0 && amount <= 1
        ? [trait, amount]
        : fail(`elder ${i} trait ${trait} must be a number in 0..1`);
    });
    return { id, name, traits: Object.fromEntries(checked) as unknown as TraitSet };
  });
}
