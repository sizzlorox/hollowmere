import { describe, expect, it } from 'vitest';
import { balanceJobs } from '../../src/sim/balance-host.js';

describe('balanceJobs', () => {
  it('runs one thread on the owner PC by default', () => {
    expect(balanceJobs(undefined, {}, 16)).toBe(1);
    expect(balanceJobs(1, {}, 16)).toBe(1);
  });

  it('refuses more than one thread off the cloud worker and names it', () => {
    expect(() => balanceJobs(4, {}, 16)).toThrow(/cloud worker/);
  });

  it('uses every core on the cloud worker unless told otherwise', () => {
    expect(balanceJobs(undefined, { CLOUD_WORKER: '1' }, 16)).toBe(16);
    expect(balanceJobs(4, { CLOUD_WORKER: '1' }, 16)).toBe(4);
  });
});
