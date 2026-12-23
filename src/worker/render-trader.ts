/** The travelling trader as the renderer is sent them (render-state.ts). */
import type { Settlement } from '../sim/settlement.js';
import { traderOf } from '../sim/systems/trader.js';
import { directionOf } from './facing.js';

/** A trader walking to or from the trading post, or standing at it. */
export interface RenderTrader {
  name: string;
  x: number;
  y: number;
  /** 0..7, 0 = screen south, clockwise. */
  direction: number;
  action: 'walk' | 'idle';
  /** Index of the trading post among the town's buildings (a click on the
   *  trader inspects it), or -1 when it has fallen. */
  post: number;
}

export function renderTrader(settlement: Settlement): RenderTrader | null {
  const trader = traderOf(settlement).seen();
  if (trader === null) return null;
  const { name, x, y, next } = trader;
  return {
    name,
    x,
    y,
    direction: next ? directionOf(next[0] - x, next[1] - y, 0) : 0,
    action: next ? 'walk' : 'idle',
    post: settlement.getBuildingSites().findIndex((b) => b.typeId === 'tradingPost'),
  };
}
