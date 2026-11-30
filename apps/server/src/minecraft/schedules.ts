/**
 * Zeitpläne für Backup und Neustart. Gespeichert neben dem Datenordner. Die Uhrzeit gilt in der
 * Zeitzone des Servers (Europe/Berlin). Ein Job ist fällig, wenn die Uhrzeit heute schon vorbei ist,
 * er heute noch nicht lief und die Uhrzeit nicht länger als das Zeitfenster her ist. So läuft er nach
 * einem Neustart von Mainframe weder doppelt noch Stunden zu spät.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { MinecraftSchedules } from '@mainframe/shared';
import { MainframeError } from '../errors.ts';

const FILE = 'mainframe-schedules.json';
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Wie lange nach der Uhrzeit ein Job noch nachgeholt wird. */
export const WINDOW_MIN = { backup: 120, restart: 10 } as const;

export const DEFAULT_SCHEDULES: MinecraftSchedules = {
  backup: { enabled: false, time: '04:00', keep: 7 },
  // Neustart nie von selbst: Jonas schaltet ihn ein.
  restart: { enabled: false, time: '05:00' },
};

export interface ScheduleState extends MinecraftSchedules {
  lastRun: { backup?: string; restart?: string };
}

const two = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

export function isDue(now: Date, time: string, lastRun: string | undefined, windowMin: number): boolean {
  const m = TIME.exec(time);
  if (!m) return false;
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Number(m[1]), Number(m[2]));
  const late = now.getTime() - at.getTime();
  return late >= 0 && late <= windowMin * 60_000 && lastRun !== dayKey(now);
}

/**
 * Wann der Job das nächste Mal dran ist. Heute, solange die Uhrzeit noch kommt oder er im
 * Zeitfenster noch nachgeholt wird, sonst morgen.
 */
export function nextRun(now: Date, time: string, lastRun: string | undefined, windowMin: number): Date | null {
  const m = TIME.exec(time);
  if (!m) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Number(m[1]), Number(m[2]));
  const ranToday = lastRun === dayKey(now);
  // Überfällig, aber noch im Zeitfenster: läuft gleich, also nicht in der Vergangenheit anzeigen.
  if (!ranToday && now.getTime() - today.getTime() <= windowMin * 60_000) return today < now ? now : today;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, Number(m[1]), Number(m[2]));
}

export async function readSchedules(appDir: string): Promise<ScheduleState> {
  const raw = await fs.readFile(path.join(appDir, FILE), 'utf8').catch(() => null);
  const base: ScheduleState = { ...structuredClone(DEFAULT_SCHEDULES), lastRun: {} };
  if (!raw) return base;
  try {
    const d = JSON.parse(raw) as Partial<ScheduleState>;
    const b = d.backup;
    const r = d.restart;
    return {
      backup: {
        enabled: b?.enabled === true,
        time: typeof b?.time === 'string' && TIME.test(b.time) ? b.time : base.backup.time,
        keep: Number.isInteger(b?.keep) && b!.keep >= 1 && b!.keep <= 100 ? b!.keep : base.backup.keep,
      },
      restart: {
        enabled: r?.enabled === true,
        time: typeof r?.time === 'string' && TIME.test(r.time) ? r.time : base.restart.time,
      },
      lastRun: {
        ...(typeof d.lastRun?.backup === 'string' ? { backup: d.lastRun.backup } : {}),
        ...(typeof d.lastRun?.restart === 'string' ? { restart: d.lastRun.restart } : {}),
      },
    };
  } catch {
    return base;
  }
}

async function write(appDir: string, s: ScheduleState): Promise<void> {
  const file = path.join(appDir, FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(s, null, 2), { mode: 0o600 });
  await fs.rename(tmp, file);
}

export function validateSchedules(input: unknown): MinecraftSchedules {
  const i = input as Partial<MinecraftSchedules> | null;
  const b = i?.backup;
  const r = i?.restart;
  const bad = (m: string) => new MainframeError('invalid_input', m, 400);
  if (!b || typeof b.enabled !== 'boolean' || typeof b.time !== 'string' || !TIME.test(b.time)) throw bad('Backup: Uhrzeit wie 04:00.');
  if (!Number.isInteger(b.keep) || b.keep < 1 || b.keep > 100) throw bad('Backup: zwischen 1 und 100 aufheben.');
  if (!r || typeof r.enabled !== 'boolean' || typeof r.time !== 'string' || !TIME.test(r.time)) throw bad('Neustart: Uhrzeit wie 05:00.');
  return { backup: { enabled: b.enabled, time: b.time, keep: b.keep }, restart: { enabled: r.enabled, time: r.time } };
}

export async function saveSchedules(appDir: string, input: unknown): Promise<ScheduleState> {
  const next = validateSchedules(input);
  const cur = await readSchedules(appDir);
  const s = { ...next, lastRun: cur.lastRun };
  await write(appDir, s);
  return s;
}

export async function markRun(appDir: string, job: 'backup' | 'restart', now: Date): Promise<void> {
  const cur = await readSchedules(appDir);
  await write(appDir, { ...cur, lastRun: { ...cur.lastRun, [job]: dayKey(now) } });
}
