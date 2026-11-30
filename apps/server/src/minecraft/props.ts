import { stripVTControlCharacters } from 'node:util';
import { MainframeError } from '../errors.ts';

export function unescapeValue(raw: string): string {
  return raw.replace(/\\(u[0-9a-fA-F]{4}|[\s\S])/g, (_, escaped: string) => {
    if (/^u[0-9a-fA-F]{4}$/.test(escaped)) {
      return String.fromCharCode(Number.parseInt(escaped.slice(1), 16));
    }
    return ({ n: '\n', t: '\t', r: '\r' } as Record<string, string>)[escaped]
      ?? escaped;
  });
}

export function escapeValue(value: string): string {
  // UTF-16 bewahrt auch Zeichen außerhalb der BMP.
  return value.replace(/[\\\n=:#!\x00-\x1F\x7F-\uFFFF]/g, (character) => {
    if (character === '\n') return '\\n';
    if ('\\=:#!'.includes(character)) return `\\${character}`;
    return `\\u${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
    // Ein Leerzeichen am Anfang würde beim Lesen verschluckt.
  }).replace(/^ /, '\\ ');
}

interface LogicalEntry {
  /** Erste und letzte physische Zeile (bei Fortsetzung mit „\“ am Ende mehrere). */
  first: number;
  last: number;
  key: string;
  value: string;
  /** Bis hierhin bleibt die erste Zeile beim Ersetzen stehen (Schlüssel und Trenner); null = neu schreiben. */
  prefix: string | null;
}

const WS = new Set([' ', '\t', '\f']);
const LEADING_WS = /^[ \t\f]+/;

/** Endet die Zeile mit einer ungeraden Zahl Backslashes, geht sie in der nächsten weiter. */
const continues = (line: string) => ((line.match(/\\+$/)?.[0].length ?? 0) % 2) === 1;

/** Zerlegt wie java.util.Properties.load: Fortsetzungszeilen, Trenner =, : oder Leerraum. */
function logicalEntries(lines: string[]): LogicalEntry[] {
  const out: LogicalEntry[] = [];
  for (let i = 0; i < lines.length; i++) {
    const first = i;
    let logical = lines[i].replace(LEADING_WS, '');
    if (logical === '' || logical[0] === '#' || logical[0] === '!') continue;
    const indent = lines[i].length - logical.length;
    // Länge des Teils, der aus der ersten Zeile stammt (ohne den Fortsetzungs-Backslash).
    let firstLen = logical.length;
    while (continues(logical) && i + 1 < lines.length) {
      if (i === first) firstLen -= 1;
      logical = logical.slice(0, -1) + lines[++i].replace(LEADING_WS, '');
    }
    if (continues(logical)) {
      if (i === first) firstLen -= 1;
      logical = logical.slice(0, -1);
    }
    let k = 0;
    while (k < logical.length && logical[k] !== '=' && logical[k] !== ':' && !WS.has(logical[k])) k += logical[k] === '\\' ? 2 : 1;
    const keyEnd = Math.min(k, logical.length);
    let v = keyEnd;
    while (v < logical.length && WS.has(logical[v])) v++;
    if (logical[v] === '=' || logical[v] === ':') {
      v++;
      while (v < logical.length && WS.has(logical[v])) v++;
    }
    out.push({
      first,
      last: i,
      key: unescapeValue(logical.slice(0, keyEnd)),
      value: unescapeValue(logical.slice(v)),
      prefix: v <= firstLen ? lines[first].slice(0, indent + v) : null,
    });
  }
  return out;
}

export function parseProperties(text: string): Map<string, string> {
  const properties = new Map<string, string>();
  for (const e of logicalEntries(text.split(/\r?\n/))) properties.set(e.key, e.value);
  return properties;
}

export function updateProperties(text: string, changes: Record<string, string>): string {
  const newline = text.match(/\r?\n/)?.[0] ?? '\n';
  const lines = text === '' ? [] : text.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  const existing = new Set<string>();
  const replace = new Map<number, LogicalEntry>();
  for (const e of logicalEntries(lines)) {
    existing.add(e.key);
    if (Object.hasOwn(changes, e.key)) replace.set(e.first, e);
  }
  const updated: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const e = replace.get(i);
    if (!e) {
      updated.push(lines[i]);
      continue;
    }
    // Ganze logische Zeile ersetzen, auch ihre Fortsetzungen: sonst würden diese zu eigenen Einträgen.
    updated.push((e.prefix ?? `${escapeValue(e.key)}=`) + escapeValue(changes[e.key]));
    i = e.last;
  }
  for (const [key, value] of Object.entries(changes)) {
    if (!existing.has(key)) updated.push(`${escapeValue(key)}=${escapeValue(value)}`);
  }
  return updated.join(newline) + newline;
}

type IntegerSetting = { readonly type: 'int'; readonly min: number; readonly max: number };
type BooleanSetting = { readonly type: 'bool' };
type PropertySetting = IntegerSetting | BooleanSetting
  | { readonly type: 'enum'; readonly options: readonly string[] }
  | { readonly type: 'motd' };

export const EDITABLE_PROPERTIES = {
  motd: { type: 'motd' },
  'max-players': { type: 'int', min: 1, max: 100 },
  gamemode: { type: 'enum', options: ['survival', 'creative', 'adventure', 'spectator'] },
  difficulty: { type: 'enum', options: ['peaceful', 'easy', 'normal', 'hard'] },
  hardcore: { type: 'bool' },
  'white-list': { type: 'bool' },
  'allow-flight': { type: 'bool' },
  'view-distance': { type: 'int', min: 2, max: 32 },
  'simulation-distance': { type: 'int', min: 2, max: 32 },
  'spawn-protection': { type: 'int', min: 0, max: 64 },
  // Paper nimmt -1 als Standard (= nie pausieren).
  'pause-when-empty-seconds': { type: 'int', min: -1, max: 86400 },
} as const satisfies Readonly<Record<string, PropertySetting>>;

function integerValue(value: unknown, setting: IntegerSetting): string | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) {
    return null;
  }
  const number = Number(value);
  return Number.isInteger(number) && number >= setting.min && number <= setting.max
    ? String(number) : null;
}

function booleanValue(value: unknown): string | null {
  if (value === true || value === 'true') return 'true';
  if (value === false || value === 'false') return 'false';
  return null;
}

export function validateProperties(input: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(Object.entries(input).map(([key, value]) => {
    if (!Object.hasOwn(EDITABLE_PROPERTIES, key)) {
      throw new MainframeError('invalid_input', `Unbekannte Einstellung: ${key}`);
    }
    const setting: PropertySetting = EDITABLE_PROPERTIES[key as keyof typeof EDITABLE_PROPERTIES];
    let result: string | null;
    let message: string;
    switch (setting.type) {
      case 'int':
        result = integerValue(value, setting);
        message = `${key}: Zahl zwischen ${setting.min} und ${setting.max}.`;
        break;
      case 'bool':
        result = booleanValue(value);
        message = `${key}: an oder aus.`;
        break;
      case 'enum':
        result = typeof value === 'string' && setting.options.includes(value) ? value : null;
        message = `${key}: ungültiger Wert.`;
        break;
      case 'motd': {
        const lines = typeof value === 'string' ? value.split('\n') : [];
        result = typeof value === 'string' && !value.includes('\r') && lines.length <= 2
          && lines.every((line) => [...line.replace(/§[\s\S]/gu, '')].length <= 120)
          ? value : null;
        message = 'Die Beschreibung darf höchstens zwei Zeilen mit je 120 Zeichen haben.';
        break;
      }
    }
    if (result === null) throw new MainframeError('invalid_input', message);
    return [key, result];
  }));
}

export const GAME_RULES = {
  pvp: { type: 'bool' },
  keep_inventory: { type: 'bool' },
  advance_time: { type: 'bool' },
  advance_weather: { type: 'bool' },
  mob_griefing: { type: 'bool' },
  spawn_monsters: { type: 'bool' },
  fall_damage: { type: 'bool' },
  immediate_respawn: { type: 'bool' },
  show_death_messages: { type: 'bool' },
  tnt_explodes: { type: 'bool' },
  players_sleeping_percentage: { type: 'int', min: 0, max: 100 },
} as const satisfies Readonly<Record<string, IntegerSetting | BooleanSetting>>;

export function validateGameRule(name: unknown, value: unknown): { name: string; value: string } {
  if (typeof name !== 'string' || !Object.hasOwn(GAME_RULES, name)) {
    throw new MainframeError('invalid_input', 'Diese Spielregel gibt es hier nicht.');
  }
  const setting = GAME_RULES[name as keyof typeof GAME_RULES];
  const result = setting.type === 'int' ? integerValue(value, setting) : booleanValue(value);
  if (result === null) {
    throw new MainframeError('invalid_input', 'Ungültiger Wert für die Spielregel.');
  }
  return { name, value: result };
}

export function parseGameRule(output: string): string | null {
  return stripVTControlCharacters(output)
    .match(/\bGame rule \S+ is currently set to (true|false|-?\d+)\b/)?.[1] ?? null;
}

export function parseList(output: string): { online: number; max: number } | null {
  const match = stripVTControlCharacters(output)
    .match(/\bThere are (\d+) of a max of (\d+) players online:/);
  return match ? { online: Number(match[1]), max: Number(match[2]) } : null;
}

export function parseTps(output: string): number | null {
  const clean = stripVTControlCharacters(output);
  const average = clean.match(/Average time per tick:\s*(\d+(?:\.\d+)?)\s*ms\b/);
  if (!average) return null;
  const target = clean.match(/Target tick rate:\s*(\d+(?:\.\d+)?)\s+per second\b/);
  const rate = target ? Number(target[1]) : 20;
  const milliseconds = Number(average[1]);
  if (!Number.isFinite(rate) || rate <= 0 || !Number.isFinite(milliseconds)) return null;
  return Math.round(Math.min(rate, 1000 / milliseconds) * 10) / 10;
}

export function isPng64(buf: Buffer): boolean {
  return buf.length >= 24
    && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))
    && buf.readUInt32BE(8) === 13
    && buf.subarray(12, 16).equals(Buffer.from('IHDR'))
    && buf.readUInt32BE(16) === 64 && buf.readUInt32BE(20) === 64;
}
