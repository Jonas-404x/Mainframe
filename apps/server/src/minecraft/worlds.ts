import fs from 'node:fs/promises';
import path from 'node:path';
import { dirSize } from '../apps/usage.ts';
import { assertRealDir, readRegular } from './files.ts';
import { readNbt } from './nbt.ts';

export interface WorldEntry {
  name: string;
  size: number;
  /** Name aus level.dat (so heißt die Welt im Spiel), falls lesbar. */
  label?: string | null;
}

/** Ordnernamen, die Mainframe als Welt setzt (wie level-name in server.properties). */
export const WORLD_NAME = /^[A-Za-z0-9_-]{1,100}$/;

/** Name der Welt aus level.dat (Data.LevelName), sonst null. */
export async function worldLabel(dir: string): Promise<string | null> {
  const buf = await readRegular(path.join(dir, 'level.dat'), 8 * 1024 * 1024).catch(() => null);
  if (!buf) return null;
  try {
    const data = readNbt(buf).Data as Record<string, unknown> | undefined;
    const name = data?.LevelName;
    return typeof name === 'string' && name.trim() ? name.trim().slice(0, 64) : null;
  } catch {
    return null;
  }
}

/** Aus einem Namen („Meine Welt!“) einen Ordnernamen machen („Meine-Welt“). */
export function worldSlug(raw: string): string {
  const t = raw
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
    // _nether und _the_end gehören zur Welt davor, also nie als eigener Name.
    .replace(/_(nether|the_end)$/, '-$1');
  return t || 'welt';
}

/** Freier Ordnername im Datenordner (auch _nether und _the_end dürfen nicht belegt sein). */
export async function freeWorldName(dataDir: string, wanted: string): Promise<string> {
  const exists = async (n: string) => (await Promise.all(worldDirs(n).map((d) => fs.lstat(path.join(dataDir, d)).then(() => true, () => false)))).some(Boolean);
  const base = worldSlug(wanted);
  if (!(await exists(base))) return base;
  for (let i = 2; i < 1000; i++) if (!(await exists(`${base}-${i}`))) return `${base}-${i}`;
  throw new Error('no free world name');
}

/** Gibt einem frisch entpackten Ordner den Besitzer des Datenordners (Minecraft läuft als UID 1000). */
export async function chownTree(dir: string, uid: number, gid: number): Promise<void> {
  if (process.platform !== 'linux') return;
  await fs.lchown(dir, uid, gid);
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await chownTree(p, uid, gid);
    else await fs.lchown(p, uid, gid);
  }
}

/** Ordnernamen, die zu einer Welt gehören (Oberwelt, Nether, End). */
export function worldDirs(level: string): string[] {
  return [level, `${level}_nether`, `${level}_the_end`];
}

const OLD = /-alt-\d{4}-\d{2}-\d{2}-\d{4}(-\d+)?$/;

/**
 * Aktuelle Welt und alle anderen Welten im Datenordner: beiseitegelegte und hochgeladene.
 * Eine Welt ist ein Ordner mit level.dat; X_nether und X_the_end gehören zu X (Paper).
 */
export async function listWorlds(dataDir: string, level: string): Promise<{ current: WorldEntry | null; old: WorldEntry[] }> {
  const entries = await fs.readdir(dataDir, { withFileTypes: true }).catch(() => []);
  const names = new Set(entries.filter((e) => e.isDirectory()).map((e) => e.name));
  const size = async (base: string) => {
    let total = 0;
    for (const d of worldDirs(base)) if (names.has(d)) total += await dirSize(path.join(dataDir, d));
    return total;
  };
  const isPart = (n: string) => /_(nether|the_end)$/.test(n) && names.has(n.replace(/_(nether|the_end)$/, ''));
  const hasLevel = async (n: string) => (await fs.lstat(path.join(dataDir, n, 'level.dat')).catch(() => null))?.isFile() ?? false;
  const entry = async (n: string): Promise<WorldEntry> => ({ name: n, size: await size(n), label: await worldLabel(path.join(dataDir, n)) });
  const current = names.has(level) ? await entry(level) : null;
  const others: string[] = [];
  for (const n of names) {
    if (n === level || n.startsWith('.') || isPart(n) || !WORLD_NAME.test(n)) continue;
    if (OLD.test(n) || (await hasLevel(n))) others.push(n);
  }
  // Beiseitegelegte (mit Zeitstempel) neueste zuerst, die übrigen nach Name.
  others.sort((a, b) => Number(OLD.test(a)) - Number(OLD.test(b)) || (OLD.test(a) ? b.localeCompare(a) : a.localeCompare(b)));
  const old: WorldEntry[] = [];
  for (const n of others) old.push(await entry(n));
  return { current, old };
}

function stamp(now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}`;
}

/**
 * Legt die aktuelle Welt beiseite (umbenennen, nie löschen). Gibt den neuen Namen zurück
 * oder null, wenn es noch keine Welt gab.
 */
export async function archiveWorld(dataDir: string, level: string, now = new Date()): Promise<string | null> {
  await assertRealDir(dataDir);
  const exists = async (p: string) => (await fs.lstat(p).catch(() => null)) !== null;
  const present = [];
  for (const d of worldDirs(level)) if (await exists(path.join(dataDir, d))) present.push(d);
  if (present.length === 0) return null;
  // Eine schon beiseitegelegte Welt bekommt nur einen neuen Zeitstempel, die Namen wachsen nicht immer weiter.
  const stem = level.replace(OLD, '').slice(0, 60) || 'world';
  let base = `${stem}-alt-${stamp(now)}`;
  for (let i = 2; (await Promise.all(worldDirs(base).map((d) => exists(path.join(dataDir, d))))).some(Boolean); i++) {
    base = `${stem}-alt-${stamp(now)}-${i}`;
  }
  for (const d of present) {
    await fs.rename(path.join(dataDir, d), path.join(dataDir, base + d.slice(level.length)));
  }
  return base;
}
