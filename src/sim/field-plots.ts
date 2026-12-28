/** Which field of the economy lies on which plot of the map: field i on the
 *  i-th 'field' building. A field ordered with no map has no plot. */
import { buildingsOf } from './buildings-by-type.js';
import type { FieldTurn } from './crops.js';
import { fieldSown } from './economy.js';
import type { Entity } from './ecs.js';
import { Position } from './position.js';
import type { Town } from './town.js';

/** What grows, or grew last, on field plot `plot`; null when that is nothing. */
export function cropOn(town: Town, plot: Entity): string | null {
  const i = buildingsOf(town.world, 'field').findIndex(([entity]) => entity === plot);
  return town.economy.getFields()[i]?.crop ?? null;
}

/** A field as the town board shows it, and where its plot lies. */
export interface PostedField extends FieldTurn {
  readonly site?: { readonly x: number; readonly y: number };
}

/** Every field for the town board, in the economy's order. */
export function postedFields(town: Town): PostedField[] {
  const plots = buildingsOf(town.world, 'field');
  return town.economy.getFields().map((field, i) => {
    const at = plots[i] && town.world.getComponent(plots[i][0], Position);
    return { crop: field.crop, sown: fieldSown(field), ...(at ? { site: { x: at.x, y: at.y } } : {}) };
  });
}
