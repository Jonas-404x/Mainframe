import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deflateRawSync, gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_WORLD_LIMITS, extractWorld, WorldZipError } from '../src/minecraft/world-zip.ts';

interface ZipEntry {
  name: string;
  data?: string | Buffer;
  method?: 0 | 8;
  size?: number;
  mode?: number;
  flags?: number;
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Kleine ZIP-Dateien ohne zusätzliche Bibliothek.
function zip(entries: ZipEntry[]): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const data = Buffer.from(entry.data ?? '');
    const method = entry.method ?? 0;
    const compressed = method === 8 ? deflateRawSync(data) : data;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x800 | (entry.flags ?? 0), 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(entry.size ?? data.length, 22);
    header.writeUInt16LE(name.length, 26);
    local.push(header, name, compressed);

    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(0x0314, 4);
    header.copy(record, 6, 4, 28);
    record.writeUInt32LE(((entry.mode ?? 0o100644) << 16) >>> 0, 38);
    record.writeUInt32LE(offset, 42);
    central.push(record, name);
    offset += header.length + name.length + compressed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

function nbtString(value: string): Buffer {
  const bytes = Buffer.from(value);
  const size = Buffer.alloc(2);
  size.writeUInt16BE(bytes.length);
  return Buffer.concat([size, bytes]);
}

function namedTag(type: number, name: string, payload: Buffer): Buffer {
  return Buffer.concat([Buffer.from([type]), nbtString(name), payload]);
}

function levelDat(name = 'Testwelt'): Buffer {
  const data = namedTag(10, 'Data', Buffer.concat([
    namedTag(8, 'LevelName', nbtString(name)), Buffer.from([0]),
  ]));
  return gzipSync(namedTag(10, '', Buffer.concat([data, Buffer.from([0])])));
}

let dir: string;
let archive: string;
let dest: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-world-zip-'));
  archive = path.join(dir, 'world.zip');
  dest = path.join(dir, 'world');
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

async function writeZip(entries: ZipEntry[]): Promise<void> {
  await fs.writeFile(archive, zip(entries));
}

async function expectAbsent(target = dest): Promise<void> {
  await expect(fs.lstat(target)).rejects.toMatchObject({ code: 'ENOENT' });
}

describe('Minecraft-Welt aus ZIP', () => {
  it('verwendet die vorgegebenen Standardgrenzen', () => {
    expect(DEFAULT_WORLD_LIMITS).toEqual({ maxEntries: 200_000, maxTotalBytes: 16 * 1024 ** 3 });
  });

  it('entpackt eine Welt an der Wurzel und überspringt session.lock', async () => {
    const level = levelDat();
    await writeZip([
      { name: 'level.dat', data: level },
      { name: 'region/', mode: 0o40755 },
      { name: 'region/r.0.0.mca', data: 'Region', method: 8 },
      { name: 'empty/' },
      { name: 'empty-file' },
      { name: 'session.lock', data: 'gesperrt' },
    ]);
    expect(await extractWorld(archive, dest)).toEqual({ levelName: 'Testwelt', bytes: level.length + 6 });
    expect(await fs.readFile(path.join(dest, 'level.dat'))).toEqual(level);
    expect(await fs.readFile(path.join(dest, 'region/r.0.0.mca'), 'utf8')).toBe('Region');
    expect((await fs.stat(path.join(dest, 'empty'))).isDirectory()).toBe(true);
    expect((await fs.stat(path.join(dest, 'empty-file'))).size).toBe(0);
    await expectAbsent(path.join(dest, 'session.lock'));
  });

  it('entfernt den Welt-Unterordner und ignoriert benachbarte Dateien', async () => {
    await writeZip([
      { name: 'My World/' },
      { name: 'My World/level.dat', data: 'kein NBT' },
      { name: 'My World/data/map.dat', data: 'Karte' },
      { name: 'My World/session.lock', data: 'gesperrt' },
      { name: 'My World extra/other.txt', data: 'außerhalb' },
      { name: 'readme.txt', data: 'außerhalb' },
    ]);
    expect(await extractWorld(archive, dest)).toEqual({ levelName: null, bytes: 13 });
    expect((await fs.readdir(dest)).sort()).toEqual(['data', 'level.dat']);
    expect(await fs.readFile(path.join(dest, 'data/map.dat'), 'utf8')).toBe('Karte');
  });

  it('wählt das flachste level.dat auch bei umgekehrter Reihenfolge', async () => {
    await writeZip([
      { name: 'deep/nested/level.dat', data: levelDat('Tief') },
      { name: 'shallow/level.dat', data: levelDat('Flach') },
      { name: 'level.dat', data: levelDat('Wurzel') },
    ]);
    expect((await extractWorld(archive, dest)).levelName).toBe('Wurzel');
  });

  it('ignoriert __MACOSX bei Wurzelsuche und Extraktion', async () => {
    await writeZip([
      { name: '__MACOSX/level.dat', data: levelDat('Falsch') },
      { name: '__MACOSX/._world', data: 'Metadaten' },
      { name: 'World/level.dat', data: levelDat() },
    ]);
    expect((await extractWorld(archive, dest)).levelName).toBe('Testwelt');
    expect(await fs.readdir(dest)).toEqual(['level.dat']);
  });

  it('extrahiert auch bei einer Welt an der Wurzel keine __MACOSX-Dateien', async () => {
    await writeZip([{ name: 'level.dat' }, { name: '__MACOSX/._level.dat', data: 'Metadaten' }]);
    expect(await extractWorld(archive, dest)).toEqual({ levelName: null, bytes: 0 });
    expect(await fs.readdir(dest)).toEqual(['level.dat']);
  });

  it.each(['readme.txt', '__MACOSX/level.dat'])('weist ein Archiv ohne Welt zurück: %s', async (name) => {
    await writeZip([{ name }]);
    await expect(extractWorld(archive, dest)).rejects.toThrow(
      'In der ZIP-Datei ist keine Minecraft-Welt (level.dat fehlt).',
    );
    await expectAbsent();
  });

  it.each(['levelname.txt', 'Bedrock/db/', 'Bedrock/db/CURRENT'])(
    'erkennt eine Bedrock-Welt anhand von %s', async (name) => {
      await writeZip([{ name }]);
      await expect(extractWorld(archive, dest)).rejects.toThrow(
        'Das ist eine Bedrock-Welt. Der Server braucht eine Java-Welt.',
      );
      await expectAbsent();
    },
  );

  it('bevorzugt eine Java-Welt trotz Bedrock-Merkmalen', async () => {
    await writeZip([{ name: 'db/' }, { name: 'levelname.txt' }, { name: 'level.dat', data: levelDat() }]);
    expect((await extractWorld(archive, dest)).levelName).toBe('Testwelt');
  });

  it.each(['../escape', 'World/../../escape', 'World\\..\\escape', '/absolute', '\\absolute',
    'C:/escape', 'World/C:escape', 'bad\0name'])(
    'weist einen unsicheren Pfad vor dem Schreiben zurück: %s', async (name) => {
      await writeZip([{ name: 'World/level.dat' }, { name, data: 'gefährlich' }]);
      await expect(extractWorld(archive, dest)).rejects.toBeInstanceOf(WorldZipError);
      await expectAbsent();
      await expectAbsent(path.join(dir, 'escape'));
    },
  );

  it('normalisiert erlaubte Backslashes', async () => {
    await writeZip([{ name: 'World\\level.dat' }, { name: 'World\\region\\chunk', data: 'abc' }]);
    expect(await extractWorld(archive, dest)).toEqual({ levelName: null, bytes: 3 });
    expect(await fs.readFile(path.join(dest, 'region/chunk'), 'utf8')).toBe('abc');
  });

  it('weist symbolische Verknüpfungen auch außerhalb der Welt zurück', async () => {
    await writeZip([{ name: 'World/level.dat' }, { name: 'link', data: '../outside', mode: 0o120777 }]);
    await expect(extractWorld(archive, dest)).rejects.toThrow(/symbolische Verknüpfung/);
    await expectAbsent();
  });

  it('weist verschlüsselte Einträge zurück', async () => {
    await writeZip([{ name: 'level.dat', flags: 1, method: 8 }]);
    await expect(extractWorld(archive, dest)).rejects.toThrow(/Verschlüsselte/);
    await expectAbsent();
  });

  it('begrenzt die Eintragszahl', async () => {
    await writeZip([{ name: 'level.dat' }, { name: 'region/' }, { name: 'region/chunk' }]);
    await expect(extractWorld(archive, dest, { maxEntries: 2, maxTotalBytes: 100 }))
      .rejects.toThrow(/zu viele Einträge/);
    await expectAbsent();
  });

  it('begrenzt Ordnerzahl und Tiefe, auch bei leeren Einträgen', async () => {
    await writeZip([{ name: 'level.dat' }, { name: 'a/b/c/' }, { name: 'x/y/' }]);
    await expect(extractWorld(archive, dest, { maxEntries: 4, maxTotalBytes: 100 }))
      .rejects.toThrow(/zu viele Ordner/);
    await expectAbsent();
    await writeZip([{ name: 'level.dat' }, { name: `${'d/'.repeat(40)}` }]);
    await expect(extractWorld(archive, dest)).rejects.toThrow(/zu tief/);
    await expectAbsent();
  });

  it('begrenzt die Summe der Größen im Verzeichnis vor dem Entpacken', async () => {
    await writeZip([{ name: 'level.dat', data: '123' }, { name: 'region/chunk', data: '456' }]);
    await expect(extractWorld(archive, dest, { maxEntries: 2, maxTotalBytes: 5 }))
      .rejects.toThrow(/zu groß/);
    await expectAbsent();
  });

  it('erlaubt genau die angegebene Eintragszahl und Bytezahl', async () => {
    await writeZip([{ name: 'level.dat', data: '123', method: 8 }, { name: 'region/chunk', data: '456' }]);
    expect(await extractWorld(archive, dest, { maxEntries: 2, maxTotalBytes: 6 }))
      .toEqual({ levelName: null, bytes: 6 });
  });

  it('vertraut keiner zu kleinen Größenangabe und entfernt Teilergebnisse', async () => {
    await writeZip([
      { name: 'level.dat', data: levelDat() },
      { name: 'region/chunk', data: Buffer.alloc(100_000), size: 1, method: 8 },
    ]);
    await expect(extractWorld(archive, dest, { maxEntries: 10, maxTotalBytes: 1000 }))
      .rejects.toBeInstanceOf(WorldZipError);
    await expectAbsent();
  });

  it('lässt ein bereits vorhandenes Ziel unverändert', async () => {
    await writeZip([{ name: 'level.dat', data: levelDat() }]);
    await fs.mkdir(dest);
    await fs.writeFile(path.join(dest, 'behalten.txt'), 'vorhanden');
    await expect(extractWorld(archive, dest)).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await fs.readFile(path.join(dest, 'behalten.txt'), 'utf8')).toBe('vorhanden');
    expect(await fs.readdir(dest)).toEqual(['behalten.txt']);
  });

  it('überschreibt keine doppelten Dateinamen und entfernt das Ziel', async () => {
    await writeZip([{ name: 'level.dat', data: 'alt' }, { name: 'level.dat', data: 'neu' }]);
    await expect(extractWorld(archive, dest)).rejects.toBeInstanceOf(WorldZipError);
    await expectAbsent();
  });

  it('meldet eine abgeschnittene ZIP-Datei verständlich', async () => {
    await fs.writeFile(archive, zip([{ name: 'level.dat' }]).subarray(0, -10));
    await expect(extractWorld(archive, dest)).rejects.toThrow('Die ZIP-Datei ist kaputt oder unvollständig.');
    await expectAbsent();
  });

  it('entfernt Teilergebnisse bei einem beschädigten lokalen Header', async () => {
    const level = levelDat();
    const data = zip([{ name: 'level.dat', data: level }, { name: 'region/chunk', data: 'abc' }]);
    data.writeUInt32LE(0, 30 + Buffer.byteLength('level.dat') + level.length);
    await fs.writeFile(archive, data);
    await expect(extractWorld(archive, dest)).rejects.toThrow('Die ZIP-Datei ist kaputt oder unvollständig.');
    await expectAbsent();
  });

  it('liest LevelName aus einer gzip-komprimierten NBT-Datei', async () => {
    const data = levelDat();
    await writeZip([{ name: 'Welt/level.dat', data, method: 8 }]);
    expect(await extractWorld(archive, dest)).toEqual({ levelName: 'Testwelt', bytes: data.length });
  });

  it.each([
    Buffer.from('unlesbar'),
    Buffer.from([10, 0, 0, 0]),
    namedTag(10, '', Buffer.concat([namedTag(8, 'Data', nbtString('falscher Typ')), Buffer.from([0])])),
    namedTag(10, '', Buffer.concat([
      namedTag(10, 'Data', Buffer.concat([
        namedTag(3, 'LevelName', Buffer.alloc(4)), Buffer.from([0]),
      ])), Buffer.from([0]),
    ])),
  ])('liefert null für fehlenden oder unlesbaren Weltnamen (%#)', async (data) => {
    await writeZip([{ name: 'level.dat', data }]);
    expect(await extractWorld(archive, dest)).toEqual({ levelName: null, bytes: data.length });
  });

  it('liest höchstens 8 MiB für den Weltnamen', async () => {
    const padding = Array.from({ length: 129 }, (_, index) =>
      namedTag(8, `padding${index}`, nbtString('x'.repeat(65535))));
    const data = namedTag(10, '', Buffer.concat([
      ...padding,
      namedTag(10, 'Data', Buffer.concat([
        namedTag(8, 'LevelName', nbtString('Zu groß')), Buffer.from([0]),
      ])), Buffer.from([0]),
    ]));
    await writeZip([{ name: 'level.dat', data, method: 8 }]);
    expect(await extractWorld(archive, dest)).toEqual({ levelName: null, bytes: data.length });
  });
});
