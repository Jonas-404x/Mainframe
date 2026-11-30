import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanPoints, HISTORY_KEEP_MS, loadHistory } from '../src/minecraft/history.ts';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-hist-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const T = 1_800_000_000_000;
const p = (at: number, players: number | null = 1) => ({ at, players, tps: 20, memMb: 2048 });

describe('Minecraft-Verlauf', () => {
  it('merkt sich Punkte, schreibt sie und liest sie nach einem Neustart wieder', async () => {
    const h = await loadHistory(dir, T);
    h.add(p(T - 120_000));
    h.add(p(T - 60_000, 3));
    await h.flush();
    const again = await loadHistory(dir, T);
    expect(again.since(T - 90_000)).toEqual([p(T - 60_000, 3)]);
    expect(again.since(0)).toHaveLength(2);
  });
  it('vergisst alles, was älter als 24 Stunden ist', async () => {
    const h = await loadHistory(dir, T);
    h.add(p(T - HISTORY_KEEP_MS - 1));
    h.add(p(T));
    expect(h.since(0)).toEqual([p(T)]);
  });
  it('setzt bei einer Pause genau eine Lücke', async () => {
    const h = await loadHistory(dir, T);
    h.gap(T - 1);
    h.add(p(T));
    h.gap(T + 1);
    h.gap(T + 2);
    expect(h.since(0).map((x) => x.players)).toEqual([1, null]);
  });
  it('wirft kaputte und unsinnige Werte raus', () => {
    expect(cleanPoints('x', T)).toEqual([]);
    expect(cleanPoints([{ at: T, players: -1, tps: 'a', memMb: 5 }, { at: 'x' }, { at: T + 3600_000 }], T)).toEqual([{ at: T, players: null, tps: null, memMb: 5 }]);
  });
  it('übersteht eine kaputte Datei', async () => {
    fs.writeFileSync(path.join(dir, 'mainframe-history.json'), '{kaputt');
    expect((await loadHistory(dir, T)).since(0)).toEqual([]);
  });
});
