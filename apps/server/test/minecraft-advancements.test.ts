import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fallbackTitle, germanTitles, kindOf, parseAdvancementFile, readAdvancements } from '../src/minecraft/advancements.ts';

const STEVE = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
let dir = '';
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mf-adv-')); });
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

const file = JSON.stringify({
  'minecraft:story/mine_diamond': { criteria: { diamond: '2026-11-29 20:00:00 +0100' }, done: true },
  'minecraft:adventure/adventuring_time': { criteria: { 'minecraft:beach': '2026-11-28 19:13:38 +0100' }, done: false },
  'minecraft:nether/all_effects': { criteria: { a: '2026-11-29 10:00:00 +0100', b: '2026-11-29 21:30:00 +0100' }, done: true },
  'minecraft:recipes/misc/torch': { criteria: { x: '2026-11-29 10:00:00 +0100' }, done: true },
  'minecraft:story/root': { criteria: { x: '2026-11-28 10:00:00 +0100' }, done: true },
  DataVersion: 5023,
});

describe('Erfolge', () => {
  it('liest geschaffte Erfolge mit der Zeit des letzten Teils, ohne Rezepte', () => {
    expect(parseAdvancementFile(file)).toEqual([
      { id: 'story/mine_diamond', at: Date.UTC(2026, 10, 29, 19, 0, 0) },
      { id: 'nether/all_effects', at: Date.UTC(2026, 10, 29, 20, 30, 0) },
      { id: 'story/root', at: Date.UTC(2026, 10, 28, 9, 0, 0) },
    ]);
    expect(parseAdvancementFile('kaputt')).toEqual([]);
  });

  it('kennt die Art und hat einen Ersatznamen', () => {
    expect(kindOf('nether/all_effects')).toBe('challenge');
    expect(kindOf('end/kill_dragon')).toBe('goal');
    expect(kindOf('story/mine_diamond')).toBe('task');
    expect(fallbackTitle('story/mine_diamond')).toBe('Mine diamond');
  });

  it('sammelt alle Spieler, neueste zuerst, ohne Wurzeln', async () => {
    const adv = path.join(dir, 'world', 'players', 'advancements');
    await fs.mkdir(adv, { recursive: true });
    await fs.writeFile(path.join(adv, `${STEVE}.json`), file);
    await fs.writeFile(path.join(adv, 'kaputt.json'), file);
    const list = await readAdvancements(path.join(dir, 'world'), new Map([[STEVE, 'Steve']]), { 'story/mine_diamond': 'Diamanten!' });
    expect(list.map((a) => [a.player, a.title, a.kind])).toEqual([
      ['Steve', 'All effects', 'challenge'],
      ['Steve', 'Diamanten!', 'task'],
    ]);
  });

  it('holt die deutschen Namen einmal und merkt sie sich', async () => {
    const hash = 'a'.repeat(40);
    const fetchImpl = vi.fn(async (url: string) => {
      const body = url.includes('version_manifest') ? { latest: { release: '26.1' }, versions: [{ id: '26.1', url: 'https://piston-meta.mojang.com/v/26.1.json' }] }
        : url.endsWith('26.1.json') ? { assetIndex: { url: 'https://piston-meta.mojang.com/i/30.json' } }
        : url.endsWith('30.json') ? { objects: { 'minecraft/lang/de_de.json': { hash } } }
        : { 'advancements.story.mine_diamond.title': 'Diamanten!', 'advancements.story.mine_diamond.description': 'x', 'block.minecraft.stone': 'Stein' };
      return new Response(JSON.stringify(body));
    }) as unknown as typeof fetch;
    expect(await germanTitles(dir, '26.1', fetchImpl)).toEqual({ 'story/mine_diamond': 'Diamanten!' });
    expect(await germanTitles(dir, '26.1', fetchImpl)).toEqual({ 'story/mine_diamond': 'Diamanten!' });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    const offline = vi.fn(async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    expect(await germanTitles(dir, '26.2', offline)).toEqual({});
  });
});
