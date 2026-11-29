import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import { readNbt } from './nbt.ts';

export interface WorldZipLimits {
  maxEntries: number;
  maxTotalBytes: number;
}

export const DEFAULT_WORLD_LIMITS: WorldZipLimits = {
  maxEntries: 200_000,
  maxTotalBytes: 16 * 1024 ** 3,
};

export class WorldZipError extends Error {}

/** Tiefer verschachtelt ist keine echte Welt (region/, datapacks/x/data/…). */
const MAX_DEPTH = 32;

function corruptZip(): WorldZipError {
  return new WorldZipError('Die ZIP-Datei ist kaputt oder unvollständig.');
}

async function visitEntries(
  zipPath: string,
  visit: (entry: yauzl.Entry, zip: yauzl.ZipFile) => void | Promise<void>,
): Promise<void> {
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) => {
    yauzl.open(zipPath, {
      lazyEntries: true, autoClose: true, validateEntrySizes: true, strictFileNames: false,
    }, (error, file) => error ? reject(corruptZip()) : resolve(file));
  });
  let zipError: WorldZipError | undefined;
  // Auch während der Dateiausgabe bleiben ZIP-Fehler behandelt.
  zip.on('error', () => { zipError = corruptZip(); });
  try {
    for (;;) {
      if (zipError) throw zipError;
      const entry = await new Promise<yauzl.Entry | null>((resolve, reject) => {
        const cleanup = () => {
          zip.removeListener('entry', onEntry);
          zip.removeListener('end', onEnd);
          zip.removeListener('error', onError);
        };
        const onEntry = (value: yauzl.Entry) => { cleanup(); resolve(value); };
        const onEnd = () => { cleanup(); resolve(null); };
        const onError = () => { cleanup(); reject(corruptZip()); };
        zip.once('entry', onEntry);
        zip.once('end', onEnd);
        zip.once('error', onError);
        zip.readEntry();
      });
      if (!entry) break;
      await visit(entry, zip);
    }
  } finally {
    zip.close();
  }
}

function entryName(entry: yauzl.Entry): string {
  const name = entry.fileName.replace(/\\/g, '/');
  if (path.posix.isAbsolute(name) || /[a-z]:/i.test(name)
    || name.includes('\0') || name.split('/').includes('..')) {
    throw new WorldZipError('Die ZIP-Datei enthält einen unsicheren Pfad.');
  }
  if (entry.isEncrypted()) {
    throw new WorldZipError('Verschlüsselte ZIP-Dateien werden nicht unterstützt.');
  }
  const mode = entry.externalFileAttributes >>> 16;
  if ((mode & 0o170000) === 0o120000) {
    throw new WorldZipError('Die ZIP-Datei enthält eine symbolische Verknüpfung.');
  }
  return name;
}

async function levelName(destDir: string): Promise<string | null> {
  try {
    const file = await fs.open(path.join(destDir, 'level.dat'), 'r');
    try {
      const maxBytes = 8 * 1024 * 1024;
      const size = (await file.stat()).size;
      if (size > maxBytes) return null;
      const buffer = Buffer.alloc(size);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
        if (!bytesRead) break;
        length += bytesRead;
      }
      const data = readNbt(buffer.subarray(0, length)).Data;
      if (!data || typeof data !== 'object' || !('LevelName' in data)) return null;
      return typeof data.LevelName === 'string' ? data.LevelName : null;
    } finally {
      await file.close();
    }
  } catch {
    return null;
  }
}

export async function extractWorld(
  zipPath: string,
  destDir: string,
  limits: WorldZipLimits = DEFAULT_WORLD_LIMITS,
): Promise<{ levelName: string | null; bytes: number }> {
  const dest = path.resolve(destDir);
  let created = false;
  let bytes = 0;
  try {
    let root: string | undefined;
    let depth = Infinity;
    let bedrock = false;
    let entries = 0;
    let total = 0;
    // Ordner zählen mit: viele leere, tief verschachtelte Pfade würden sonst die Platte füllen.
    const dirs = new Set<string>();
    await visitEntries(zipPath, (entry) => {
      if (++entries > limits.maxEntries) {
        throw new WorldZipError('Die ZIP-Datei enthält zu viele Einträge.');
      }
      total += entry.uncompressedSize;
      if (total > limits.maxTotalBytes) {
        throw new WorldZipError('Die Minecraft-Welt ist zu groß.');
      }
      const name = entryName(entry);
      if (name.startsWith('__MACOSX/')) return;
      const parts = name.split('/');
      if (parts.length > MAX_DEPTH) throw new WorldZipError('Die ZIP-Datei ist zu tief verschachtelt.');
      for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
      if (dirs.size > limits.maxEntries) throw new WorldZipError('Die ZIP-Datei enthält zu viele Ordner.');
      if (parts.at(-1) === 'level.dat' && parts.length < depth) {
        root = name.slice(0, -'level.dat'.length);
        depth = parts.length;
      }
      if (parts.at(-1) === 'levelname.txt' || parts.slice(0, -1).includes('db')) bedrock = true;
    });
    if (root === undefined) {
      throw new WorldZipError(bedrock
        ? 'Das ist eine Bedrock-Welt. Der Server braucht eine Java-Welt.'
        : 'In der ZIP-Datei ist keine Minecraft-Welt (level.dat fehlt).');
    }
    await fs.mkdir(dest, { recursive: false });
    created = true;
    const worldRoot = root;
    await visitEntries(zipPath, async (entry, zip) => {
      const name = entryName(entry);
      if (name.startsWith('__MACOSX/') || !name.startsWith(worldRoot)) return;
      const relative = name.slice(worldRoot.length);
      if (!relative || path.posix.basename(relative) === 'session.lock') return;
      const target = path.resolve(dest, relative);
      if (target !== dest && !target.startsWith(dest + path.sep)) {
        throw new WorldZipError('Die ZIP-Datei enthält einen unsicheren Pfad.');
      }
      if (name.endsWith('/')) {
        await fs.mkdir(target, { recursive: true });
        return;
      }
      await fs.mkdir(path.dirname(target), { recursive: true });
      const source = await new Promise<import('node:stream').Readable>((resolve, reject) => {
        zip.openReadStream(entry, (error, stream) => error ? reject(corruptZip()) : resolve(stream));
      });
      const counter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          bytes += chunk.length;
          callback(bytes > limits.maxTotalBytes
            ? new WorldZipError('Die Minecraft-Welt ist zu groß.') : null, chunk);
        },
      });
      try {
        await pipeline(source, counter, createWriteStream(target, { flags: 'wx' }));
      } catch (error) {
        if (error instanceof WorldZipError) throw error;
        throw corruptZip();
      }
    });
    return { levelName: await levelName(dest), bytes };
  } catch (error) {
    // Ein schon vorhandenes Ziel gehört nicht diesem Import.
    if (created) await fs.rm(dest, { recursive: true, force: true });
    throw error;
  }
}
