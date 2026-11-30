import fs from 'node:fs/promises';
import path from 'node:path';
import type { MinecraftPlayer, MinecraftPlayerAction, MinecraftPlayerStats } from '@mainframe/shared';
import { MainframeError } from '../errors.ts';
import { readRegular } from './files.ts';

const NAME = /^[A-Za-z0-9_]{1,16}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_JSON = 4 * 1024 * 1024;

export const isPlayerName = (s: unknown): s is string => typeof s === 'string' && NAME.test(s);
export const isUuid = (s: unknown): s is string => typeof s === 'string' && UUID.test(s);

interface NamedUuid { name: string; uuid: string }

/** „There are 2 of a max of 20 players online: Steve (uuid), Alex (uuid)“ → Namen mit UUID.
 * Jeder Eintrag muss ganz passen: „.Steve“ (Bedrock) darf nicht zu „Steve“ werden. */
export function parseListUuids(out: string): NamedUuid[] {
  const colon = out.indexOf(':');
  if (colon < 0) return [];
  const rest = out.slice(colon + 1).trim();
  if (!rest) return [];
  return rest.split(', ').flatMap((entry) => {
    const m = /^(\S+) \(([0-9a-f-]{36})\)$/i.exec(entry.trim());
    return m && isPlayerName(m[1]) && isUuid(m[2]) ? [{ name: m[1], uuid: m[2].toLowerCase() }] : [];
  });
}

/** Zeigt die Antwort von Minecraft, dass der Befehl nicht ging? */
export function commandFailed(out: string): boolean {
  return /no player was found|unknown or incomplete command|incorrect argument|could not|does not exist|nothing changed|is not (?:banned|whitelisted|an operator)|^error/im.test(out);
}

