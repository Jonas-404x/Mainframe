/**
 * Welt-Backups als .zip auf der USB-Festplatte. Das Format ist dasselbe wie beim Welt-Upload:
 * ein Ordner mit level.dat oben. So lässt sich ein Backup unter Windows öffnen und über den
 * geprüften Entpacker wiederherstellen.
 *
 * Löschen ist eng begrenzt: nur echte Dateien direkt im Backup-Ordner, deren Name genau dem
 * Muster entspricht, das Mainframe selbst vergibt. Nie rekursiv, nie Ordner, nie Links.
 */
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import yazl from 'yazl';
import type { MinecraftBackup } from '@mainframe/shared';
import { MainframeError } from '../errors.ts';

export const BACKUP_FILE = /^([A-Za-z0-9_-]{1,100})_(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})_(manuell|auto)\.zip$/;
const MAX_FILES = 200_000;

export interface BackupPlace {
  /** Ordner für die Backups, z. B. /mnt/hdd/Mainframe/Minecraft-Backups. */
  dir: string;
  /** Einhängepunkt der Festplatte. Ist er nicht eingehängt, wird nichts geschrieben. */
  mount: string;
  isMounted: (mount: string) => Promise<boolean>;
}

const two = (n: number) => String(n).padStart(2, '0');

/** Dateiname ohne Doppelpunkte (NTFS), in Ortszeit. */
/** Weltname, wie er im Dateinamen steht. */
export const backupSlug = (world: string) => world.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 100) || 'welt';

export function backupName(world: string, kind: MinecraftBackup['kind'], at = new Date()): string {
  const slug = backupSlug(world);
  const d = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  const t = `${two(at.getHours())}-${two(at.getMinutes())}-${two(at.getSeconds())}`;
  return `${slug}_${d}_${t}_${kind}.zip`;
}

export function parseBackupName(name: string): { world: string; at: Date; kind: MinecraftBackup['kind'] } | null {
  const m = BACKUP_FILE.exec(name);
  if (!m) return null;
  const [, world, y, mo, d, h, mi, s, kind] = m;
  const at = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  return Number.isNaN(at.getTime()) ? null : { world: world!, at, kind: kind as MinecraftBackup['kind'] };
}

const diskMissing = () => new MainframeError('disk_missing', 'Die Festplatte ist gerade nicht eingebunden. Backups gehen erst wieder, wenn sie da ist.', 409);

/** Prüft die Platte und legt den Ordner an. Liefert den echten Pfad. */
export async function backupDir(place: BackupPlace, create: boolean): Promise<string | null> {
  if (!(await place.isMounted(place.mount))) throw diskMissing();
  if (create) await fs.mkdir(place.dir, { recursive: true });
  const st = await fs.lstat(place.dir).catch(() => null);
  if (!st) return null;
  if (!st.isDirectory()) throw new MainframeError('unsafe_path', 'Der Backup-Ordner ist kein normaler Ordner.', 409);
  // Liegt der Ordner wirklich auf der Platte (kein Link irgendwo dazwischen)?
  const [real, mount] = await Promise.all([fs.realpath(place.dir), fs.realpath(place.mount)]);
  if (!real.startsWith(mount + path.sep)) throw new MainframeError('unsafe_path', 'Der Backup-Ordner liegt nicht auf der Festplatte.', 409);
  return real;
}

