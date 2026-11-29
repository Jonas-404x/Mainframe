import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { MainframeError } from '../errors.ts';

/**
 * Der Datenordner gehört dem Minecraft-Container: ein dort angelegter Symlink darf Mainframe (root)
 * nicht woandershin schreiben lassen.
 */
export async function assertRealDir(dir: string): Promise<void> {
  const st = await fs.lstat(dir).catch(() => null);
  if (st?.isSymbolicLink()) throw new MainframeError('invalid_dir', 'Der Ordner ist kein normaler Ordner.', 400);
}

/**
 * Prüft jeden Zwischenordner zwischen base und base/parts…/Datei: ein verlinkter Ordner (logs,
 * Welt, playerdata) darf das Lesen nicht aus dem Datenordner herausführen. Fehlt einer, ist das ok.
 */
export async function assertRealParents(base: string, parts: string[]): Promise<void> {
  let dir = base;
  for (const part of parts.slice(0, -1)) {
    if (!part || part === '.' || part === '..' || part.includes('/') || part.includes('\\')) {
      throw new MainframeError('invalid_dir', 'Der Ordner ist kein normaler Ordner.', 400);
    }
    dir = path.join(dir, part);
    await assertRealDir(dir);
  }
}

/** readRegular für base/parts…, ohne Symlinks auf dem Weg dorthin. */
export async function readInside(base: string, parts: string[], maxBytes: number): Promise<Buffer | null> {
  await assertRealParents(base, parts);
  return readRegular(path.join(base, ...parts), maxBytes);
}

/**
 * Liest eine normale Datei, ohne einem Symlink zu folgen (sonst könnte der Container über einen Link
 * Dateien des Rechners lesbar machen). null, wenn es sie nicht gibt; Fehler bei allem anderen.
 */
export async function readRegular(file: string, maxBytes: number): Promise<Buffer | null> {
  let handle: fs.FileHandle;
  try {
    // O_NOFOLLOW gibt es unter Windows nicht (0): dort prüft lstat vorher.
    if (!fsConstants.O_NOFOLLOW) {
      const st = await fs.lstat(file);
      if (!st.isFile()) throw new MainframeError('invalid_file', 'Das ist keine normale Datei.', 400);
    }
    handle = await fs.open(file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    if ((err as NodeJS.ErrnoException).code === 'ELOOP') throw new MainframeError('invalid_file', 'Das ist keine normale Datei.', 400);
    throw err;
  }
  try {
    const st = await handle.stat();
    if (!st.isFile()) throw new MainframeError('invalid_file', 'Das ist keine normale Datei.', 400);
    if (st.size > maxBytes) throw new MainframeError('too_large', 'Die Datei ist zu groß.', 400);
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

/**
 * Schreibt erst in eine frische Hilfsdatei mit Zufallsnamen ("wx" folgt keinem vorhandenen Eintrag)
 * und benennt dann um: der Server sieht nie eine halbe Datei. Unter Linux bekommt die Datei den
 * Besitzer von ownerOf (Minecraft läuft als UID 1000, Mainframe als root).
 */
export async function atomicWrite(dir: string, name: string, data: Buffer | string, ownerOf?: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  await assertRealDir(dir);
  const target = path.join(dir, name);
  const tmp = path.join(dir, `.mainframe-${randomUUID()}`);
  try {
    await fs.writeFile(tmp, data, { flag: 'wx' });
    await fs.rename(tmp, target);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
  if (ownerOf && process.platform === 'linux') {
    try {
      const st = await fs.stat(ownerOf);
      // lchown folgt keinem Symlink
      await fs.lchown(dir, st.uid, st.gid);
      await fs.lchown(target, st.uid, st.gid);
    } catch {
      // nur ein Versuch, das Speichern soll daran nicht scheitern
    }
  }
}