/** usercache.json, ops.json, whitelist.json, banned-players.json: Liste mit name/uuid. Kaputtes fällt raus. */
export function parsePlayerFile(text: string): NamedUuid[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  return data.flatMap((e) => {
    if (!e || typeof e !== 'object') return [];
    const { name, uuid } = e as Record<string, unknown>;
    return isPlayerName(name) && isUuid(uuid) ? [{ name, uuid: uuid.toLowerCase() }] : [];
  });
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Statistik-Datei eines Spielers in wenige Zahlen. null, wenn die Datei kaputt ist. */
export function summarizeStats(text: string): MinecraftPlayerStats | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const stats = ((data as Record<string, unknown>).stats ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const custom = stats['minecraft:custom'] ?? {};
  const c = (k: string) => num(custom[`minecraft:${k}`]);
  const cm = Object.entries(custom).reduce((s, [k, v]) => (k.endsWith('_one_cm') ? s + num(v) : s), 0);
  const mined = Object.values(stats['minecraft:mined'] ?? {}).reduce<number>((s, v) => s + num(v), 0);
  return {
    // Vor 1.17 hieß die Spielzeit play_one_minute (ebenfalls in Ticks).
    playTimeSeconds: Math.round((c('play_time') || c('play_one_minute')) / 20),
    deaths: c('deaths'),
    mobKills: c('mob_kills'),
    playerKills: c('player_kills'),
    jumps: c('jump'),
    distanceKm: Math.round(cm / 1000) / 100,
    blocksMined: mined,
  };
}

export const PLAYER_ACTIONS: readonly MinecraftPlayerAction[] = [
  'op', 'deop', 'whitelist-add', 'whitelist-remove', 'kick', 'ban', 'pardon', 'ban-ip',
  'survival', 'creative', 'adventure', 'spectator', 'heal', 'feed', 'message',
  'lightning', 'creeper', 'ghast', 'levitate', 'tp',
];

/** Aktionen, die auch gehen, wenn der Spieler gerade nicht da ist. */
export const OFFLINE_ACTIONS: readonly MinecraftPlayerAction[] = ['op', 'deop', 'whitelist-add', 'whitelist-remove', 'ban', 'pardon'];

/** Nachricht an einen Spieler: eine Zeile, ohne Steuerzeichen, höchstens 256 Zeichen. */
export function cleanMessage(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const t = text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim();
  return t && t.length <= 256 ? t : null;
}

/** Feste Befehle je Aktion. Der Client schickt nie selbst einen Befehl. */
export function actionCommands(action: MinecraftPlayerAction, name: string, target?: string): string[] {
  if (!isPlayerName(name)) throw new MainframeError('invalid_input', 'Ungültiger Spielername.', 400);
  switch (action) {
    case 'ban-ip': return [`ban-ip ${name} Von Mainframe gebannt`];
    case 'survival':
    case 'creative':
    case 'adventure':
    case 'spectator':
      return [`gamemode ${action} ${name}`];
    case 'heal': return [`effect give ${name} minecraft:instant_health 1 10 true`];
    case 'feed': return [`effect give ${name} minecraft:saturation 1 20 true`];
    case 'message': {
      const text = cleanMessage(target);
      if (!text) throw new MainframeError('invalid_input', 'Die Nachricht ist leer oder länger als 256 Zeichen.', 400);
      // JSON-Text: der Inhalt bleibt Text, egal was drinsteht.
      return [`tellraw ${name} ${JSON.stringify([{ text: '[Mainframe] ', color: 'gold' }, { text, color: 'white' }])}`];
    }
    case 'op': return [`op ${name}`];
    case 'deop': return [`deop ${name}`];
    case 'whitelist-add': return [`whitelist add ${name}`];
    case 'whitelist-remove': return [`whitelist remove ${name}`];
    case 'kick': return [`kick ${name} Von Mainframe gekickt`];
    case 'ban': return [`ban ${name} Von Mainframe gebannt`];
    case 'pardon': return [`pardon ${name}`];
    case 'lightning': return [`execute at ${name} run summon minecraft:lightning_bolt ~ ~ ~`];
    case 'creeper': return [`execute as ${name} at @s run playsound minecraft:entity.creeper.primed hostile @s ^ ^ ^-1.5 1 1`];
    case 'ghast': return [`execute as ${name} at @s run playsound minecraft:entity.ghast.scream hostile @s ~ ~ ~ 1 1`];
    case 'levitate': return [`effect give ${name} minecraft:levitation 3 1 true`];
    case 'tp':
      if (!isPlayerName(target) || target.toLowerCase() === name.toLowerCase()) {
        throw new MainframeError('invalid_input', 'Wähle einen anderen Spieler als Ziel.', 400);
      }
      return [`tp ${name} ${target}`];
    default:
      throw new MainframeError('invalid_input', 'Unbekannte Aktion.', 400);
  }
}

async function readList(dataDir: string, file: string): Promise<NamedUuid[]> {
  const buf = await readRegular(path.join(dataDir, file), MAX_JSON).catch(() => null);
  return buf ? parsePlayerFile(buf.toString('utf8')) : [];
}

async function mtime(file: string): Promise<string | null> {
  const st = await fs.lstat(file).catch(() => null);
  return st?.isFile() ? st.mtime.toISOString() : null;
}

/** Alle bekannten Spieler aus den Server-Dateien, ergänzt um die, die gerade online sind. */
export async function listPlayers(dataDir: string, level: string, online: NamedUuid[] | null): Promise<MinecraftPlayer[]> {
  const [cache, ops, white, banned] = await Promise.all(
    ['usercache.json', 'ops.json', 'whitelist.json', 'banned-players.json'].map((f) => readList(dataDir, f)),
  );
  const byUuid = new Map<string, MinecraftPlayer>();
  const add = (p: NamedUuid) => {
    if (!byUuid.has(p.uuid)) byUuid.set(p.uuid, { name: p.name, uuid: p.uuid, online: false, op: false, whitelisted: false, banned: false, lastSeen: null });
    return byUuid.get(p.uuid)!;
  };
  for (const p of [...cache, ...ops, ...white, ...banned]) add(p);
  for (const p of ops) add(p).op = true;
  for (const p of white) add(p).whitelisted = true;
  for (const p of banned) add(p).banned = true;
  for (const p of online ?? []) {
    const e = add(p);
    e.online = true;
    e.name = p.name;
  }
  const data = await playerDir(dataDir, level, 'data');
  await Promise.all([...byUuid.values()].map(async (p) => {
    p.lastSeen = await mtime(path.join(dataDir, level, ...data, `${p.uuid}.dat`));
  }));
  return [...byUuid.values()].sort((a, b) => Number(b.online) - Number(a.online) || (b.lastSeen ?? '').localeCompare(a.lastSeen ?? '') || a.name.localeCompare(b.name));
}

/** level-name aus server.properties. Der Name landet in einem Pfad: Leerzeichen gehen, Pfadtrenner und „..“ nicht. */
export function safeLevelName(level: string | undefined): string {
  const name = level || 'world';
  if (/[\/\\\0]/.test(name) || name === '.' || name === '..') {
    throw new MainframeError('invalid_input', 'Der Weltname in server.properties ist ungewöhnlich, so lese ich da nichts.', 400);
  }
  return name;
}

const MAX_STAT_FILES = 500;

/**
 * Wo die Spielerdaten liegen: ab Minecraft 26 unter players/stats und players/data,
 * vorher direkt stats und playerdata in der Welt.
 */
const PLAYER_DIRS = { stats: [['players', 'stats'], ['stats']], data: [['players', 'data'], ['playerdata']] } as const;

/** Der Unterordner (als Teile), den diese Welt wirklich benutzt; sonst der neue. */
export async function playerDir(dataDir: string, level: string, kind: keyof typeof PLAYER_DIRS): Promise<string[]> {
  for (const parts of PLAYER_DIRS[kind]) {
    if ((await fs.lstat(path.join(dataDir, level, ...parts)).catch(() => null))?.isDirectory()) return [...parts];
  }
  return [...PLAYER_DIRS[kind][0]];
}

/** Statistik aller Spieler, die schon mal da waren (für Bestenlisten). Höchstens 500 Dateien. */
export async function readAllStats(dataDir: string, level: string): Promise<{ name: string; uuid: string; stats: MinecraftPlayerStats }[]> {
  const dir = path.join(dataDir, level, ...(await playerDir(dataDir, level, 'stats')));
  const files = (await fs.readdir(dir).catch(() => [] as string[]))
    .filter((f) => f.endsWith('.json') && isUuid(f.slice(0, -5)))
    .slice(0, MAX_STAT_FILES);
  const names = new Map((await listPlayers(dataDir, level, null)).map((p) => [p.uuid, p.name]));
  const out = await Promise.all(files.map(async (f) => {
    const uuid = f.slice(0, -5).toLowerCase();
    const name = names.get(uuid);
    if (!name) return null;
    const stats = await readStats(dataDir, level, uuid).catch(() => null);
    return stats ? { name, uuid, stats } : null;
  }));
  return out.filter((x) => x !== null);
}

export async function readStats(dataDir: string, level: string, uuid: string): Promise<MinecraftPlayerStats | null> {
  if (!isUuid(uuid)) throw new MainframeError('invalid_input', 'Ungültige Spieler-ID.', 400);
  const buf = await readRegular(path.join(dataDir, level, ...(await playerDir(dataDir, level, 'stats')), `${uuid.toLowerCase()}.json`), MAX_JSON);
  return buf ? summarizeStats(buf.toString('utf8')) : null;
}

const SKIN_TTL = 6 * 60 * 60 * 1000;
const MAX_SKIN = 64 * 1024;
const MAX_CACHE = 200;

/** Skins bei Mojang holen und im Speicher halten. Nur echte Java-Konten (UUID Version 4):
 * Offline-Spieler (Version 3) hätten sonst den Skin eines Fremden mit gleichem Namen. */
export function createSkinCache(fetchImpl: typeof fetch, userAgent: string) {
  const cache = new Map<string, { at: number; png: Buffer | null }>();
  const get = async (url: string, accept: string) => {
    const res = await fetchImpl(url, { headers: { 'user-agent': userAgent, accept }, signal: AbortSignal.timeout(5000) });
    return res.ok ? res : null;
  };
  const load = async (uuid: string): Promise<Buffer | null> => {
    const sess = await get(`https://sessionserver.mojang.com/session/minecraft/profile/${uuid.replace(/-/g, '')}`, 'application/json');
    const props = sess ? ((await sess.json()) as { properties?: { name?: string; value?: string }[] }).properties : null;
    const tex = props?.find((p) => p.name === 'textures')?.value;
    if (!tex) return null;
    const url = (JSON.parse(Buffer.from(tex, 'base64').toString('utf8')) as { textures?: { SKIN?: { url?: unknown } } }).textures?.SKIN?.url;
    if (typeof url !== 'string' || !/^https?:\/\/textures\.minecraft\.net\/texture\/[0-9a-f]+$/i.test(url)) return null;
    const img = await get(url.replace(/^http:/, 'https:'), 'image/png');
    if (!img) return null;
    const buf = Buffer.from(await img.arrayBuffer());
    const isPng = buf.length > 8 && buf.length <= MAX_SKIN && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    return isPng ? buf : null;
  };
  return async (uuid: string): Promise<Buffer | null> => {
    if (!isUuid(uuid)) throw new MainframeError('invalid_input', 'Ungültige Spieler-ID.', 400);
    const key = uuid.toLowerCase();
    if (key[14] !== '4') return null;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < SKIN_TTL) return hit.png;
    const png = await load(key).catch(() => null);
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
    cache.set(key, { at: Date.now(), png });
    return png;
  };
}
