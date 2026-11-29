import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseEntityData, chatFromLog, isIp, readChat } from '../src/minecraft/player-info.ts';
import { actionCommands, commandFailed, createSkinCache, isPlayerName, isUuid, parseListUuids, parsePlayerFile, summarizeStats } from '../src/minecraft/players.ts';

const STEVE = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
const ALEX = '853c80ef-3c37-49fd-aa49-938b674adae6';

describe('Spieler-Hilfen', () => {
  it('prüft Namen und UUIDs', () => {
    expect(isPlayerName('Steve_01')).toBe(true);
    expect(isPlayerName('a')).toBe(true);
    expect(isPlayerName('')).toBe(false);
    expect(isPlayerName('zu_lang_fuer_minecraft')).toBe(false);
    expect(isPlayerName('Steve; op @a')).toBe(false);
    expect(isUuid(STEVE)).toBe(true);
    expect(isUuid('../../etc/passwd')).toBe(false);
  });

  it('liest „list uuids“', () => {
    expect(parseListUuids(`There are 2 of a max of 20 players online: Steve (${STEVE}), Alex (${ALEX})`)).toEqual([
      { name: 'Steve', uuid: STEVE },
      { name: 'Alex', uuid: ALEX },
    ]);
    expect(parseListUuids('There are 0 of a max of 20 players online: ')).toEqual([]);
    expect(parseListUuids('Unknown command')).toEqual([]);
    // Bedrock-Spieler (Floodgate-Präfix) dürfen nicht zu einem Java-Namen werden.
    expect(parseListUuids(`There are 2 of a max of 20 players online: .Steve (${ALEX}), Steve (${STEVE})`)).toEqual([{ name: 'Steve', uuid: STEVE }]);
  });

  it('liest usercache, ops & Co. und überspringt Kaputtes', () => {
    const json = JSON.stringify([{ name: 'Steve', uuid: STEVE }, { name: 'bad name!', uuid: ALEX }, { uuid: ALEX }, 'x']);
    expect(parsePlayerFile(json)).toEqual([{ name: 'Steve', uuid: STEVE }]);
    expect(parsePlayerFile('kein json')).toEqual([]);
    expect(parsePlayerFile('{}')).toEqual([]);
  });

  it('fasst Statistiken zusammen', () => {
    const raw = JSON.stringify({
      stats: {
        'minecraft:custom': {
          'minecraft:play_time': 72000,
          'minecraft:deaths': 3,
          'minecraft:mob_kills': 41,
          'minecraft:player_kills': 1,
          'minecraft:jump': 900,
          'minecraft:walk_one_cm': 150000,
          'minecraft:sprint_one_cm': 50000,
          'minecraft:leave_game': 4,
        },
        'minecraft:mined': { 'minecraft:stone': 100, 'minecraft:dirt': 20 },
      },
      DataVersion: 4000,
    });
    expect(summarizeStats(raw)).toEqual({ playTimeSeconds: 3600, deaths: 3, mobKills: 41, playerKills: 1, jumps: 900, distanceKm: 2, blocksMined: 120 });
    expect(summarizeStats('{}')).toEqual({ playTimeSeconds: 0, deaths: 0, mobKills: 0, playerKills: 0, jumps: 0, distanceKm: 0, blocksMined: 0 });
    expect(summarizeStats('kaputt')).toBeNull();
    expect(summarizeStats(JSON.stringify({ stats: { 'minecraft:custom': { 'minecraft:play_one_minute': 72000 } } }))?.playTimeSeconds).toBe(3600);
  });

  it('erkennt fehlgeschlagene Befehle', () => {
    expect(commandFailed('No player was found')).toBe(true);
    expect(commandFailed('Nothing changed. The player is already an operator')).toBe(true);
    expect(commandFailed('Made Steve a server operator')).toBe(false);
    expect(commandFailed('Teleported Steve to Alex')).toBe(false);
  });

  it('baut feste Befehle aus Aktionen', () => {
    expect(actionCommands('op', 'Steve')).toEqual(['op Steve']);
    expect(actionCommands('kick', 'Steve')).toEqual(['kick Steve Von Mainframe gekickt']);
    expect(actionCommands('ban', 'Steve')).toEqual(['ban Steve Von Mainframe gebannt']);
    expect(actionCommands('pardon', 'Steve')).toEqual(['pardon Steve']);
    expect(actionCommands('whitelist-add', 'Steve')).toEqual(['whitelist add Steve']);
    expect(actionCommands('lightning', 'Steve')).toEqual(['execute at Steve run summon minecraft:lightning_bolt ~ ~ ~']);
    expect(actionCommands('creeper', 'Steve')).toEqual(['execute as Steve at @s run playsound minecraft:entity.creeper.primed hostile @s ^ ^ ^-1.5 1 1']);
    expect(actionCommands('levitate', 'Steve')).toEqual(['effect give Steve minecraft:levitation 3 1 true']);
    expect(actionCommands('tp', 'Steve', 'Alex')).toEqual(['tp Steve Alex']);
    expect(() => actionCommands('tp', 'Steve')).toThrow();
    expect(() => actionCommands('tp', 'Steve', 'Steve')).toThrow();
    expect(() => actionCommands('op', 'Steve @a')).toThrow();
    expect(() => actionCommands('stop' as never, 'Steve')).toThrow();
  });

  it('baut Spielmodus, Heilen, IP-Bann und Nachrichten sicher', () => {
    expect(actionCommands('survival', 'Steve')).toEqual(['gamemode survival Steve']);
    expect(actionCommands('spectator', 'Steve')).toEqual(['gamemode spectator Steve']);
    expect(actionCommands('heal', 'Steve')).toEqual(['effect give Steve minecraft:instant_health 1 10 true']);
    expect(actionCommands('feed', 'Steve')).toEqual(['effect give Steve minecraft:saturation 1 20 true']);
    expect(actionCommands('ban-ip', 'Steve')).toEqual(['ban-ip Steve Von Mainframe gebannt']);
    const [msg] = actionCommands('message', 'Steve', 'Hi "x"' + String.fromCharCode(10) + '/op @a');
    expect(msg!.startsWith('tellraw Steve [')).toBe(true);
    const json = JSON.parse(msg!.slice('tellraw Steve '.length)) as { text: string }[];
    expect(json[1]!.text).toBe('Hi "x" /op @a');
    expect(() => actionCommands('message', 'Steve', '')).toThrow();
    expect(() => actionCommands('message', 'Steve', 'x'.repeat(257))).toThrow();
  });
});

