import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFilesService, type FilesSystem } from '../src/files/service.ts';

let tmp: string;
let disk: string;
let share: string;
let outside: string;
let mounted: boolean;
let free: number;

const sys: FilesSystem = {
  isMounted: async () => mounted,
  statfs: async () => ({ freeBytes: free, totalBytes: 100_000 }),
};

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mf-files-'));
  disk = path.join(tmp, 'disk');
  share = path.join(disk, 'Mainframe');
  outside = path.join(tmp, 'outside');
  await fs.mkdir(path.join(disk, 'Backup', 'alt'), { recursive: true });
  await fs.writeFile(path.join(disk, 'Backup', 'alt', 'a.txt'), 'backup');
  await fs.mkdir(path.join(share, 'Fotos'), { recursive: true });
  await fs.writeFile(path.join(share, 'Fotos', 'bild.jpg'), '12345');
  await fs.writeFile(path.join(share, 'notiz.txt'), 'hallo');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'secret.txt'), 'geheim');
  mounted = true;
  free = 10_000;
});
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true });
});

const shareService = () => createFilesService({ root: share, mount: disk, shareRoot: share, sys });
const diskService = () => createFilesService({ root: disk, mount: disk, shareRoot: share, sys });
const body = (s: string) => Readable.from([Buffer.from(s)]);
const readAll = async (h: fs.FileHandle) => {
  const text = (await h.readFile()).toString();
  await h.close();
  return text;
};

describe('Dateien: Liste', () => {
  it('zeigt Ordner und Dateien mit Größe und Datum, Ordner zuerst', async () => {
    const r = await shareService().list('');
    expect(r.map((e) => [e.name, e.type, e.size, e.readOnly])).toEqual([
      ['Fotos', 'dir', null, false],
      ['notiz.txt', 'file', 5, false],
    ]);
    expect(Date.parse(r[0]!.modified)).toBeGreaterThan(0);
  });

  it('versteckt den Papierkorb', async () => {
    const s = shareService();
    await s.trash('notiz.txt');
    expect((await s.list('')).map((e) => e.name)).toEqual(['Fotos']);
  });
});

describe('Dateien: kein Weg aus dem Ordner', () => {
  const bad = ['..', '../outside', 'Fotos/../..', 'a/../b', './Fotos', '/etc', '/etc/passwd', 'C:\\Windows', 'C:/x', '\\\\host\\x', 'Fotos\\bild.jpg', 'a\0b', '.mainframe-trash', 'Fotos//bild.jpg'];
  for (const p of bad) {
    it(`lehnt ${JSON.stringify(p)} ab`, async () => {
      const s = shareService();
      await expect(s.list(p)).rejects.toMatchObject({ code: 'invalid_path' });
      await expect(s.openDownload(p)).rejects.toMatchObject({ code: 'invalid_path' });
      await expect(s.mkdir(p, 'neu')).rejects.toMatchObject({ code: 'invalid_path' });
      await expect(s.rename(p, 'neu')).rejects.toMatchObject({ code: 'invalid_path' });
      await expect(s.trash(p)).rejects.toMatchObject({ code: 'invalid_path' });
    });
  }

  it('lehnt Namen mit Schrägstrich, „..“ und .mainframe- ab', async () => {
    const s = shareService();
    for (const n of ['../x', 'a/b', 'a\\b', '..', '.mainframe-trash', '']) {
      await expect(s.mkdir('', n)).rejects.toMatchObject({ code: 'invalid_name' });
      await expect(s.rename('notiz.txt', n)).rejects.toMatchObject({ code: 'invalid_name' });
    }
  });

  it('folgt keinem verlinkten Ordner auf dem Weg', async () => {
    fsSync.symlinkSync(outside, path.join(share, 'raus'), 'junction');
    const s = shareService();
    const list = await s.list('');
    expect(list.find((e) => e.name === 'raus')?.type).toBe('link');
    await expect(s.list('raus')).rejects.toMatchObject({ status: 400 });
    await expect(s.openDownload('raus/secret.txt')).rejects.toMatchObject({ status: 400 });
    await expect(s.upload('raus', 'x.txt', body('x'), 1, false)).rejects.toMatchObject({ status: 400 });
    await expect(s.mkdir('raus', 'neu')).rejects.toMatchObject({ status: 400 });
    await expect(s.trash('raus/secret.txt')).rejects.toMatchObject({ status: 400 });
    await expect(s.rename('raus/secret.txt', 'y')).rejects.toMatchObject({ status: 400 });
    expect(await fs.readdir(outside)).toEqual(['secret.txt']);
  });

  it('lädt keinen Link herunter; umbenennen und Papierkorb bewegen nur den Link', async (ctx) => {
    try {
      fsSync.symlinkSync(path.join(outside, 'secret.txt'), path.join(share, 'link.txt'));
    } catch {
      ctx.skip(); // Datei-Links brauchen unter Windows Adminrechte
    }
    const s = shareService();
    await expect(s.openDownload('link.txt')).rejects.toMatchObject({ status: 400 });
    await s.rename('link.txt', 'link2.txt');
    await s.trash('link2.txt');
    const [item] = await s.trashList();
    await s.purge(item!.id);
    expect(await fs.readFile(path.join(outside, 'secret.txt'), 'utf8')).toBe('geheim');
  });

  it('der Stammordner selbst darf kein Link sein', async () => {
    const linked = path.join(tmp, 'linked');
    fsSync.symlinkSync(share, linked, 'junction');
    const s = createFilesService({ root: linked, mount: tmp, shareRoot: linked, sys });
    await expect(s.list('')).rejects.toMatchObject({ status: 400 });
  });
});

