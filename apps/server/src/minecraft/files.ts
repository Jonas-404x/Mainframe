import { randomUUID } from 'node:crypto';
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
