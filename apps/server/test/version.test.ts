import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mainframeVersion } from '../src/system/info.ts';

describe('mainframeVersion', () => {
  it('liest die Version von Mainframe (nicht 0.0.0)', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    expect(mainframeVersion()).toBe(pkg.version);
    expect(mainframeVersion()).not.toBe('0.0.0');
  });
});
