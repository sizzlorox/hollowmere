/** A villager is drawn at 'work at job' only while it stands working its job. */
import { describe, it, expect } from 'vitest';
import { drawnAction } from '../../src/worker/render-state.js';
import { actionAnimation } from '../../src/renderer/game-id.js';

describe('drawnAction: the plan action the renderer draws', () => {
  it('draws work at job (a work pose) while the villager works at its job', () => {
    expect(drawnAction(['work at job'], true)).toBe('work at job');
    expect(actionAnimation(drawnAction(['work at job'], true), 'crafting')).toBe('build');
  });

  it('draws idle, never hammering, while a worker is not at its job', () => {
    expect(drawnAction(['work at job'], false)).toBe('idle');
    expect(actionAnimation(drawnAction(['work at job'], false), 'crafting')).toBe('idle');
  });

  it('draws idle with no plan and other actions as they are', () => {
    expect(drawnAction([], false)).toBe('idle');
    expect(drawnAction(['forage for food'], false)).toBe('forage for food');
    expect(drawnAction(['go home', 'sleep at home'], false)).toBe('go home');
  });
});
