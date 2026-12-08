import { describe, it, expect } from 'vitest';
// @ts-expect-error plain .mjs script without type declarations
import { chromiumArgs, parseArgs } from '../scripts/screenshot.mjs';

const UNCAP = ['--disable-gpu-vsync', '--disable-frame-rate-limit'];

describe('screenshot chromium flags', () => {
  it('software GL screenshots keep vsync (deterministic captures)', () => {
    const args: string[] = chromiumArgs({ gpu: 'software' });
    expect(args).toContain('--use-angle=swiftshader');
    for (const f of UNCAP) expect(args).not.toContain(f);
  });

  it('a software GL fps run is uncapped, so it can report more than 60 fps', () => {
    const args: string[] = chromiumArgs({ gpu: 'software', uncapped: true });
    expect(args).toContain('--use-angle=swiftshader');
    for (const f of UNCAP) expect(args).toContain(f);
  });

  it('hardware GL is always uncapped', () => {
    const args: string[] = chromiumArgs({ gpu: 'hardware' });
    expect(args).not.toContain('--use-angle=swiftshader');
    for (const f of UNCAP) expect(args).toContain(f);
  });

  it('--fps still needs --bench', () => {
    expect(() => parseArgs(['--fps', '30', '--out', 'x.png'])).toThrow(/--bench/);
  });
});
