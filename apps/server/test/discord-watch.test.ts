import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_PER_USER, NOTIFY_GAP_MS, readWatches, shouldNotify, toggleWatch, watchersOf, watchesOf } from '../src/discord/watch.ts';
import { joinDmEmbed, watchEmbed } from '../src/discord/commands.ts';

const U1 = '111111111111111111';
const U2 = '222222222222222222';
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-watch-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('Bescheid sagen', () => {
  it('schaltet Spieler an und aus, ohne auf Groß- und Kleinschreibung zu achten', async () => {
    expect(await toggleWatch(dir, U1, 'Alex')).toBe('added');
    expect(await toggleWatch(dir, U2, 'alex')).toBe('added');
    expect((await watchersOf(dir, 'ALEX')).sort()).toEqual([U1, U2]);
    expect(await toggleWatch(dir, U1, 'ALEX')).toBe('removed');
    expect(await watchesOf(dir, U1)).toEqual([]);
    expect(await watchersOf(dir, 'Alex')).toEqual([U2]);
  });
  it('höchstens 10 pro Nutzer', async () => {
    for (let i = 0; i < MAX_PER_USER; i++) expect(await toggleWatch(dir, U1, `P${i}`)).toBe('added');
    expect(await toggleWatch(dir, U1, 'Zuviel')).toBe('full');
  });
  it('lehnt komische IDs und Namen ab und übersteht kaputte Dateien', async () => {
    await expect(toggleWatch(dir, 'abc', 'Alex')).rejects.toThrow();
    await expect(toggleWatch(dir, U1, 'a b')).rejects.toThrow();
    fs.writeFileSync(path.join(dir, 'mainframe-discord-watch.json'), JSON.stringify({ [U1]: ['Alex', '../x', 5], nope: ['Alex'] }));
    expect(await readWatches(dir)).toEqual({ [U1]: ['Alex'] });
    fs.writeFileSync(path.join(dir, 'mainframe-discord-watch.json'), '{kaputt');
    expect(await readWatches(dir)).toEqual({});
  });
  it('schreibt nicht öfter als alle 10 Minuten', () => {
    const last = new Map<string, number>();
    expect(shouldNotify(last, U1, 'Alex', 0)).toBe(true);
    expect(shouldNotify(last, U1, 'alex', NOTIFY_GAP_MS - 1)).toBe(false);
    expect(shouldNotify(last, U2, 'Alex', 1)).toBe(true);
    expect(shouldNotify(last, U1, 'Alex', NOTIFY_GAP_MS)).toBe(true);
  });
  it('Antworten: Unterstriche bleiben Unterstriche, Direktnachricht mit Kopf', () => {
    expect(watchEmbed({ kind: 'added', player: 'Bob_der_Baumeister' }).description).toContain('Bob\_der\_Baumeister');
    expect(watchEmbed({ kind: 'list', players: [] }).description).toContain('Noch bei niemandem');
    const dm = joinDmEmbed('Alex', undefined, '');
    expect(dm.author?.name).toBe('Alex ist jetzt online');
    expect(dm.author?.icon_url).toContain('mc-heads.net');
    expect(dm.description).toContain('dem Minecraft-Server');
  });
});