export async function listBackups(dir: string): Promise<MinecraftBackup[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const out: MinecraftBackup[] = [];
  for (const e of entries) {
    if (!e.isFile()) continue;
    const info = parseBackupName(e.name);
    if (!info) continue;
    const st = await fs.lstat(path.join(dir, e.name)).catch(() => null);
    if (!st?.isFile()) continue;
    out.push({ name: e.name, world: info.world, kind: info.kind, at: info.at.toISOString(), bytes: st.size });
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/** Eine Datei löschen, aber nur ein echtes Backup von Mainframe. */
export async function removeBackup(dir: string, name: string): Promise<void> {
  if (!BACKUP_FILE.test(name) || path.basename(name) !== name) throw new MainframeError('invalid_input', 'Das ist kein Backup von Mainframe.', 400);
  const file = path.join(dir, name);
  const st = await fs.lstat(file).catch(() => null);
  if (!st) throw new MainframeError('not_found', 'Dieses Backup gibt es nicht.', 404);
  if (!st.isFile()) throw new MainframeError('unsafe_path', 'Das ist keine normale Datei.', 409);
  await fs.unlink(file);
}

/** Alte automatische Backups über `keep` hinaus löschen. Manuelle bleiben immer. */
export async function rotateBackups(dir: string, keep: number): Promise<string[]> {
  const auto = (await listBackups(dir)).filter((b) => b.kind === 'auto');
  const gone: string[] = [];
  for (const b of auto.slice(Math.max(1, keep))) {
    await removeBackup(dir, b.name).then(() => gone.push(b.name), () => {});
  }
  return gone;
}

interface Entry { real: string; zipPath: string; size: number; mtime: Date }

/** Alle normalen Dateien der Ordner, ohne Links und ohne session.lock. */
export async function collectFiles(base: string, folders: string[]): Promise<{ files: Entry[]; dirs: string[]; bytes: number }> {
  const files: Entry[] = [];
  const dirs: string[] = [];
  let bytes = 0;
  const walk = async (rel: string): Promise<void> => {
    const abs = path.join(base, rel);
    const st = await fs.lstat(abs);
    if (!st.isDirectory()) return;
    dirs.push(`${rel.split(path.sep).join('/')}/`);
    for (const e of await fs.readdir(abs, { withFileTypes: true })) {
      const childRel = path.join(rel, e.name);
      if (e.isDirectory()) await walk(childRel);
      else if (e.isFile() && e.name !== 'session.lock') {
        const s = await fs.lstat(path.join(base, childRel));
        if (!s.isFile()) continue;
        if (files.length >= MAX_FILES) throw new MainframeError('too_large', 'Die Welt hat zu viele Dateien für ein Backup.', 413);
        files.push({ real: path.join(base, childRel), zipPath: childRel.split(path.sep).join('/'), size: s.size, mtime: s.mtime });
        bytes += s.size;
      }
    }
  };
  for (const f of folders) await walk(f);
  return { files, dirs, bytes };
}

/** Schreibt erst nach name.partial und benennt erst um, wenn alles fertig ist. */
export async function writeBackupZip(base: string, folders: string[], dir: string, name: string): Promise<number> {
  const { files, dirs } = await collectFiles(base, folders);
  const target = path.join(dir, name);
  const partial = `${target}.partial`;
  const zip = new yazl.ZipFile();
  for (const d of dirs) zip.addEmptyDirectory(d);
  for (const f of files) {
    // Regionsdateien sind schon komprimiert: nur ablegen spart viel Rechenzeit.
    zip.addFile(f.real, f.zipPath, { mtime: f.mtime, compressionLevel: /\.(mca|mcc)$/.test(f.real) ? 0 : 4 });
  }
  zip.end();
  try {
    await pipeline(zip.outputStream, createWriteStream(partial, { flags: 'wx' }));
    await fs.rename(partial, target);
  } catch (err) {
    await fs.unlink(partial).catch(() => {});
    throw err;
  }
  return (await fs.stat(target)).size;
}

/** Ordner zur Welt: Fabric hält Nether und Ende in world/dimensions, Paper in world_nether/world_the_end. */
export async function worldFolders(base: string, level: string): Promise<string[]> {
  const out: string[] = [];
  for (const name of [level, `${level}_nether`, `${level}_the_end`]) {
    const st = await fs.lstat(path.join(base, name)).catch(() => null);
    if (st?.isDirectory()) out.push(name);
  }
  return out;
}
