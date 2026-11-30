/**
 * Ein Stand der Statistik pro Tag, für „Aufsteiger der Woche“. Höchstens 9 Tage, neben dem
 * Datenordner. Nur Zahlen pro Spieler-ID, nichts anderes.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { MinecraftPlayerStats } from '@mainframe/shared';

const FILE = 'mainframe-stats-days.json';
const KEEP_DAYS = 9;
const KEYS: (keyof MinecraftPlayerStats)[] = ['playTimeSeconds', 'deaths', 'mobKills', 'playerKills', 'jumps', 'distanceKm', 'blocksMined'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/;

export interface StatsDay {
  day: string;
  stats: Record<string, MinecraftPlayerStats>;
}

function cleanStats(raw: unknown): MinecraftPlayerStats | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const out = {} as MinecraftPlayerStats;
  for (const k of KEYS) {
    const v = r[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null;
    out[k] = v;
  }
  return out;
}

export async function readStatsDays(dir: string): Promise<StatsDay[]> {
  const raw = await fs.readFile(path.join(dir, FILE), 'utf8').catch(() => null);
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as unknown;
    if (!Array.isArray(data)) return [];
    const out: StatsDay[] = [];
    for (const d of data as { day?: unknown; stats?: unknown }[]) {
      if (typeof d?.day !== 'string' || !DAY.test(d.day) || !d.stats || typeof d.stats !== 'object') continue;
      const stats: Record<string, MinecraftPlayerStats> = {};
      for (const [id, s] of Object.entries(d.stats as Record<string, unknown>)) {
        const c = UUID.test(id) ? cleanStats(s) : null;
        if (c) stats[id] = c;
      }
      out.push({ day: d.day, stats });
    }
    return out.sort((a, b) => a.day.localeCompare(b.day)).slice(-KEEP_DAYS);
  } catch {
    return [];
  }
}

/** Speichert den Stand von heute, wenn es für heute noch keinen gibt. */
export async function recordStatsDay(dir: string, day: string, players: { uuid: string; stats: MinecraftPlayerStats }[]): Promise<boolean> {
  // Ohne Spieler (Server noch nie gelaufen) nichts merken, sonst fehlt später der echte Stand des Tages.
  if (!players.length) return false;
  const days = await readStatsDays(dir);
  if (days.some((d) => d.day === day)) return false;
  const stats: Record<string, MinecraftPlayerStats> = {};
  for (const p of players) stats[p.uuid] = p.stats;
  const next = [...days, { day, stats }].sort((a, b) => a.day.localeCompare(b.day)).slice(-KEEP_DAYS);
  const file = path.join(dir, FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(next), { mode: 0o600 });
  await fs.rename(tmp, file);
  return true;
}

const dayNumber = (day: string) => Math.round(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 86_400_000);

/** Vergleichsstand: der von vor 7 Tagen, sonst der älteste vor heute. null, wenn es noch keinen gibt. */
export function baselineDay(days: StatsDay[], today: string): StatsDay | null {
  const t = dayNumber(today);
  const older = days.filter((d) => dayNumber(d.day) < t);
  if (!older.length) return null;
  const week = older.filter((d) => dayNumber(d.day) <= t - 7);
  return week.length ? week[week.length - 1]! : older[0]!;
}
