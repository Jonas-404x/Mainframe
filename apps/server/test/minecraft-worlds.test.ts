import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { atomicWrite } from '../src/minecraft/files.ts';
import { archiveWorld, freeWorldName, listWorlds, WORLD_NAME, worldSlug } from '../src/minecraft/worlds.ts';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mc-worlds-'));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

async function makeWorld(name: string) {
  for (const d of [name, `${name}_nether`, `${name}_the_end`]) {
    await fs.mkdir(path.join(dir, d), { recursive: true });
    await fs.writeFile(path.join(dir, d, 'level.dat'), 'x'.repeat(10));
  }
}

describe('Welten', () => {
  it('legt die aktuelle Welt beiseite, ohne etwas zu löschen', async () => {
    await makeWorld('world');
    const name = await archiveWorld(dir, 'world', new Date(2026, 10, 28, 9, 5));
    expect(name).toBe('world-alt-2026-11-28-0905');
    const left = (await fs.readdir(dir)).sort();
    expect(left).toEqual(['world-alt-2026-11-28-0905', 'world-alt-2026-11-28-0905_nether', 'world-alt-2026-11-28-0905_the_end']);
    expect(await fs.readFile(path.join(dir, 'world-alt-2026-11-28-0905_nether', 'level.dat'), 'utf8')).toBe('x'.repeat(10));
  });

  it('überschreibt keine alte Welt mit gleichem Zeitstempel', async () => {
    const when = new Date(2026, 10, 28, 9, 5);
    await makeWorld('world');
    await archiveWorld(dir, 'world', when);
    await makeWorld('world');
    expect(await archiveWorld(dir, 'world', when)).toBe('world-alt-2026-11-28-0905-2');
  });

  it('gibt null zurück, wenn es noch keine Welt gibt', async () => {
    expect(await archiveWorld(dir, 'world')).toBeNull();
  });

  it('listet aktuelle und alte Welten mit Größe', async () => {
    await makeWorld('world');
    await archiveWorld(dir, 'world', new Date(2026, 10, 28, 9, 5));
    await makeWorld('world');
    await fs.mkdir(path.join(dir, 'mods'));
    const list = await listWorlds(dir, 'world');
    expect(list.current).toEqual({ name: 'world', size: 30, label: null });
    expect(list.old).toEqual([{ name: 'world-alt-2026-11-28-0905', size: 30, label: null }]);
  });
});

describe('atomicWrite', () => {
  it('schreibt die Datei und lässt keine Hilfsdatei zurück', async () => {
    await atomicWrite(dir, 'a.txt', 'hallo');
    expect(await fs.readdir(dir)).toEqual(['a.txt']);
    expect(await fs.readFile(path.join(dir, 'a.txt'), 'utf8')).toBe('hallo');
  });

  it.skipIf(process.platform === 'win32')('verweigert einen Symlink als Ordner', async () => {
    const real = path.join(dir, 'real');
    await fs.mkdir(real);
    await fs.symlink(real, path.join(dir, 'link'));
    await expect(atomicWrite(path.join(dir, 'link'), 'a.txt', 'x')).rejects.toThrow('kein normaler Ordner');
  });
});

describe('Weltnamen', () => {
  it('macht aus dem Spielnamen einen Ordnernamen, nie mit _nether oder _the_end am Ende', () => {
    expect(worldSlug('Meine Welt!')).toBe('Meine-Welt');
    expect(worldSlug('Grüße')).toBe('Gruesse');
    expect(worldSlug('world_nether')).toBe('world-nether');
    expect(worldSlug('§§§')).toBe('welt');
  });

  it('nimmt einen freien Namen, auch Nether und End zählen', async () => {
    await fs.mkdir(path.join(dir, 'Insel_nether'));
    expect(await freeWorldName(dir, 'Insel')).toBe('Insel-2');
  });

  it('beiseitelegen lässt den Namen nicht immer länger werden', async () => {
    const long = 'a'.repeat(40);
    await fs.mkdir(path.join(dir, `${long}-alt-2026-11-01-1000`));
    const name = await archiveWorld(dir, `${long}-alt-2026-11-01-1000`, new Date(2026, 10, 28, 9, 5));
    expect(name).toBe(`${long}-alt-2026-11-28-0905`);
    expect(WORLD_NAME.test(name!)).toBe(true);
  });
});
