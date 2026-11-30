/**
 * Kleines Tagebuch der Backups: pro Tag „ok“ oder „failed“. Die Zip-Dateien allein reichen nicht,
 * weil alte automatische Backups weggeräumt werden und Fehler keine Datei hinterlassen.
 * Liegt neben den Zeitplänen (nicht auf der USB-Festplatte), höchstens 60 Tage.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { MinecraftBackup, MinecraftBackupDay } from '@mainframe/shared';
import { dayKey } from './schedules.ts';

const FILE = 'mainframe-backup-log.json';
const KEEP_DAYS = 60;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export type BackupLog = Record<string, 'ok' | 'failed'>;

export async function readBackupLog(appDir: string): Promise<BackupLog> {
  const raw = await fs.readFile(path.join(appDir, FILE), 'utf8').catch(() => null);
  if (!raw) return {};
  try {
    const d = JSON.parse(raw) as Record<string, unknown>;
    const out: BackupLog = {};
    for (const [k, v] of Object.entries(d)) if (DAY.test(k) && (v === 'ok' || v === 'failed')) out[k] = v;
    return out;
  } catch {
    return {};
  }
}

/** Einen Lauf eintragen. Ein gelungenes Backup gewinnt gegen einen Fehler am selben Tag. */
export async function recordBackupRun(appDir: string, ok: boolean, now = new Date()): Promise<void> {
  const log = await readBackupLog(appDir);
  const day = dayKey(now);
  if (ok) log[day] = 'ok';
  else if (log[day] !== 'ok') log[day] = 'failed';
  const cutoff = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - KEEP_DAYS));
  for (const k of Object.keys(log)) if (k < cutoff) delete log[k];
  const file = path.join(appDir, FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.mkdir(appDir, { recursive: true });
  await fs.writeFile(tmp, JSON.stringify(log, null, 2), { mode: 0o600 });
  await fs.rename(tmp, file);
}

/** Die letzten `n` Tage, ältester zuerst. Vorhandene Zip-Dateien zählen auch als „ok“. */
export function backupDays(log: BackupLog, backups: MinecraftBackup[], now = new Date(), n = 14): MinecraftBackupDay[] {
  const withFile = new Set(backups.map((b) => dayKey(new Date(b.at))));
  const out: MinecraftBackupDay[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const day = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i));
    const state = withFile.has(day) || log[day] === 'ok' ? 'ok' : log[day] === 'failed' ? 'failed' : 'none';
    out.push({ day, state });
  }
  return out;
}
