/** A check's --timeout that is no number of seconds is refused before it runs. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script, no types
import { run as framing } from '../scripts/check-framing.mjs';
// @ts-expect-error plain .mjs script, no types
import { run as pace } from '../scripts/check-pace.mjs';
// @ts-expect-error plain .mjs script, no types
import { run as panels } from '../scripts/check-panels.mjs';

type Run = (argv: string[], open: () => Promise<never>) => Promise<void>;
const open = () => Promise.reject(new Error('the check started'));

describe.each<[string, Run]>([
  ['check-framing', framing],
  ['check-pace', pace],
  ['check-panels', panels],
])('%s --timeout', (_name, run) => {
  it.each(['abc', '4m', '0', '-5', 'Infinity', ''])('refuses "%s"', async (value) => {
    await expect(run(['--timeout', value], open)).rejects.toThrow('--timeout must be a number of seconds above 0');
  });

  it('refuses a missing value', async () => {
    await expect(run(['--timeout'], open)).rejects.toThrow('--timeout');
  });

  it('starts with a number of seconds', async () => {
    await expect(run(['--timeout', '240'], open)).rejects.toThrow('the check started');
  });
});
