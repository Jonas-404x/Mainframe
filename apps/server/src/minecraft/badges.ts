/**
 * Badges wie [Admin]: in Mainframe angelegt, im Spiel als Scoreboard-Team mit farbigem Präfix.
 * Das kann Minecraft ohne Plugin; der Präfix steht in Tab-Liste, Chat und über dem Kopf.
 * Gespeichert neben dem Datenordner (nicht darin), damit der Minecraft-Prozess die Datei nicht ändern kann.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { MinecraftBadge, MinecraftBadges } from '@mainframe/shared';
import { MainframeError } from '../errors.ts';
import { isPlayerName, isUuid } from './players.ts';

const FILE = 'mainframe-badges.json';
const MAX_BADGES = 20;
const MAX_ASSIGNED = 500;
const TEAM_PREFIX = 'mf_';

/** Farbcode → Name, den /team versteht. */
export const TEAM_COLORS: Record<string, string> = {
  '0': 'black', '1': 'dark_blue', '2': 'dark_green', '3': 'dark_aqua', '4': 'dark_red', '5': 'dark_purple', '6': 'gold', '7': 'gray',
  '8': 'dark_gray', '9': 'blue', a: 'green', b: 'aqua', c: 'red', d: 'light_purple', e: 'yellow', f: 'white',
};

