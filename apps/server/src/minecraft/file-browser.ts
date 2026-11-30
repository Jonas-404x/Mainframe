/**
 * Dateibrowser für den Serverordner. Jeder Pfad ist relativ zum Datenordner und wird Stück für Stück
 * geprüft: kein „..“, keine Schrägstriche im Namen, kein Link auf dem Weg. Links werden angezeigt,
 * aber nie geöffnet. Löschen geht nur für Dateien und leere Ordner, nie für eine Welt.
 */
import { constants as fsConstants, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform, type Readable } from 'node:stream';
import type { MinecraftFileEntry } from '@mainframe/shared';
import { MainframeError } from '../errors.ts';
import { assertRealDir, assertRealParents, atomicWrite, readRegular } from './files.ts';

export const MAX_TEXT = 1024 * 1024;
export const MAX_FILE_UPLOAD = 200 * 1024 * 1024;
const NAME = /^[^/\\\0]{1,255}$/;

const bad = () => new MainframeError('invalid_path', 'Diesen Pfad gibt es so nicht.', 400);

/** "a/b/c" → ["a","b","c"]; "" → []. */
export function splitPath(rel: unknown): string[] {
  if (rel === undefined || rel === '' || rel === '/') return [];
  if (typeof rel !== 'string' || rel.length > 1024) throw bad();
  const parts = rel.replace(/^\/+|\/+$/g, '').split('/');
  for (const p of parts) if (!NAME.test(p) || p === '.' || p === '..') throw bad();
  return parts;
}

export function checkName(name: unknown): string {
  if (typeof name !== 'string') throw bad();
  const n = name.trim();
  if (!NAME.test(n) || n === '.' || n === '..' || n.startsWith('.mainframe-') || /[\r\n]/.test(n)) {
    throw new MainframeError('invalid_name', 'Dieser Name geht nicht.', 400);
  }
  return n;
}

/** Prüft alle Ordner bis einschließlich des letzten Teils (wenn es ein Ordner sein soll). */
async function realDir(base: string, parts: string[]): Promise<string> {
  await assertRealParents(base, [...parts, 'x']);
  const dir = path.join(base, ...parts);
  const st = await fs.lstat(dir).catch(() => null);
  if (!st) throw new MainframeError('not_found', 'Diesen Ordner gibt es nicht.', 404);
  if (!st.isDirectory()) throw new MainframeError('not_dir', 'Das ist kein Ordner.', 400);
  return dir;
}

export async function listDir(base: string, parts: string[]): Promise<MinecraftFileEntry[]> {
  const dir = await realDir(base, parts);
  const out: MinecraftFileEntry[] = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.mainframe-')) continue;
    const st = await fs.lstat(path.join(dir, e.name)).catch(() => null);
    if (!st) continue;
    const type = st.isSymbolicLink() ? 'link' : st.isDirectory() ? 'dir' : st.isFile() ? 'file' : null;
    if (!type) continue;
    out.push({ name: e.name, type, size: type === 'file' ? st.size : null, modified: st.mtime.toISOString() });
  }
  return out.sort((a, b) => (a.type === 'dir') === (b.type === 'dir') ? a.name.localeCompare(b.name, 'de') : a.type === 'dir' ? -1 : 1);
}

const isText = (buf: Buffer) => !buf.subarray(0, 8192).includes(0);

export async function readText(base: string, parts: string[]): Promise<{ text: string; modified: string }> {
  if (parts.length === 0) throw bad();
  await assertRealParents(base, parts);
  const file = path.join(base, ...parts);
  const buf = await readRegular(file, MAX_TEXT).catch((err: unknown) => {
    if (err instanceof MainframeError && err.code === 'too_large') throw new MainframeError('too_large', 'Die Datei ist zu groß zum Bearbeiten (über 1 MB). Lade sie herunter.', 413);
    throw err;
  });
  if (!buf) throw new MainframeError('not_found', 'Diese Datei gibt es nicht.', 404);
  if (!isText(buf)) throw new MainframeError('not_text', 'Das ist keine Textdatei. Lade sie herunter.', 415);
  const st = await fs.lstat(file);
  return { text: buf.toString('utf8'), modified: st.mtime.toISOString() };
}

/** Speichert Text. modified: Stand beim Öffnen; hat sich die Datei seitdem geändert, kommt 409. */
export async function writeText(base: string, parts: string[], text: unknown, modified: unknown): Promise<string> {
  if (parts.length === 0 || typeof text !== 'string') throw bad();
  if (Buffer.byteLength(text) > MAX_TEXT) throw new MainframeError('too_large', 'Höchstens 1 MB Text.', 413);
  const dir = await realDir(base, parts.slice(0, -1));
  const file = path.join(dir, parts.at(-1)!);
  const st = await fs.lstat(file).catch(() => null);
  if (st && !st.isFile()) throw new MainframeError('invalid_file', 'Das ist keine normale Datei.', 400);
  if (st && typeof modified === 'string' && st.mtime.toISOString() !== modified) {
    throw new MainframeError('changed', 'Die Datei hat sich inzwischen geändert (der Server hat sie neu geschrieben). Lade sie neu.', 409);
  }
  await atomicWrite(dir, parts.at(-1)!, text, base);
  return (await fs.lstat(file)).mtime.toISOString();
}

