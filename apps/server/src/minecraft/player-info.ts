/** Mehr über einen Spieler: gebannte IPs, Chat aus den Logs, Werte per RCON. Nur lesen. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { MinecraftBannedIp, MinecraftChatLine, MinecraftGameMode, MinecraftPlayerVitals } from '@mainframe/shared';
import { assertRealParents, readInside, readRegular } from './files.ts';

const MAX_JSON = 4 * 1024 * 1024;
const MAX_LOG = 8 * 1024 * 1024;
const NL = String.fromCharCode(10);

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;
const IPV6 = /^[0-9a-f:]{2,39}$/i;
export const isIp = (s: unknown): s is string => typeof s === 'string' && (IPV4.test(s) || (s.includes(':') && IPV6.test(s)));

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null);

/** banned-ips.json lesen. Kaputtes fällt raus. */
export async function readBannedIps(dataDir: string): Promise<MinecraftBannedIp[]> {
  const buf = await readRegular(path.join(dataDir, 'banned-ips.json'), MAX_JSON).catch(() => null);
  if (!buf) return [];
  let data: unknown;
  try {
    data = JSON.parse(buf.toString('utf8'));
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  return data.flatMap((e) => {
    if (!e || typeof e !== 'object') return [];
    const r = e as Record<string, unknown>;
    return isIp(r.ip) ? [{ ip: r.ip, created: str(r.created), reason: str(r.reason) }] : [];
  });
}

// „[19:22:01] [Server thread/INFO]: <Name> Text“, auch Paper „[19:22:01 INFO]: …“ und „[Not Secure]“.
const LINE = /^\[(\d{2}):(\d{2}):(\d{2})[^\]]*\](?: \[[^\]]*\/INFO\])?: (?:\[Not Secure\] )?<([.]?[A-Za-z0-9_]{1,16})> (.+)$/;

/** Chat eines Spielers aus einem Log-Text. day = Datum des Logs (YYYY-MM-DD) oder null. */
export function chatFromLog(text: string, name: string, day: string | null): MinecraftChatLine[] {
  const out: MinecraftChatLine[] = [];
  const lower = name.toLowerCase();
  for (const raw of text.split(NL)) {
    const m = LINE.exec(raw.trim());
    if (!m || m[4]!.toLowerCase() !== lower) continue;
    const at = day ? new Date(`${day}T${m[1]}:${m[2]}:${m[3]}`) : null;
    out.push({ at: at && Number.isFinite(at.getTime()) ? at.toISOString() : null, text: m[5]!.trim().slice(0, 300) });
  }
  return out;
}

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Die letzten Chatzeilen eines Spielers aus logs/latest.log und den neuesten gepackten Logs. Neueste zuletzt. */
export async function readChat(dataDir: string, name: string, limit = 100, maxFiles = 7): Promise<MinecraftChatLine[]> {
  const dir = path.join(dataDir, 'logs');
  await assertRealParents(dataDir, ['logs', 'latest.log']);
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  // 2026-11-29-1.log.gz: Datum steht im Namen.
  const packed = names.filter((f) => /^\d{4}-\d{2}-\d{2}-\d+\.log\.gz$/.test(f)).sort((a, b) => {
    const [da, na] = [a.slice(0, 10), Number(a.slice(11).split('.')[0])];
    const [db, nb] = [b.slice(0, 10), Number(b.slice(11).split('.')[0])];
    return da.localeCompare(db) || na - nb;
  }).slice(-maxFiles);
  // Nur die letzten limit Zeilen behalten; kein push(...riesig), das sprengt den Stack.
  let lines: MinecraftChatLine[] = [];
  const add = (more: MinecraftChatLine[]) => {
    for (const l of more.length > limit ? more.slice(-limit) : more) lines.push(l);
    if (lines.length > limit * 2) lines = lines.slice(-limit);
  };
  for (const f of packed) {
    const buf = await readInside(dataDir, ['logs', f], MAX_LOG).catch(() => null);
    if (!buf) continue;
    let text: string;
    try {
      text = gunzipSync(buf, { maxOutputLength: 32 * 1024 * 1024 }).toString('utf8');
    } catch {
      continue;
    }
    add(chatFromLog(text, name, f.slice(0, 10)));
  }
  const latest = path.join(dir, 'latest.log');
  const st = await fs.lstat(latest).catch(() => null);
  const buf = st?.isFile() ? await readRegular(latest, MAX_LOG).catch(() => null) : null;
  if (buf && st) add(chatFromLog(buf.toString('utf8'), name, localDay(st.mtime)));
  return lines.slice(-limit);
}

/** Antwort von „data get entity Name Pfad“: „Name has the following entity data: 20.0f“. */
export function parseEntityData(out: string | null): number | string | null {
  if (!out) return null;
  const i = out.indexOf('entity data: ');
  if (i < 0) return null;
  const v = out.slice(i + 13).trim();
  const quoted = /^"([^"]{1,64})"$/.exec(v);
  if (quoted) return quoted[1]!;
  const num = /^(-?\d+(?:\.\d+)?(?:E-?\d+)?)[bsLfd]?$/i.exec(v);
  return num ? Number(num[1]) : null;
}

const MODES: MinecraftGameMode[] = ['survival', 'creative', 'adventure', 'spectator'];
const asNum = (v: number | string | null) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Werte eines Spielers, der gerade online ist. rcon liefert null, wenn etwas nicht ging. */
export async function liveVitals(name: string, rcon: (cmd: string) => Promise<string | null>): Promise<MinecraftPlayerVitals> {
  const get = async (p: string) => parseEntityData(await rcon(`data get entity ${name} ${p}`));
  const health = asNum(await get('Health'));
  const food = asNum(await get('foodLevel'));
  const saturation = asNum(await get('foodSaturationLevel'));
  const xpLevel = asNum(await get('XpLevel'));
  const xpProgress = asNum(await get('XpP'));
  const mode = asNum(await get('playerGameType'));
  const dim = await get('Dimension');
  return {
    live: true,
    health, food, saturation, xpLevel, xpProgress,
    gameMode: mode !== null ? MODES[mode] ?? null : null,
    dimension: typeof dim === 'string' ? dim : null,
  };
}
