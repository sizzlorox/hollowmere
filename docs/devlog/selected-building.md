# A selected building stays readable

![Before, villager followed; after, villager followed; after, dairy selected](selected-building-before-after.png)

Seed 42, day 200, 20:00, 3x crop. Left: before, following Cedric. Middle:
after, the same. Right: after, the dairy clicked.

Three things stacked up on the building next to the followed villager:

- Every sprite on the selected tile was multiplied by orange, and its ground by
  yellow. Both tints are gone; the ring and the pointer are the only mark.
- The see-through fade ghosted houses that hid nothing, because it counted the
  empty top of the sprite's frame as roof. It now uses 86% of that height. Over
  every building type and the tiles around it, checked against the PNGs, no
  building that hides more than 60% of a villager stays solid.
- A building selected itself faded when a villager stood inside it. The fade
  now applies only when a villager or animal is what is selected.

A building that does hide the followed villager still fades to 60%, in its own
colours.

Pixels of the sprite's body in the live page, against the same page with the
building not selected:

| frame | mean RGB | contrast (luminance std dev) | mean difference |
| --- | --- | --- | --- |
| house, not selected | 63, 52, 51 | 27.2 | 0 |
| house, villager followed, before | 61, 58, 57 | 19.5 | 10.2 |
| house, villager followed, after | 63, 52, 51 | 27.2 | 0 |
| dairy, not selected | 40, 36, 43 | 20.3 | 0 |
| dairy, selected, after | 40, 36, 43 | 20.3 | 0 |

`tests/renderer/selection-art.test.ts` keeps this true.
