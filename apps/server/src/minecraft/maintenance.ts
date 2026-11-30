/**
 * Wartungsmodus: nur Admins (OPs) und Leute auf der Whitelist kommen rein, die Serverliste
 * zeigt „Wartung“. Was vorher in server.properties stand, merkt sich Mainframe und stellt es
 * beim Beenden wieder her.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { MinecraftPlayer } from '@mainframe/shared';
import { MainframeError } from '../errors.ts';

const FILE = 'mainframe-maintenance.json';
export const MAX_MAINTENANCE_TEXT = 60;
export const DEFAULT_MAINTENANCE_TEXT = 'Wir bauen gerade um. Gleich wieder da!';
/** Diese Zeilen in server.properties ändert der Wartungsmodus. */
export const MAINTENANCE_KEYS = ['motd', 'white-list', 'enforce-whitelist'] as const;

export interface MaintenanceState {
  since: number;
  message: string;
  /** Alte Werte; null, wenn die Zeile vorher fehlte. */
  saved: Record<(typeof MAINTENANCE_KEYS)[number], string | null>;
}

export function validateMaintenanceText(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_MAINTENANCE_TEXT;
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text || /[\r\n§]/.test(text) || [...text].length > MAX_MAINTENANCE_TEXT) {
    throw new MainframeError('invalid_input', `Der Hinweis darf eine Zeile mit höchstens ${MAX_MAINTENANCE_TEXT} Zeichen haben, ohne §.`);
  }
  return text;
}

/** Zwei Zeilen für die Serverliste: oben „⚒ Wartung“ in Gold, unten der Hinweis. */
export function maintenanceMotd(message: string): string {
  return `§6§l⚒ Wartung§r §7· nur für Admins\n§f${message}`;
}

/** Wer jetzt rausfliegt: online, aber weder Admin noch auf der Whitelist. */
export function kickTargets(players: MinecraftPlayer[]): string[] {
  return players.filter((p) => p.online && !p.op && !p.whitelisted).map((p) => p.name);
}

export function kickCommand(name: string, message: string): string {
  return `kick ${name} Wartung: ${message}`;
}

export async function readMaintenance(dir: string): Promise<MaintenanceState | null> {
  const raw = await fs.readFile(path.join(dir, FILE), 'utf8').catch(() => null);
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Partial<MaintenanceState>;
    if (typeof d.since !== 'number' || typeof d.message !== 'string' || !d.saved || typeof d.saved !== 'object') return null;
    const saved = {} as MaintenanceState['saved'];
    for (const k of MAINTENANCE_KEYS) {
      const v = (d.saved as Record<string, unknown>)[k];
      saved[k] = typeof v === 'string' ? v : null;
    }
    return { since: d.since, message: d.message, saved };
  } catch {
    return null;
  }
}

export async function saveMaintenance(dir: string, state: MaintenanceState | null): Promise<void> {
  const file = path.join(dir, FILE);
  if (!state) {
    await fs.rm(file, { force: true });
    return;
  }
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(state), { mode: 0o600 });
  await fs.rename(tmp, file);
}
