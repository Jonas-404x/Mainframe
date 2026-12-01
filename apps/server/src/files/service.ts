/**
 * Dateibrowser für den Freigabe-Ordner auf der Festplatte (Seite „Dateien“).
 *
 * Sicherheit: Jeder Pfad ist relativ zum Stammordner und wird Teil für Teil geprüft (kein „..“, kein
 * absoluter Pfad, kein Backslash, kein Link auf dem Weg). Alles auf der Platte außerhalb des
 * Freigabe-Ordners ist nur lesbar: dort liegen fremde Daten, die Mainframe nie anfasst. Ist die
 * Platte nicht eingehängt, geht gar nichts, sonst landeten Dateien auf der SSD.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import yazl from 'yazl';
import type { FileEntry, FilesUsage, TrashItem } from '@mainframe/shared';
import { MainframeError } from '../errors.ts';
import { assertRealDir, assertRealParents } from '../minecraft/files.ts';
import { checkName, chownLike, listDir, makeDir, openForDownload, uploadFile } from '../minecraft/file-browser.ts';
import { folderFiles, folderSize } from './usage.ts';

/** Höchstens 20 GB pro Datei (Handy-Videos). Gestreamt, also kein Problem für den Speicher. */
export const MAX_UPLOAD = 20 * 1024 ** 3;
export const TRASH_DIR = '.mainframe-trash';
/** Belegt/frei kommt live; nur die Aufteilung nach Ordnern wird so lange behalten (schont die Platte). */
const USAGE_TTL_MS = 6 * 60 * 60_000;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f]/;

export interface FilesSystem {
  isMounted(mount: string): Promise<boolean>;
  statfs(p: string): Promise<{ freeBytes: number; totalBytes: number } | null>;
}

export interface FilesService {
  list(rel: unknown): Promise<FileEntry[]>;
  /** Darf man in diesem Ordner hochladen und Ordner anlegen? */
  writable(rel: unknown): Promise<boolean>;
  openDownload(rel: unknown): Promise<{ handle: fs.FileHandle; size: number; name: string }>;
  /** Ganzer Ordner als ZIP (ohne Kompression, gestreamt). Geht auch in geschützten Ordnern. */
  zipFolder(rel: unknown): Promise<{ name: string; stream: Readable }>;
  upload(rel: unknown, name: unknown, body: Readable, length: number, overwrite: boolean): Promise<string>;
  mkdir(rel: unknown, name: unknown): Promise<string>;
  rename(rel: unknown, name: unknown): Promise<string>;
  /** Verschiebt in den Papierkorb, löscht nichts. */
  trash(rel: unknown): Promise<void>;
  trashList(): Promise<TrashItem[]>;
  restore(id: unknown): Promise<{ path: string }>;
  /** Löscht ein Stück im Papierkorb endgültig. */
  purge(id: unknown): Promise<void>;
  emptyTrash(): Promise<void>;
  usage(): Promise<FilesUsage>;
}

const badPath = () => new MainframeError('invalid_path', 'Diesen Pfad gibt es so nicht.', 400);
const readOnly = () => new MainframeError('read_only', 'Dieser Ordner ist geschützt. Hier kannst du nur ansehen und herunterladen.', 409);
const notFound = () => new MainframeError('not_found', 'Das gibt es nicht mehr.', 404);

/** "a/b" → ["a","b"]; "" → []. Alles, was nach Ausbruch aussieht, ist ein Fehler. */
export function parsePath(rel: unknown): string[] {
  if (rel === undefined || rel === '') return [];
  if (typeof rel !== 'string' || rel.length > 4096) throw badPath();
  if (rel.startsWith('/') || rel.includes('\\') || /^[A-Za-z]:/.test(rel) || CONTROL.test(rel)) throw badPath();
  const parts = rel.split('/');
  for (const p of parts) {
    if (!p || p === '.' || p === '..' || p.length > 255 || p.startsWith('.mainframe-')) throw badPath();
  }
  return parts;
}

