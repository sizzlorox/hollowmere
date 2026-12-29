/** The gate's browser-checks step: which checks its one session runs. */
import { readdirSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script, no types
import { loadChecks } from '../scripts/browser-checks.mjs';

describe("the gate's browser session", () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };
  const { verify } = JSON.parse(readFileSync('wololo.config.json', 'utf8')) as {
    verify: { steps: { name: string; run?: string; paths?: string[]; when?: string }[] };
  };
  const given = [...(scripts['browser-checks'] ?? '').matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  /** Checks a person starts by hand: no gate runs them. */
  const BY_HAND = ['check-fire.mjs', 'check-flood.mjs', 'check-harvest.mjs', 'check-layout.mjs'];

  it('can load every check script, except the ones run by hand, and both watches', async () => {
    const checks: { name: string; file: string }[] = await loadChecks(given);
    const files = checks.map((c) => basename(c.file)).filter((f) => f !== 'screenshot.mjs');
    const wanted = readdirSync('scripts').filter((f) => /^check-.*\.mjs$/.test(f) && !BY_HAND.includes(f));
    expect(files.sort()).toEqual(wanted.sort());
    expect(checks.map((c) => c.name)).toEqual(expect.arrayContaining(['check-watch', 'check-watch-days']));
  });

  it('runs whatever changed, at every stage', () => {
    const step = verify.steps.find((s) => s.name === 'browser-checks');
    expect(step).toMatchObject({ run: 'npm run browser-checks', browser: true, when: 'always' });
    expect(step?.paths).toBeUndefined();
  });
});