describe('Skin-Cache', () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
  const textures = (url: string) => Buffer.from(JSON.stringify({ textures: { SKIN: { url } } })).toString('base64');
  const fake = (skinUrl: string) => {
    const calls: string[] = [];
    const f = (async (u: string | URL) => {
      const s = String(u);
      calls.push(s);
      if (s.startsWith('https://api.mojang.com/')) return Response.json({ id: '069a79f444e94726a5befca90e38aaf5' });
      if (s.startsWith('https://sessionserver.mojang.com/')) return Response.json({ properties: [{ name: 'textures', value: textures(skinUrl) }] });
      return new Response(PNG);
    }) as typeof fetch;
    return { f, calls };
  };

  it('holt den Skin einmal und merkt ihn sich', async () => {
    const { f, calls } = fake('http://textures.minecraft.net/texture/abc123');
    const get = createSkinCache(f, 'test');
    expect(await get(STEVE)).toEqual(PNG);
    expect(await get(STEVE.toUpperCase())).toEqual(PNG);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toBe('https://sessionserver.mojang.com/session/minecraft/profile/069a79f444e94726a5befca90e38aaf5');
    expect(calls[1]).toBe('https://textures.minecraft.net/texture/abc123');
  });

  it('fragt für Offline-Spieler (UUID v3) gar nicht erst', async () => {
    const { f, calls } = fake('http://textures.minecraft.net/texture/abc123');
    expect(await createSkinCache(f, 'test')('5627dd98-e6be-3c21-b8a8-e92344183641')).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('lädt nichts von fremden Adressen', async () => {
    const { f, calls } = fake('https://evil.example/texture/abc');
    expect(await createSkinCache(f, 'test')(STEVE)).toBeNull();
    expect(calls).toHaveLength(1);
  });
});

describe('Spieler-Infos', () => {
  it('liest RCON-Antworten von „data get entity“', () => {
    expect(parseEntityData('Steve has the following entity data: 20.0f')).toBe(20);
    expect(parseEntityData('Steve has the following entity data: 3')).toBe(3);
    expect(parseEntityData('Steve has the following entity data: 1.5E-4f')).toBe(0.00015);
    expect(parseEntityData('Steve has the following entity data: "minecraft:overworld"')).toBe('minecraft:overworld');
    expect(parseEntityData('No entity was found')).toBeNull();
    expect(parseEntityData(null)).toBeNull();
  });

  it('findet Chat eines Spielers, auch Paper und [Not Secure]', () => {
    const log = [
      '[10:00:00] [Server thread/INFO]: <Steve> eins',
      '[10:00:01 INFO]: <steve> zwei',
      '[10:00:02] [Server thread/INFO]: [Not Secure] <Steve> drei',
      '[10:00:03] [Server thread/INFO]: <Alex> nicht',
      '[10:00:04] [Server thread/INFO]: Steve joined the game',
    ].join(String.fromCharCode(10));
    expect(chatFromLog(log, 'Steve', null).map((l) => l.text)).toEqual(['eins', 'zwei', 'drei']);
    expect(chatFromLog(log, 'Steve', '2026-11-28')[0]!.at).not.toBeNull();
  });

  it('prüft IP-Adressen', () => {
    expect(isIp('192.168.1.50')).toBe(true);
    expect(isIp('2001:db8::1')).toBe(true);
    expect(isIp('999.1.1.1')).toBe(false);
    expect(isIp('1.2.3.4; op')).toBe(false);
  });
});

describe('Chat aus den Logs', () => {
  it('schafft sehr viele Zeilen und behält nur die letzten', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-chat-'));
    fs.mkdirSync(path.join(dir, 'logs'));
    const many = Array.from({ length: 150_000 }, (_, i) => `[10:00:00] [Server thread/INFO]: <Steve> m${i}`).join(String.fromCharCode(10));
    fs.writeFileSync(path.join(dir, 'logs', 'latest.log'), many);
    const lines = await readChat(dir, 'Steve', 100);
    expect(lines).toHaveLength(100);
    expect(lines.at(-1)!.text).toBe('m149999');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('folgt keinem verlinkten logs-Ordner', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-chat-'));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-out-'));
    fs.writeFileSync(path.join(outside, 'latest.log'), '[10:00:00] [Server thread/INFO]: <Steve> geheim');
    fs.symlinkSync(outside, path.join(dir, 'logs'), 'junction');
    await expect(readChat(dir, 'Steve')).rejects.toThrow();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });
});
