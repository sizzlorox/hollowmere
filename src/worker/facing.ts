/** 8-way facing of a world-tile step (dx, dy): 0 = screen south (+x+y),
 *  clockwise on screen (1 = south-west, 2 = west, ... 7 = south-east).
 *  A zero step keeps `fallback`. */
export function directionOf(dx: number, dy: number, fallback: number): number {
  if (dx === 0 && dy === 0) return fallback;
  const sx = dx - dy;
  const sy = dx + dy;
  const angle = Math.atan2(-sx, sy);
  return (Math.round(angle / (Math.PI / 4)) + 8) % 8;
}