// Buchstaben, Ziffern, Leerzeichen und ein paar Zeichen für Deko. Keine Anführungszeichen, kein §, kein Backslash.
const LABEL = /^[\p{L}\p{N} _\-+!?.:#*&|★☆✦✪❖❤♥♦♠♣⚔⛏☀☠✔✖⚡]{1,16}$/u;
const ID = /^[a-z0-9]{4,10}$/;

const empty = (): MinecraftBadges => ({ badges: [], players: {} });

export function badgeFile(appDir: string): string {
  return path.join(appDir, FILE);
}

export async function readBadges(appDir: string): Promise<MinecraftBadges> {
  const raw = await fs.readFile(badgeFile(appDir), 'utf8').catch(() => null);
  if (!raw) return empty();
  try {
    const data = JSON.parse(raw) as MinecraftBadges;
    const badges = Array.isArray(data.badges) ? data.badges.filter(isBadge).slice(0, MAX_BADGES) : [];
    const ids = new Set(badges.map((b) => b.id));
    const players: MinecraftBadges['players'] = {};
    for (const [uuid, a] of Object.entries(data.players ?? {})) {
      if (isUuid(uuid) && a && ids.has(a.badge) && isPlayerName(a.name)) players[uuid] = { badge: a.badge, name: a.name };
    }
    return { badges, players };
  } catch {
    return empty();
  }
}

function isBadge(b: unknown): b is MinecraftBadge {
  const x = b as MinecraftBadge;
  return Boolean(x) && ID.test(x.id) && LABEL.test(x.label) && x.color in TEAM_COLORS && typeof x.bold === 'boolean' && typeof x.colorName === 'boolean';
}

async function write(appDir: string, data: MinecraftBadges): Promise<void> {
  const tmp = `${badgeFile(appDir)}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  await fs.rename(tmp, badgeFile(appDir));
}

/** Liste ersetzen. Neue Badges (ohne id) bekommen eine; Spieler mit gelöschtem Badge verlieren es. */
export async function saveBadgeList(appDir: string, input: unknown): Promise<MinecraftBadges> {
  if (!Array.isArray(input) || input.length > MAX_BADGES) throw new MainframeError('invalid_input', `Höchstens ${MAX_BADGES} Badges.`, 400);
  const badges: MinecraftBadge[] = [];
  for (const raw of input as Partial<MinecraftBadge>[]) {
    const label = typeof raw?.label === 'string' ? raw.label.trim() : '';
    const b: MinecraftBadge = {
      id: typeof raw?.id === 'string' && ID.test(raw.id) ? raw.id : randomBytes(4).toString('hex'),
      label,
      color: typeof raw?.color === 'string' ? raw.color : '',
      bold: raw?.bold === true,
      colorName: raw?.colorName === true,
    };
    if (!isBadge(b)) throw new MainframeError('invalid_input', 'Ein Badge braucht einen Namen (bis 16 Zeichen, ohne Anführungszeichen) und eine Farbe.', 400);
    if (badges.some((x) => x.id === b.id || x.label.toLowerCase() === b.label.toLowerCase())) {
      throw new MainframeError('invalid_input', `„${b.label}“ gibt es schon.`, 400);
    }
    badges.push(b);
  }
  const cur = await readBadges(appDir);
  const ids = new Set(badges.map((b) => b.id));
  const players = Object.fromEntries(Object.entries(cur.players).filter(([, a]) => ids.has(a.badge)));
  const next = { badges, players };
  await write(appDir, next);
  return next;
}

/** Einem Spieler ein Badge geben (oder mit null wegnehmen). */
export async function assignBadge(appDir: string, uuid: string, name: string, badge: unknown): Promise<MinecraftBadges> {
  if (!isUuid(uuid) || !isPlayerName(name)) throw new MainframeError('invalid_input', 'Ungültiger Spieler.', 400);
  const cur = await readBadges(appDir);
  const players = { ...cur.players };
  if (badge === null) delete players[uuid.toLowerCase()];
  else {
    if (typeof badge !== 'string' || !cur.badges.some((b) => b.id === badge)) throw new MainframeError('not_found', 'Dieses Badge gibt es nicht.', 404);
    if (!players[uuid.toLowerCase()] && Object.keys(players).length >= MAX_ASSIGNED) throw new MainframeError('invalid_input', 'Zu viele Spieler mit Badge.', 400);
    players[uuid.toLowerCase()] = { badge, name };
  }
  const next = { ...cur, players };
  await write(appDir, next);
  return next;
}

/** Präfix als Textkomponente, z. B. [Admin] in Rot und fett, danach ein normales Leerzeichen. */
export function prefixComponent(b: MinecraftBadge): string {
  return JSON.stringify([{ text: `[${b.label}]`, color: TEAM_COLORS[b.color], bold: b.bold }, { text: ' ', bold: false }]);
}

/**
 * Befehle, die die Teams im Spiel auf den Stand von Mainframe bringen. existing: Teams, die es
 * laut „team list“ schon gibt. Nur Teams mit mf_ davor gehören Mainframe, andere bleiben unberührt.
 */
export function teamCommands(data: MinecraftBadges, existing: string[]): string[] {
  const out: string[] = [];
  const wanted = new Set(data.badges.map((b) => TEAM_PREFIX + b.id));
  for (const t of existing) if (t.startsWith(TEAM_PREFIX) && !wanted.has(t)) out.push(`team remove ${t}`);
  for (const b of data.badges) {
    const team = TEAM_PREFIX + b.id;
    if (!existing.includes(team)) out.push(`team add ${team}`);
    out.push(`team modify ${team} prefix ${prefixComponent(b)}`);
    out.push(`team modify ${team} color ${b.colorName ? TEAM_COLORS[b.color] : 'reset'}`);
    out.push(`team empty ${team}`);
  }
  for (const a of Object.values(data.players)) out.push(`team join ${TEAM_PREFIX}${a.badge} ${a.name}`);
  return out;
}

/** Teamnamen aus „There are 2 team(s): [mf_ab12], [Rot]“. */
export function parseTeamList(out: string): string[] {
  return [...out.matchAll(/\[([^\]\s]+)\]/g)].map((m) => m[1]!);
}

/** [Admin] vor dem Namen, für Discord und die Oberfläche. */
export function badgeFor(data: MinecraftBadges, uuid: string | undefined): MinecraftBadge | null {
  if (!uuid) return null;
  const a = data.players[uuid.toLowerCase()];
  return a ? data.badges.find((b) => b.id === a.badge) ?? null : null;
}