/** Öffnet eine Datei zum Herunterladen, ohne einem Link zu folgen. */
export async function openForDownload(base: string, parts: string[]): Promise<{ handle: fs.FileHandle; size: number }> {
  if (parts.length === 0) throw bad();
  await assertRealParents(base, parts);
  const file = path.join(base, ...parts);
  if (!fsConstants.O_NOFOLLOW) {
    const st = await fs.lstat(file).catch(() => null);
    if (!st?.isFile()) throw new MainframeError('not_found', 'Diese Datei gibt es nicht.', 404);
  }
  const handle = await fs.open(file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)).catch((err: NodeJS.ErrnoException) => {
    throw err.code === 'ENOENT' ? new MainframeError('not_found', 'Diese Datei gibt es nicht.', 404) : new MainframeError('invalid_file', 'Das ist keine normale Datei.', 400);
  });
  const st = await handle.stat();
  if (!st.isFile()) {
    await handle.close();
    throw new MainframeError('invalid_file', 'Das ist keine normale Datei.', 400);
  }
  return { handle, size: st.size };
}

/** Hochladen in einen Ordner. Vorhandenes wird nur mit overwrite ersetzt, und nur eine normale Datei. */
/** max: Obergrenze pro Datei (Standard 200 MB). */
export async function uploadFile(base: string, parts: string[], name: unknown, body: Readable, length: number, overwrite: boolean, max = MAX_FILE_UPLOAD): Promise<string> {
  const n = checkName(name);
  if (!Number.isFinite(length) || length < 0 || length > max) {
    const limit = max >= 1024 ** 3 ? `${Math.round(max / 1024 ** 3)} GB` : `${Math.round(max / 1024 ** 2)} MB`;
    throw new MainframeError('too_large', `Höchstens ${limit} pro Datei.`, 413);
  }
  const dir = await realDir(base, parts);
  const target = path.join(dir, n);
  const st = await fs.lstat(target).catch(() => null);
  if (st && (!overwrite || !st.isFile())) throw new MainframeError('exists', `„${n}“ gibt es hier schon.`, 409);
  const tmp = path.join(dir, `.mainframe-${randomUUID()}`);
  let seen = 0;
  const cap = new Transform({
    transform(chunk: Buffer, _e, cb) {
      seen += chunk.length;
      cb(seen > length || seen > max ? new MainframeError('too_large', 'Die Datei ist größer als angekündigt.', 413) : null, chunk);
    },
  });
  try {
    await pipeline(body, cap, createWriteStream(tmp, { flags: 'wx' }));
    await fs.rename(tmp, target);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
  await chownLike(base, target);
  return n;
}

export async function chownLike(base: string, target: string) {
  if (process.platform !== 'linux') return;
  const st = await fs.stat(base).catch(() => null);
  if (st) await fs.lchown(target, st.uid, st.gid).catch(() => {});
}

export async function makeDir(base: string, parts: string[], name: unknown): Promise<string> {
  const n = checkName(name);
  const dir = await realDir(base, parts);
  await fs.mkdir(path.join(dir, n)).catch((err: NodeJS.ErrnoException) => {
    throw err.code === 'EEXIST' ? new MainframeError('exists', `„${n}“ gibt es hier schon.`, 409) : err;
  });
  await chownLike(base, path.join(dir, n));
  return n;
}

/** Ist das eine Welt (oder liegt eine darin)? Dann nicht umbenennen oder löschen. */
async function isWorld(dir: string): Promise<boolean> {
  return Boolean(await fs.lstat(path.join(dir, 'level.dat')).catch(() => null));
}

export async function renameEntry(base: string, parts: string[], name: unknown, protectedNames: string[]): Promise<string> {
  if (parts.length === 0) throw bad();
  const n = checkName(name);
  const dir = await realDir(base, parts.slice(0, -1));
  const from = path.join(dir, parts.at(-1)!);
  const st = await fs.lstat(from).catch(() => null);
  if (!st) throw new MainframeError('not_found', 'Das gibt es nicht mehr.', 404);
  if (st.isDirectory() && (await isWorld(from))) throw new MainframeError('world', 'Welten benennst du nicht hier um. Das macht Mainframe unter Welten.', 409);
  if (parts.length === 1 && protectedNames.includes(parts[0]!)) throw new MainframeError('protected', 'Diese Datei braucht der Server unter genau diesem Namen.', 409);
  const to = path.join(dir, n);
  if (await fs.lstat(to).catch(() => null)) throw new MainframeError('exists', `„${n}“ gibt es hier schon.`, 409);
  await fs.rename(from, to);
  return n;
}

export async function removeEntry(base: string, parts: string[], protectedNames: string[]): Promise<void> {
  if (parts.length === 0) throw bad();
  const dir = await realDir(base, parts.slice(0, -1));
  const target = path.join(dir, parts.at(-1)!);
  const st = await fs.lstat(target).catch(() => null);
  if (!st) throw new MainframeError('not_found', 'Das gibt es nicht mehr.', 404);
  if (parts.length === 1 && protectedNames.includes(parts[0]!)) throw new MainframeError('protected', 'Diese Datei braucht der Server. Sie bleibt.', 409);
  if (st.isDirectory()) {
    await assertRealDir(target);
    if (await isWorld(target)) throw new MainframeError('world', 'Mainframe löscht keine Welten.', 409);
    if ((await fs.readdir(target)).length > 0) throw new MainframeError('not_empty', 'Der Ordner ist nicht leer. Lösch erst, was drin ist.', 409);
    await fs.rmdir(target);
    return;
  }
  // Datei oder Link: unlink entfernt nur den Eintrag selbst, nie das Ziel eines Links.
  await fs.unlink(target);
}
