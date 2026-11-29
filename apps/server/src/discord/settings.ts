import { z } from 'zod';
import type { Db } from '../db.ts';
import { MainframeError } from '../errors.ts';

/** Einstellungen der Discord-Brücke. Der Bot-Token liegt getrennt und geht nie an den Browser. */
export interface DiscordSettings {
  enabled: boolean;
  guildId: string;
  statusChannelId: string;
  chatChannelId: string;
}

export const DISCORD_DEFAULTS: DiscordSettings = { enabled: false, guildId: '', statusChannelId: '', chatChannelId: '' };

const SETTINGS_KEY = 'discord_settings';
const TOKEN_KEY = 'discord_token';

// Discord-IDs sind 17 bis 20 Ziffern; leer heißt „noch nicht eingetragen“.
const id = z.string().trim().regex(/^(\d{17,20})?$/);
const patchSchema = z.object({ enabled: z.boolean(), guildId: id, statusChannelId: id, chatChannelId: id }).partial().strict();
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
      return { ...DISCORD_DEFAULTS, ...(r.success ? r.data : {}) };
    } catch {
      return { ...DISCORD_DEFAULTS };
    }
  };
  const token = () => db.getSetting(TOKEN_KEY);
  return {
    get,
    update(patch) {
      const r = patchSchema.safeParse(patch);
      if (!r.success) throw new MainframeError('invalid_input', 'Discord-IDs sind 17 bis 20 Ziffern lang.', 400);
      const next = { ...get(), ...r.data };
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
