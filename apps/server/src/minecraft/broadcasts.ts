/**
 * Geplante Chat-Nachrichten: kurze Texte, die der Server alle paar Minuten in den Chat schreibt,
 * zum Beispiel „Discord: …“. Gespeichert neben dem Datenordner. Gesendet wird nur, wenn jemand
 * spielt, und nie mehrere Nachrichten im selben Takt, damit der Chat nicht zugemüllt wird.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { broadcastParts, type MinecraftBroadcast } from '@mainframe/shared';
import { MainframeError } from '../errors.ts';

const FILE = 'mainframe-broadcasts.json';
export const BROADCAST_INTERVALS = [15, 30, 60, 120, 240] as const;
export const MAX_BROADCASTS = 10;
export const MAX_BROADCAST_TEXT = 200;
/** Mindestabstand zwischen zwei Nachrichten, egal welche. */
export const BROADCAST_GAP_MS = 2 * 60_000;

const ID = /^[a-z0-9-]{1,40}$/;

function clean(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  // Eine Zeile, keine Steuerzeichen: der Text landet als JSON in tellraw, nie als Befehl.
  const t = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length >= 1 && t.length <= MAX_BROADCAST_TEXT ? t : null;
}

export function validateBroadcasts(input: unknown): MinecraftBroadcast[] {
  const bad = (m: string) => new MainframeError('invalid_input', m, 400);
  if (!Array.isArray(input)) throw bad('Erwartet wird eine Liste von Nachrichten.');
  if (input.length > MAX_BROADCASTS) throw bad(`Höchstens ${MAX_BROADCASTS} Nachrichten.`);
  const seen = new Set<string>();
  return input.map((raw: unknown) => {
    const b = raw as Partial<MinecraftBroadcast> | null;
    const text = clean(b?.text);
    if (!text) throw bad(`Jede Nachricht braucht Text, höchstens ${MAX_BROADCAST_TEXT} Zeichen.`);
    if (!BROADCAST_INTERVALS.includes(b?.everyMin as (typeof BROADCAST_INTERVALS)[number])) throw bad('Diesen Abstand gibt es nicht.');
    if (typeof b?.enabled !== 'boolean') throw bad('An oder aus fehlt.');
    let id = typeof b.id === 'string' && ID.test(b.id) ? b.id : randomUUID();
    if (seen.has(id)) id = randomUUID();
    seen.add(id);
    return { id, text, everyMin: b.everyMin!, enabled: b.enabled };
  });
}

export async function readBroadcasts(appDir: string): Promise<MinecraftBroadcast[]> {
  const raw = await fs.readFile(path.join(appDir, FILE), 'utf8').catch(() => null);
  if (!raw) return [];
  try {
    return validateBroadcasts(JSON.parse(raw));
  } catch {
    return [];
  }
}

export async function saveBroadcasts(appDir: string, input: unknown): Promise<MinecraftBroadcast[]> {
  const list = validateBroadcasts(input);
  const file = path.join(appDir, FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(list, null, 2), { mode: 0o600 });
  await fs.rename(tmp, file);
  return list;
}

/**
 * Welche Nachricht jetzt dran ist (höchstens eine). last: wann jede zuletzt kam; eine neue Nachricht
 * gilt als „gerade gesendet“, damit sie nicht sofort nach dem Speichern kommt. lastAny: letzte überhaupt.
 */
export function nextBroadcast(list: MinecraftBroadcast[], last: Map<string, number>, lastAny: number, now: number): MinecraftBroadcast | null {
  for (const b of list) if (!last.has(b.id)) last.set(b.id, now);
  for (const id of [...last.keys()]) if (!list.some((b) => b.id === id)) last.delete(id);
  if (now - lastAny < BROADCAST_GAP_MS) return null;
  let best: MinecraftBroadcast | null = null;
  let bestLate = -1;
  for (const b of list) {
    if (!b.enabled) continue;
    const late = now - last.get(b.id)! - b.everyMin * 60_000;
    if (late >= 0 && late > bestLate) { best = b; bestLate = late; }
  }
  return best;
}

/**
 * tellraw-Inhalt im Aussehen von broadcastParts. JSON.stringify macht aus jedem Zeichen sicheren Text.
 * Klicks stehen doppelt drin: click_event (ab 1.21.5) und clickEvent (ältere Versionen); das jeweils
 * andere übergeht der Server.
 */
export function broadcastCommand(text: string): string {
  const parts = broadcastParts(text).map((p) => ({
    text: p.text,
    color: p.color,
    ...(p.bold ? { bold: true } : {}),
    ...(p.url
      ? {
          underlined: true,
          click_event: { action: 'open_url', url: p.url },
          clickEvent: { action: 'open_url', value: p.url },
          hover_event: { action: 'show_text', value: 'Klicken zum Öffnen' },
          hoverEvent: { action: 'show_text', contents: 'Klicken zum Öffnen' },
        }
      : {}),
  }));
  // Leeres Element vorne: sonst erben alle Teile Farbe und Fettdruck des ersten.
  return `tellraw @a ${JSON.stringify(['', ...parts])}`;
}