const inside = (child: string, parent: string) => {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};

export function createFilesService(o: { root: string; mount: string; shareRoot: string; sys: FilesSystem; now?: () => number }): FilesService {
  const root = path.resolve(o.root);
  const mount = path.resolve(o.mount);
  const shareRoot = path.resolve(o.shareRoot);
  const now = o.now ?? Date.now;
  const onDisk = inside(root, mount);
  const trashDir = path.join(root, TRASH_DIR);

  /** Auf der Platte, aber nicht im Freigabe-Ordner: fremde Daten, nur lesen. */
  const lockedDir = (abs: string) => inside(abs, mount) && !inside(abs, shareRoot);

  async function ready(): Promise<string> {
    if (onDisk && !(await o.sys.isMounted(mount))) {
      throw new MainframeError('disk_missing', 'Die Festplatte ist nicht angeschlossen.', 409);
    }
    const st = await fs.lstat(root).catch(() => null);
    if (!st) throw new MainframeError('root_missing', 'Den Ordner gibt es noch nicht. Schalte zuerst die Netzwerkfreigabe ein.', 404);
    await assertRealDir(root);
    if (!st.isDirectory()) throw new MainframeError('invalid_dir', 'Der Ordner ist kein normaler Ordner.', 400);
    return root;
  }

  /** Ordner base/parts…, ohne Link auf dem Weg. */
  async function realDir(parts: string[]): Promise<string> {
    await assertRealParents(root, [...parts, 'x']);
    const dir = path.join(root, ...parts);
    const st = await fs.lstat(dir).catch(() => null);
    if (!st) throw new MainframeError('not_found', 'Diesen Ordner gibt es nicht.', 404);
    if (!st.isDirectory()) throw new MainframeError('not_dir', 'Das ist kein Ordner.', 400);
    return dir;
  }

  async function ensureTrash(): Promise<void> {
    await fs.mkdir(trashDir).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'EEXIST') throw err;
    });
    await assertRealDir(trashDir);
    await chownLike(root, trashDir);
  }

  const kind = (st: { isSymbolicLink(): boolean; isDirectory(): boolean }) => (st.isSymbolicLink() ? 'link' : st.isDirectory() ? 'dir' : 'file');

  async function readMeta(id: unknown): Promise<{ id: string; meta: TrashItem }> {
    if (typeof id !== 'string' || !ID.test(id)) throw new MainframeError('invalid_id', 'Diesen Eintrag gibt es nicht.', 400);
    // Ein durch einen Link ersetzter Papierkorb darf rm nie aus dem Stammordner führen.
    await assertRealDir(trashDir);
    const file = path.join(trashDir, `${id}.json`);
    const st = await fs.lstat(file).catch(() => null);
    if (!st?.isFile()) throw notFound();
    const meta = JSON.parse(await fs.readFile(file, 'utf8')) as TrashItem;
    return { id, meta: { ...meta, id } };
  }

  /** "notiz.txt" → "notiz (wiederhergestellt).txt", dann "… 2" usw. */
  async function freeName(dir: string, name: string, isDir: boolean): Promise<string> {
    if (!(await fs.lstat(path.join(dir, name)).catch(() => null))) return name;
    const ext = isDir ? '' : path.extname(name);
    const stem = ext && ext !== name ? name.slice(0, -ext.length) : name;
    for (let i = 1; ; i++) {
      const candidate = `${stem} (wiederhergestellt${i > 1 ? ` ${i}` : ''})${ext}`;
      if (!(await fs.lstat(path.join(dir, candidate)).catch(() => null))) return candidate;
    }
  }

  let cache: { folders: FilesUsage['folders']; at: number } | null = null;
  let running: Promise<void> | null = null;

  async function scan(disk: string): Promise<FilesUsage['folders']> {
    const top = await fs.lstat(disk);
    const out: FilesUsage['folders'] = [];
    for (const e of await fs.readdir(disk, { withFileTypes: true })) {
      if (!e.isDirectory() || e.isSymbolicLink() || e.name.startsWith('.mainframe-')) continue;
      const abs = path.join(disk, e.name);
      out.push({ name: e.name, bytes: await folderSize(abs, top.dev), readOnly: lockedDir(abs) });
    }
    return out.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name, 'de'));
  }

  return {
    async list(rel) {
      const parts = parsePath(rel);
      await ready();
      const dir = path.join(root, ...parts);
      const locked = lockedDir(dir);
      return (await listDir(root, parts)).map((e) => ({ ...e, readOnly: locked }));
    },

    async writable(rel) {
      return !lockedDir(path.join(root, ...parsePath(rel)));
    },

    async openDownload(rel) {
      const parts = parsePath(rel);
      if (parts.length === 0) throw badPath();
      await ready();
      await assertRealParents(root, parts);
      const st = await fs.lstat(path.join(root, ...parts)).catch(() => null);
      if (!st) throw new MainframeError('not_found', 'Diese Datei gibt es nicht.', 404);
      if (!st.isFile()) throw new MainframeError('invalid_file', 'Das ist keine normale Datei.', 400);
      return { ...(await openForDownload(root, parts)), name: parts.at(-1)! };
    },

    async zipFolder(rel) {
      const parts = parsePath(rel);
      if (parts.length === 0) throw badPath();
      await ready();
      const dir = await realDir(parts);
      const name = parts.at(-1)!;
      const files = await folderFiles(dir, (await fs.lstat(dir)).dev);
      const zip = new yazl.ZipFile();
      for (const f of files) {
        // Ohne Kompression: Fotos und Videos sind schon gepackt, so geht es so schnell wie die Platte.
        zip.addFile(f.abs, [name, ...f.rel].join('/'), { mtime: f.mtime, compress: false });
      }
      zip.end();
      return { name: `${name}.zip`, stream: zip.outputStream as unknown as Readable };
    },

    async upload(rel, name, body, length, overwrite) {
      const parts = parsePath(rel);
      await ready();
      if (lockedDir(path.join(root, ...parts))) throw readOnly();
      const space = await o.sys.statfs(onDisk ? mount : root);
      if (space && Number.isFinite(length) && length > space.freeBytes) {
        throw new MainframeError('no_space', 'Auf der Festplatte ist nicht genug Platz frei.', 413);
      }
      return uploadFile(root, parts, name, body, length, overwrite, MAX_UPLOAD);
    },

    async mkdir(rel, name) {
      const parts = parsePath(rel);
      await ready();
      if (lockedDir(path.join(root, ...parts))) throw readOnly();
      return makeDir(root, parts, name);
    },

    async rename(rel, name) {
      const parts = parsePath(rel);
      if (parts.length === 0) throw badPath();
      const n = checkName(name);
      await ready();
      const dir = await realDir(parts.slice(0, -1));
      if (lockedDir(dir)) throw readOnly();
      const from = path.join(dir, parts.at(-1)!);
      if (!(await fs.lstat(from).catch(() => null))) throw notFound();
      if (n === parts.at(-1)) return n;
      const to = path.join(dir, n);
      // Gleicher Name in anderer Schreibweise (Windows/NTFS) ist eine Umbenennung, kein Konflikt.
      if (n.toLowerCase() !== parts.at(-1)!.toLowerCase() && (await fs.lstat(to).catch(() => null))) {
        throw new MainframeError('exists', `„${n}“ gibt es hier schon.`, 409);
      }
      await fs.rename(from, to);
      return n;
    },

    async trash(rel) {
      const parts = parsePath(rel);
      if (parts.length === 0) throw badPath();
      await ready();
      const dir = await realDir(parts.slice(0, -1));
      if (lockedDir(dir)) throw readOnly();
      const item = path.join(dir, parts.at(-1)!);
      const st = await fs.lstat(item).catch(() => null);
      if (!st) throw notFound();
      await ensureTrash();
      const id = randomUUID();
      const meta: TrashItem = { id, name: parts.at(-1)!, from: parts.join('/'), deletedAt: new Date(now()).toISOString(), type: kind(st), size: st.isFile() ? st.size : null };
      const metaFile = path.join(trashDir, `${id}.json`);
      await fs.writeFile(metaFile, JSON.stringify(meta), { flag: 'wx' });
      await chownLike(root, metaFile);
      try {
        await fs.rename(item, path.join(trashDir, id));
      } catch (err) {
        await fs.rm(metaFile, { force: true }).catch(() => {});
        throw err;
      }
    },

    async trashList() {
      await ready();
      await assertRealDir(trashDir);
      const names = await fs.readdir(trashDir).catch(() => [] as string[]);
      const out: TrashItem[] = [];
      for (const n of names) {
        if (!n.endsWith('.json')) continue;
        const id = n.slice(0, -5);
        if (!ID.test(id) || !(await fs.lstat(path.join(trashDir, id)).catch(() => null))) continue;
        const item = await readMeta(id).catch(() => null);
        if (item) out.push(item.meta);
      }
      return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
    },

    async restore(rawId) {
      await ready();
      const { id, meta } = await readMeta(rawId);
      const from = path.join(trashDir, id);
      const st = await fs.lstat(from).catch(() => null);
      if (!st) throw notFound();
      let parts: string[];
      try {
        parts = parsePath(meta.from);
      } catch {
        parts = [];
      }
      const name = parts.at(-1) ?? checkName(meta.name);
      // Fehlt der alte Ordner, kommt es in den Stammordner.
      let parent = parts.slice(0, -1);
      const dir = await realDir(parent).catch(() => {
        parent = [];
        return root;
      });
      if (lockedDir(dir)) throw readOnly();
      const target = await freeName(dir, name, st.isDirectory());
      await fs.rename(from, path.join(dir, target));
      await fs.rm(path.join(trashDir, `${id}.json`), { force: true });
      return { path: [...parent, target].join('/') };
    },

    async purge(rawId) {
      await ready();
      const { id } = await readMeta(rawId);
      // rm folgt keinem Link: ein Link verschwindet, sein Ziel bleibt.
      await fs.rm(path.join(trashDir, id), { recursive: true, force: true });
      await fs.rm(path.join(trashDir, `${id}.json`), { force: true });
    },

    async emptyTrash() {
      await ready();
      if (!(await fs.lstat(trashDir).catch(() => null))) return;
      await assertRealDir(trashDir);
      for (const n of await fs.readdir(trashDir)) await fs.rm(path.join(trashDir, n), { recursive: true, force: true });
    },

    async usage() {
      const empty: FilesUsage = { mounted: false, totalBytes: null, freeBytes: null, usedBytes: null, folders: [], computing: false, computedAt: null };
      if (onDisk && !(await o.sys.isMounted(mount))) return empty;
      const disk = onDisk ? mount : root;
      const space = await o.sys.statfs(disk);
      if (!running && (!cache || now() - cache.at > USAGE_TTL_MS)) {
        running = scan(disk)
          .then((folders) => { cache = { folders, at: now() }; })
          .catch(() => { cache = { folders: cache?.folders ?? [], at: now() }; })
          .finally(() => { running = null; });
      }
      return {
        mounted: true,
        totalBytes: space?.totalBytes ?? null,
        freeBytes: space?.freeBytes ?? null,
        usedBytes: space ? Math.max(0, space.totalBytes - space.freeBytes) : null,
        folders: cache?.folders ?? [],
        computing: running !== null,
        computedAt: cache ? new Date(cache.at).toISOString() : null,
      };
    },
  };
}