describe('Dateien: Schreiben', () => {
  it('lädt hoch, legt Ordner an, benennt um und lädt herunter', async () => {
    const s = shareService();
    expect(await s.mkdir('', 'Neu')).toBe('Neu');
    expect(await s.upload('Neu', 'a.txt', body('abc'), 3, false)).toBe('a.txt');
    await expect(s.upload('Neu', 'a.txt', body('abc'), 3, false)).rejects.toMatchObject({ code: 'exists' });
    await s.upload('Neu', 'a.txt', body('xyz'), 3, true);
    expect(await s.rename('Neu/a.txt', 'b.txt')).toBe('b.txt');
    await s.upload('Neu', 'c.txt', body('c'), 1, false);
    await expect(s.rename('Neu/b.txt', 'c.txt')).rejects.toMatchObject({ code: 'exists' });
    const { handle, size } = await s.openDownload('Neu/b.txt');
    expect(size).toBe(3);
    expect(await readAll(handle)).toBe('xyz');
  });

  it('lehnt zu große Uploads ab, wenn der Platz nicht reicht', async () => {
    free = 2;
    await expect(shareService().upload('', 'a.txt', body('abc'), 3, false)).rejects.toMatchObject({ code: 'no_space', status: 413 });
  });

  it('schreibt nichts, wenn die Festplatte nicht eingehängt ist', async () => {
    mounted = false;
    const s = shareService();
    await expect(s.list('')).rejects.toMatchObject({ code: 'disk_missing' });
    await expect(s.mkdir('', 'Neu')).rejects.toMatchObject({ code: 'disk_missing' });
    await expect(s.upload('', 'a.txt', body('a'), 1, false)).rejects.toMatchObject({ code: 'disk_missing' });
    await expect(s.rename('notiz.txt', 'x')).rejects.toMatchObject({ code: 'disk_missing' });
    await expect(s.trash('notiz.txt')).rejects.toMatchObject({ code: 'disk_missing' });
    expect(await fs.readdir(share)).toEqual(['Fotos', 'notiz.txt']);
  });
});

