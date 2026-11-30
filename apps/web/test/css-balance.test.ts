import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = join(import.meta.dirname, '../src/styles');

describe('Stylesheets', () => {
  // Eine fehlende Klammer (z. B. nach einem Merge) schaltet alles danach still ab.
  for (const file of ['base.css', 'tokens.css', 'accents.css', 'instrument.css']) {
    it(`${file} hat zu jeder geöffneten Klammer eine schließende`, () => {
      const css = readFileSync(join(dir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/'[^']*'|"[^"]*"/g, '');
      let depth = 0;
      for (const ch of css) {
        if (ch === '{') depth++;
        if (ch === '}') depth--;
        expect(depth).toBeGreaterThanOrEqual(0);
      }
      expect(depth).toBe(0);
    });
  }
});
