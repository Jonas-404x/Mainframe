/**
 * Verlauf für die Übersicht: Spieler, TPS und RAM, einmal pro Minute, solange der Server läuft.
 * Höchstens 24 Stunden, im Speicher und alle paar Minuten in einer Datei neben dem Datenordner,
 * damit ein Neustart von Mainframe die Kurve nicht löscht.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { MinecraftHistoryPoint } from '@mainframe/shared';

const FILE = 'mainframe-history.json';
export const HISTORY_KEEP_MS = 24 * 3600_000;
const MAX_POINTS = 24 * 60 + 60;

const num = (v: unknown, max: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : null);

export function cleanPoints(raw: unknown, now: number): MinecraftHistoryPoint[] {
  if (!Array.isArray(raw)) return [];
  const out: MinecraftHistoryPoint[] = [];
  for (const r of raw as Partial<MinecraftHistoryPoint>[]) {
    const at = num(r?.at, now + 60_000);
    if (at === null || now - at > HISTORY_KEEP_MS) continue;
    out.push({ at, players: num(r.players, 10_000), tps: num(r.tps, 1000), memMb: num(r.memMb, 1_000_000) });
  }
  return out.sort((a, b) => a.at - b.at).slice(-MAX_POINTS);
}

export interface History {
  add(p: MinecraftHistoryPoint): void;
  /** Lücke in der Kurve (Server aus): ein leerer Punkt, damit die Linie dort abbricht. */
  gap(at: number): void;
  since(from: number): MinecraftHistoryPoint[];
  flush(): Promise<void>;
}

export async function loadHistory(dir: string, now = Date.now()): Promise<History> {
  const file = path.join(dir, FILE);
  const raw = await fs.readFile(file, 'utf8').catch(() => null);
  let points: MinecraftHistoryPoint[] = [];
  if (raw) {
    try { points = cleanPoints(JSON.parse(raw), now); } catch { points = []; }
  }
  let dirty = false;
  const trim = (t: number) => {
    const cut = t - HISTORY_KEEP_MS;
    let i = 0;
    while (i < points.length && points[i]!.at < cut) i++;
    if (i) points = points.slice(i);
    if (points.length > MAX_POINTS) points = points.slice(-MAX_POINTS);
  };
  return {
    add(p) {
      points.push(p);
      trim(p.at);
      dirty = true;
    },
    gap(at) {
      const last = points.at(-1);
      if (!last || (last.players === null && last.tps === null && last.memMb === null)) return;
      points.push({ at, players: null, tps: null, memMb: null });
      trim(at);
      dirty = true;
    },
    since(from) {
      return points.filter((p) => p.at >= from);
    },
    async flush() {
      if (!dirty) return;
      dirty = false;
      const tmp = `${file}.${process.pid}.tmp`;
      try {
        await fs.writeFile(tmp, JSON.stringify(points), { mode: 0o600 });
        await fs.rename(tmp, file);
      } catch {
        dirty = true;
      }
    },
  };
}