describe('Dateien: geschützte Ordner auf der Platte', () => {
  it('zeigt sie nur zum Lesen, wenn der Stammordner die ganze Platte ist', async () => {
    const s = diskService();
    const list = await s.list('');
    expect(list.map((e) => [e.name, e.readOnly])).toEqual([['Backup', true], ['Mainframe', true]]);
    expect((await s.list('Backup/alt')).map((e) => [e.name, e.readOnly])).toEqual([['a.txt', true]]);
    expect((await s.list('Mainframe')).every((e) => !e.readOnly)).toBe(true);
    const { handle } = await s.openDownload('Backup/alt/a.txt');
    expect(await readAll(handle)).toBe('backup');
  });

  it('lehnt jede Änderung darin ab', async () => {
    const s = diskService();
    await expect(s.mkdir('', 'Neu')).rejects.toMatchObject({ code: 'read_only' });
    await expect(s.mkdir('Backup', 'Neu')).rejects.toMatchObject({ code: 'read_only' });
    await expect(s.upload('Backup/alt', 'b.txt', body('b'), 1, false)).rejects.toMatchObject({ code: 'read_only' });
    await expect(s.upload('Backup/alt', 'a.txt', body('b'), 1, true)).rejects.toMatchObject({ code: 'read_only' });
    await expect(s.rename('Backup', 'X')).rejects.toMatchObject({ code: 'read_only' });
    await expect(s.rename('Backup/alt/a.txt', 'b.txt')).rejects.toMatchObject({ code: 'read_only' });
    await expect(s.trash('Backup/alt/a.txt')).rejects.toMatchObject({ code: 'read_only' });
    await expect(s.trash('Backup')).rejects.toMatchObject({ code: 'read_only' });
    await expect(s.rename('Mainframe', 'X')).rejects.toMatchObject({ code: 'read_only' });
    await expect(s.trash('Mainframe')).rejects.toMatchObject({ code: 'read_only' });
    expect(await fs.readFile(path.join(disk, 'Backup', 'alt', 'a.txt'), 'utf8')).toBe('backup');
    expect((await fs.readdir(disk)).sort()).toEqual(['Backup', 'Mainframe']);
  });

  it('im Freigabe-Ordner geht alles', async () => {
    const s = diskService();
    await s.mkdir('Mainframe', 'Neu');
    await s.trash('Mainframe/Neu');
    const [item] = await s.trashList();
    expect(item?.from).toBe('Mainframe/Neu');
    await s.restore(item!.id);
    expect((await s.list('Mainframe')).map((e) => e.name)).toContain('Neu');
  });
});

describe('Dateien: Papierkorb', () => {
  it('legt in den Papierkorb und holt zurück', async () => {
    const s = shareService();
    await s.trash('Fotos/bild.jpg');
    expect(await fs.readdir(path.join(share, 'Fotos'))).toEqual([]);
    const list = await s.trashList();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'bild.jpg', from: 'Fotos/bild.jpg', type: 'file', size: 5 });
    await s.restore(list[0]!.id);
    expect(await fs.readFile(path.join(share, 'Fotos', 'bild.jpg'), 'utf8')).toBe('12345');
    expect(await s.trashList()).toEqual([]);
  });

  it('benennt beim Zurückholen um, wenn der Name besetzt ist', async () => {
    const s = shareService();
    await s.trash('notiz.txt');
    await fs.writeFile(path.join(share, 'notiz.txt'), 'neu');
    await s.restore((await s.trashList())[0]!.id);
    expect((await fs.readdir(share)).sort()).toEqual(['.mainframe-trash', 'Fotos', 'notiz (wiederhergestellt).txt', 'notiz.txt']);
  });

  it('holt in den Stammordner zurück, wenn der alte Ordner fehlt', async () => {
    const s = shareService();
    await s.trash('Fotos/bild.jpg');
    await fs.rm(path.join(share, 'Fotos'), { recursive: true });
    await s.restore((await s.trashList())[0]!.id);
    expect(await fs.readFile(path.join(share, 'bild.jpg'), 'utf8')).toBe('12345');
  });

  it('löscht endgültig einzeln oder alles', async () => {
    const s = shareService();
    await s.trash('Fotos');
    await s.trash('notiz.txt');
    const list = await s.trashList();
    expect(list.map((i) => i.name).sort()).toEqual(['Fotos', 'notiz.txt']);
    await s.purge(list.find((i) => i.name === 'Fotos')!.id);
    expect((await s.trashList()).map((i) => i.name)).toEqual(['notiz.txt']);
    await s.emptyTrash();
    expect(await s.trashList()).toEqual([]);
    expect(await fs.readdir(path.join(share, '.mainframe-trash'))).toEqual([]);
  });

  it('löscht beim Leeren nur Links, nicht ihr Ziel', async () => {
    fsSync.symlinkSync(outside, path.join(share, 'Fotos', 'raus'), 'junction');
    const s = shareService();
    await s.trash('Fotos');
    await s.emptyTrash();
    expect(await fs.readFile(path.join(outside, 'secret.txt'), 'utf8')).toBe('geheim');
  });

  it('folgt keinem Papierkorb, der durch einen Link ersetzt wurde', async () => {
    const s = shareService();
    await s.trash('notiz.txt');
    const [item] = await s.trashList();
    const trashDir = path.join(share, '.mainframe-trash');
    await fs.rm(trashDir, { recursive: true });
    await fs.writeFile(path.join(outside, `${item!.id}.json`), JSON.stringify(item));
    await fs.writeFile(path.join(outside, item!.id), 'drin');
    fsSync.symlinkSync(outside, trashDir, 'junction');
    await expect(s.trashList()).rejects.toMatchObject({ status: 400 });
    await expect(s.restore(item!.id)).rejects.toMatchObject({ status: 400 });
    await expect(s.purge(item!.id)).rejects.toMatchObject({ status: 400 });
    await expect(s.emptyTrash()).rejects.toMatchObject({ status: 400 });
    expect(await fs.readFile(path.join(outside, 'secret.txt'), 'utf8')).toBe('geheim');
    expect(await fs.readFile(path.join(outside, item!.id), 'utf8')).toBe('drin');
  });

  it('lehnt unbekannte oder kaputte IDs ab', async () => {
    const s = shareService();
    for (const id of ['../x', 'nope', '', '00000000-0000-4000-8000-000000000000']) {
      await expect(s.restore(id)).rejects.toMatchObject({ status: expect.any(Number) });
      await expect(s.purge(id)).rejects.toMatchObject({ status: expect.any(Number) });
    }
  });
});

