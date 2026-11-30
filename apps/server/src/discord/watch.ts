/**
 * „Bescheid sagen“: Discord-Nutzer merken sich Minecraft-Spieler. Kommt einer davon online,
 * schreibt der Bot ihnen eine Direktnachricht. Gespeichert neben dem Minecraft-Datenordner,
 * nur Discord-IDs und Spielernamen, nie Nachrichten.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const FILE = 'mainframe-discord-watch.json';
export const MAX_PER_USER = 10;
const MAX_USERS = 200;
const USER_ID = /^\d{15,22}$/;
const PLAYER = /^[A-Za-z0-9_]{1,16}$/;

/** Discord-ID → Spielernamen (wie eingegeben). */
export type Watches = Record<string, string[]>;

export async function readWatches(dir: string): Promise<Watches> {
  const raw = await fs.readFile(path.join(dir, FILE), 'utf8').catch(() => null);
  if (!raw) return {};
  try {
    const data = JSON.parse(raw) as unknown;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    const out: Watches = {};
    for (const [id, names] of Object.entries(data as Record<string, unknown>)) {
      if (!USER_ID.test(id) || !Array.isArray(names)) continue;
      const ok = names.filter((n): n is string => typeof n === 'string' && PLAYER.test(n)).slice(0, MAX_PER_USER);
      if (ok.length) out[id] = ok;
    }
    return out;
  } catch {
    return {};
  }
}

async function write(dir: string, w: Watches): Promise<void> {
  const file = path.join(dir, FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(w, null, 2), { mode: 0o600 });
  await fs.rename(tmp, file);
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export type ToggleResult = 'added' | 'removed' | 'full';

/** Schaltet einen Spieler für einen Nutzer an oder aus. */
export async function toggleWatch(dir: string, userId: string, player: string): Promise<ToggleResult> {
  if (!USER_ID.test(userId) || !PLAYER.test(player)) throw new Error('invalid');
  const w = await readWatches(dir);
  const mine = w[userId] ?? [];
  if (mine.some((n) => same(n, player))) {
    const rest = mine.filter((n) => !same(n, player));
    if (rest.length) w[userId] = rest;
    else delete w[userId];
    await write(dir, w);
    return 'removed';
  }
  if (mine.length >= MAX_PER_USER) return 'full';
  if (!w[userId] && Object.keys(w).length >= MAX_USERS) return 'full';
  w[userId] = [...mine, player];
  await write(dir, w);
  return 'added';
}

export async function watchesOf(dir: string, userId: string): Promise<string[]> {
  return (await readWatches(dir))[userId] ?? [];
}

/** Wer Bescheid will, wenn dieser Spieler online kommt. */
export async function watchersOf(dir: string, player: string): Promise<string[]> {
  const w = await readWatches(dir);
  return Object.entries(w).filter(([, names]) => names.some((n) => same(n, player))).map(([id]) => id);
}

/** Nicht öfter als alle 10 Minuten pro Nutzer und Spieler, falls jemand rein und raus springt. */
export const NOTIFY_GAP_MS = 10 * 60_000;
export function shouldNotify(last: Map<string, number>, userId: string, player: string, now: number): boolean {
  const key = `${userId}:${player.toLowerCase()}`;
  const prev = last.get(key);
  if (prev !== undefined && now - prev < NOTIFY_GAP_MS) return false;
  if (last.size > 2000) last.clear();
  last.set(key, now);
  return true;
}
