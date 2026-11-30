import { z } from 'zod';
import type { Db } from '../db.ts';
import { MainframeError } from '../errors.ts';


/** Welche Nachrichten die Brücke weitergibt. */
export interface DiscordEvents {
  /** Minecraft-Chat nach Discord */
  chat: boolean;
  /** Discord-Nachrichten ins Spiel */
  discordToGame: boolean;
  join: boolean;
  leave: boolean;
  death: boolean;
  advancement: boolean;
  startStop: boolean;
}

export interface DiscordSettings {
  enabled: boolean;
  guildId: string;
  statusChannelId: string;
  chatChannelId: string;
  /** Name in der Statuskarte; leer = „Minecraft-Server“. */
  serverName: string;
  /** Adresse für Freunde (z. B. von playit.gg); leer = noch keine. */
  address: string;
  /** Kanal je Info-Karte: Kanal-ID, „off“ = keine Karte, fehlt = automatisch nach Kanalname. */
  cards: Partial<Record<CardKey, string>>;
  /** Text der Regeln-Karte, eine Regel pro Zeile; leer = Standardregeln. */
  rules: string;
  events: DiscordEvents;
  /** Darf /start in Discord den Minecraft-Server starten? */
  allowStart: boolean;
}

/** Info-Karten, deren Kanal frei wählbar ist (Status- und Chat-Kanal stehen fest). */
export const CARD_KEYS = ['willkommen', 'regeln', 'updates', 'befehle', 'adresse', 'screenshots', 'bestenliste', 'systemstatus', 'livewerte', 'meldungen', 'protokoll'] as const;
export type CardKey = (typeof CARD_KEYS)[number];

export const DISCORD_EVENT_DEFAULTS: DiscordEvents = { chat: true, discordToGame: true, join: true, leave: true, death: true, advancement: true, startStop: true };
export const DISCORD_DEFAULTS: DiscordSettings = { enabled: false, guildId: '', statusChannelId: '', chatChannelId: '', serverName: '', address: '', cards: {}, rules: '', events: DISCORD_EVENT_DEFAULTS, allowStart: true };

const SETTINGS_KEY = 'discord_settings';
const TOKEN_KEY = 'discord_token';

// Discord-IDs sind 17 bis 20 Ziffern; leer heißt „noch nicht eingetragen“.
const id = z.string().trim().regex(/^(\d{17,20})?$/);
const eventsSchema = z.object({ chat: z.boolean(), discordToGame: z.boolean(), join: z.boolean(), leave: z.boolean(), death: z.boolean(), advancement: z.boolean(), startStop: z.boolean() }).partial().strict();
const patchSchema = z.object({
  enabled: z.boolean(), guildId: id, statusChannelId: id, chatChannelId: id, commandsChannelId: id, addressChannelId: id,
  serverName: z.string().trim().max(64).regex(/^[^\r\n]*$/),
  // Hostname oder IP, optional mit Port; mehr nicht (landet in Discord-Nachrichten).
  address: z.string().trim().max(100).regex(/^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*(?::\d{1,5})?)?$/),
  events: eventsSchema,
  allowStart: z.boolean(),
  cards: z.object(Object.fromEntries(CARD_KEYS.map((k) => [k, z.union([z.literal('off'), id])]))).partial().strict(),
  // Eine Regel pro Zeile, ohne Steuerzeichen außer Zeilenumbruch.
  rules: z.string().max(1500).refine((t) => !/[\u0000-\u0009\u000b-\u001f\u007f]/.test(t) && t.split('\n').length <= 20),
}).partial().strict();
// Bot-Tokens: drei Base64url-Teile mit Punkten.
const tokenSchema = z.string().trim().regex(/^[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{20,}$/).max(200);

export interface DiscordConfigStore {
  get(): DiscordSettings;
  update(patch: unknown): DiscordSettings;
  hasToken(): boolean;
  /** Nur für die Brücke. Nie an den Browser, nie ins Log. */
  token(): string | null;
  setToken(raw: unknown): void;
  clearToken(): void;
  onChange(cb: () => void): void;
}

export function createDiscordConfig(db: Db): DiscordConfigStore {
  const listeners: (() => void)[] = [];
  const changed = () => listeners.forEach((cb) => cb());
  const get = (): DiscordSettings => {
    const raw = db.getSetting(SETTINGS_KEY);
    if (!raw) return { ...DISCORD_DEFAULTS };
    try {
      const r = patchSchema.safeParse(JSON.parse(raw));
      const data = r.success ? r.data : {};
      // Ältere Fassung hatte zwei feste Felder für Befehle- und Adress-Kanal: in die Karten übernehmen.
      const { commandsChannelId, addressChannelId, ...rest } = data;
      const legacy: Partial<Record<CardKey, string>> = {
        ...(commandsChannelId ? { befehle: commandsChannelId } : {}),
        ...(addressChannelId ? { adresse: addressChannelId } : {}),
      };
      return { ...DISCORD_DEFAULTS, ...rest, cards: { ...legacy, ...rest.cards }, events: { ...DISCORD_EVENT_DEFAULTS, ...rest.events } };
    } catch {
      return { ...DISCORD_DEFAULTS };
    }
  };
  const token = () => db.getSetting(TOKEN_KEY);
  return {
    get,
    update(patch) {
      const r = patchSchema.safeParse(patch);
      if (!r.success) throw new MainframeError('invalid_input', 'Das passt so nicht: Discord-IDs sind 17 bis 20 Ziffern, der Servername höchstens 64 Zeichen, die Adresse wie „mc.beispiel.de“ oder „mc.beispiel.de:25565“.', 400);
      const cur = get();
      const { commandsChannelId: _c, addressChannelId: _a, ...p } = r.data;
      // Leere Karten-Werte heißen „wieder automatisch“: Schlüssel entfernen.
      const cards = Object.fromEntries(Object.entries({ ...cur.cards, ...p.cards }).filter(([, v]) => v));
      const next = { ...cur, ...p, cards, events: { ...cur.events, ...p.events } };
      db.setSetting(SETTINGS_KEY, JSON.stringify(next));
      changed();
      return next;
    },
    hasToken: () => token() !== null,
    token,
    setToken(raw) {
      const r = tokenSchema.safeParse(raw);
      if (!r.success) throw new MainframeError('invalid_input', 'Das sieht nicht wie ein Bot-Token aus. Kopier ihn im Developer Portal unter „Bot“ neu.', 400);
      db.setSetting(TOKEN_KEY, r.data);
      changed();
    },
    clearToken() {
      db.deleteSetting(TOKEN_KEY);
      changed();
    },
    onChange: (cb) => { listeners.push(cb); },
  };
}