describe('Dateien: Speicherplatz', () => {
  it('rechnet im Hintergrund und teilt nach Ordnern der Platte auf', async () => {
    const s = shareService();
    const first = await s.usage();
    expect(first).toMatchObject({ mounted: true, totalBytes: 100_000, freeBytes: 10_000, usedBytes: 90_000 });
    let u = first;
    for (let i = 0; i < 50 && u.computing; i++) {
      await new Promise((r) => setTimeout(r, 10));
      u = await s.usage();
    }
    expect(u.computing).toBe(false);
    expect(u.folders).toEqual([
      { name: 'Mainframe', bytes: 10, readOnly: false },
      { name: 'Backup', bytes: 6, readOnly: true },
    ]);
    expect(u.computedAt).not.toBeNull();
  });

  it('meldet eine fehlende Platte', async () => {
    mounted = false;
    expect(await shareService().usage()).toMatchObject({ mounted: false, folders: [], computing: false });
  });
});

async function zipNames(stream: NodeJS.ReadableStream): Promise<Record<string, string>> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(c as Buffer);
  const yauzl = (await import('yauzl')).default;
  const zip = await new Promise<import('yauzl').ZipFile>((res, rej) => yauzl.fromBuffer(Buffer.concat(chunks), { lazyEntries: true }, (e, z) => (e ? rej(e) : res(z!))));
  const out: Record<string, string> = {};
  await new Promise<void>((res, rej) => {
    zip.on('entry', (entry: import('yauzl').Entry) => {
      zip.openReadStream(entry, async (e, s) => {
        if (e) return rej(e);
        const parts: Buffer[] = [];
        for await (const c of s!) parts.push(c as Buffer);
        out[entry.fileName] = Buffer.concat(parts).toString();
        zip.readEntry();
      });
    });
    zip.on('end', () => res());
    zip.on('error', rej);
    zip.readEntry();
  });
  return out;
}

describe('Dateien: Ordner als ZIP', () => {
  it('packt einen Ordner mit Unterordnern, ohne Links', async () => {
    await fs.mkdir(path.join(share, 'Fotos', 'Urlaub'));
    await fs.writeFile(path.join(share, 'Fotos', 'Urlaub', 'a.txt'), 'aaa');
    fsSync.symlinkSync(outside, path.join(share, 'Fotos', 'raus'), 'junction');
    const { name, stream } = await shareService().zipFolder('Fotos');
    expect(name).toBe('Fotos.zip');
    expect(await zipNames(stream)).toEqual({ 'Fotos/bild.jpg': '12345', 'Fotos/Urlaub/a.txt': 'aaa' });
  });

  it('geht auch in geschützten Ordnern', async () => {
    const { stream } = await diskService().zipFolder('Backup');
    expect(await zipNames(stream)).toEqual({ 'Backup/alt/a.txt': 'backup' });
  });

  it('lehnt Ausbrüche, Links, Dateien und den Stammordner ab', async () => {
    fsSync.symlinkSync(outside, path.join(share, 'raus'), 'junction');
    const s = shareService();
    await expect(s.zipFolder('')).rejects.toMatchObject({ code: 'invalid_path' });
    await expect(s.zipFolder('..')).rejects.toMatchObject({ code: 'invalid_path' });
    await expect(s.zipFolder('raus')).rejects.toMatchObject({ status: 400 });
    await expect(s.zipFolder('notiz.txt')).rejects.toMatchObject({ code: 'not_dir' });
  });
});
