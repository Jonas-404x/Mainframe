import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { baselineDay, readStatsDays, recordStatsDay, type StatsDay } from '../src/minecraft/stats-days.ts';

const UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
const s = (playTimeSeconds: number) => ({ playTimeSeconds, blocksMined: 0, mobKills: 0, deaths: 0, playerKills: 0, jumps: 0, distanceKm: 0 });
let dir = '';
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mf-days-')); });
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

describe('Tagesstände der Statistik', () => {
  it('merkt sich nur den ersten Stand pro Tag', async () => {
    expect(await recordStatsDay(dir, '2026-11-01', [{ uuid: UUID, stats: s(10) }])).toBe(true);
    expect(await recordStatsDay(dir, '2026-11-01', [{ uuid: UUID, stats: s(99) }])).toBe(false);
    expect(await readStatsDays(dir)).toEqual([{ day: '2026-11-01', stats: { [UUID]: s(10) } }]);
  });

  it('merkt sich ohne Spieler nichts', async () => {
    expect(await recordStatsDay(dir, '2026-11-01', [])).toBe(false);
    expect(await readStatsDays(dir)).toEqual([]);
  });

  it('behält höchstens 9 Tage', async () => {
    for (let d = 1; d <= 12; d++) await recordStatsDay(dir, `2026-11-${String(d).padStart(2, '0')}`, [{ uuid: UUID, stats: s(d) }]);
    const days = await readStatsDays(dir);
    expect(days).toHaveLength(9);
    expect(days[0]!.day).toBe('2026-11-04');
  });

  it('wirft kaputte Einträge weg', async () => {
    await fs.writeFile(path.join(dir, 'mainframe-stats-days.json'), JSON.stringify([
      { day: 'gestern', stats: {} },
      { day: '2026-11-02', stats: { [UUID]: s(5), '../x': s(1), [UUID.replace('0', '1')]: { playTimeSeconds: -1 } } },
    ]));
    expect(await readStatsDays(dir)).toEqual([{ day: '2026-11-02', stats: { [UUID]: s(5) } }]);
  });

  it('nimmt den Stand von vor einer Woche, sonst den ältesten', () => {
    const d = (day: string): StatsDay => ({ day, stats: {} });
    expect(baselineDay([], '2026-11-30')).toBeNull();
    expect(baselineDay([d('2026-11-30')], '2026-11-30')).toBeNull();
    expect(baselineDay([d('2026-11-27'), d('2026-11-29'), d('2026-11-30')], '2026-11-30')?.day).toBe('2026-11-27');
    expect(baselineDay([d('2026-11-20'), d('2026-11-23'), d('2026-11-24'), d('2026-11-30')], '2026-11-30')?.day).toBe('2026-11-23');
  });
});
