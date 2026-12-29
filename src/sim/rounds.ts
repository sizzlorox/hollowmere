/**
 * The day of whoever was born in the town: where they are and what they are
 * about. A settler's day comes out of its needs and its mind (mind.ts); the
 * town-born have neither and keep a round by the clock (systems/rounds.ts).
 * Whatever sends people on errands of its own asks `fendsForItself` first.
 */
import type { Entity, World } from './ecs.js';
import { Position, savedPositionProblem } from './position.js';
import type { Villager } from './villager.js';

/** A town-born villager's round: what it is about now and its walk there. */
export class Rounds {
  /** What it is doing, as the inspector words it. */
  doing = '';
  /** The part of day (scorer.ts DayPart) it was sent out in; '' before the first. */
  part = '';
  destination: [number, number] | null = null;
  path: [number, number][] = [];
  /** Index into `path` of the next tile to step onto (path[0] is the start). */
  pathIndex = 0;

  constructor(..._args: unknown[]) {}
}

const isTile = (at: unknown): boolean =>
  Array.isArray(at) && at.length === 2 && savedPositionProblem({ x: at[0], y: at[1] }) === undefined;

/** Why a saved round cannot be walked; undefined when it can. */
export function savedRoundsProblem({
  destination,
  path,
  pathIndex,
}: Readonly<Record<string, unknown>>): string | undefined {
  if (destination !== null && !isTile(destination)) return 'destination must be a tile or null';
  if (!Array.isArray(path) || !path.every(isTile)) return 'path must be a list of tiles';
  if (!Number.isInteger(pathIndex) || (pathIndex as number) < 0) return 'pathIndex must be a step along the path';
  return undefined;
}

/** Put town-born `villager` on the map, at home, to keep its round from there.
 *  One already on the map stays where it is. */
export function putOnRounds(world: World, entity: Entity, villager: Villager): void {
  const [x, y] = villager.homeTile;
  if (!world.hasComponent(entity, Position)) world.addComponent(entity, Position, { x, y });
  if (!world.hasComponent(entity, Rounds)) world.addComponent(entity, Rounds);
}

/** Whether `entity` walks where its own mind sends it, so can be given an
 *  errand, a load or a tree to fell. */
export const fendsForItself = (world: World, entity: Entity): boolean =>
  world.hasComponent(entity, Position) && !world.hasComponent(entity, Rounds);
