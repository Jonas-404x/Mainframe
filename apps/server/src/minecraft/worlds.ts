import fs from 'node:fs/promises';
import path from 'node:path';
import { dirSize } from '../apps/usage.ts';
import { assertRealDir } from './files.ts';

export interface WorldEntry {
  name: string;
  size: number;
}

/** Ordnernamen, die zu einer Welt gehören (Oberwelt, Nether, End). */
export function worldDirs(level: string): string[] {
  return [level, `${level}_nether`, `${level}_the_end`];
}

const OLD = /-alt-\d{4}-\d{2}-\d{2}-\d{4}(-\d+)?$/;

/** Aktuelle Welt und beiseitegelegte alte Welten (nur Oberwelt-Ordner, Größe inkl. Nether/End). */
export async function listWorlds(dataDir: string, level: string): Promise<{ current: WorldEntry | null; old: WorldEntry[] }> {
  const entries = await fs.readdir(dataDir, { withFileTypes: true }).catch(() => []);
  const names = new Set(entries.filter((e) => e.isDirectory()).map((e) => e.name));
  const size = async (base: string) => {
    let total = 0;
    for (const d of worldDirs(base)) if (names.has(d)) total += await dirSize(path.join(dataDir, d));
    return total;
  };
  const current = names.has(level) ? { name: level, size: await size(level) } : null;
  const old: WorldEntry[] = [];
  for (const n of [...names].sort().reverse()) {
    if (OLD.test(n)) old.push({ name: n, size: await size(n) });
  }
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
  let base = `${level}-alt-${stamp(now)}`;
  for (let i = 2; (await Promise.all(worldDirs(base).map((d) => exists(path.join(dataDir, d))))).some(Boolean); i++) {
    base = `${level}-alt-${stamp(now)}-${i}`;
  }
  for (const d of present) {
    await fs.rename(path.join(dataDir, d), path.join(dataDir, base + d.slice(level.length)));
  }
  return base;
}
