/**
 * Erfolge (Fortschritte) aus den Fortschritts-Dateien der Welt (players/advancements/<uuid>.json,
 * früher advancements/). Jeder Erfolg trägt die Zeit, zu der er geschafft wurde. Die deutschen
 * Namen kommen aus der Sprachdatei von Mojang und werden neben dem Datenordner zwischengespeichert.
 */
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { MinecraftAdvancement } from '@mainframe/shared';
import { USER_AGENT } from './logic.ts';

const MAX_FILE = 2 * 1024 * 1024;
const UUID_FILE = /^([0-9a-f-]{36})\.json$/;
const ID = /^minecraft:([a-z_]+)\/([a-z0-9_/]+)$/;
// „2026-11-29 20:29:57 +0100“
const STAMP = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/;
const LANG_CACHE = 'mainframe-lang-de.json';

// So färbt das Spiel sie ein: Aufgaben und Ziele grün, Herausforderungen lila.
const CHALLENGES = new Set([
  'adventure/adventuring_time', 'adventure/kill_all_mobs', 'adventure/arbalistic', 'adventure/two_birds_one_arrow',
  'adventure/sniper_duel', 'adventure/bullseye', 'adventure/hero_of_the_village', 'adventure/trim_with_all_exclusive_armor_patterns',
  'husbandry/bred_all_animals', 'husbandry/complete_catalogue', 'husbandry/balanced_diet', 'husbandry/obtain_netherite_hoe',
  'husbandry/froglights', 'nether/all_potions', 'nether/all_effects', 'nether/create_full_beacon', 'nether/return_to_sender',
  'nether/uneasy_alliance', 'nether/netherite_armor', 'nether/fast_travel', 'nether/explore_nether', 'end/levitate',
]);
const GOALS = new Set([
  'end/kill_dragon', 'end/elytra', 'end/respawn_dragon', 'end/dragon_breath', 'end/find_end_city',
  'adventure/totem_of_undying', 'adventure/summon_iron_golem', 'husbandry/obtain_sniffer_egg',
]);

function stampMs(s: unknown): number | null {
  const m = typeof s === 'string' ? STAMP.exec(s) : null;
  if (!m) return null;
  const off = (Number(m[8]) * 60 + Number(m[9])) * (m[7] === '-' ? -1 : 1);
  return Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!) - off * 60_000;
}

/** Geschaffte Erfolge aus einer Fortschritts-Datei, ohne Rezepte. */
export function parseAdvancementFile(text: string): { id: string; at: number }[] {
  let data: unknown;
  try { data = JSON.parse(text); } catch { return []; }
  if (!data || typeof data !== 'object') return [];
  const out: { id: string; at: number }[] = [];
  for (const [key, v] of Object.entries(data as Record<string, unknown>)) {
    const m = ID.exec(key);
    if (!m || m[1] === 'recipes' || !v || typeof v !== 'object') continue;
    const entry = v as { done?: unknown; criteria?: unknown };
    if (entry.done !== true || !entry.criteria || typeof entry.criteria !== 'object') continue;
    const times = Object.values(entry.criteria as Record<string, unknown>).map(stampMs).filter((t): t is number => t !== null);
    // Der Erfolg zählt ab dem letzten erfüllten Teil (bei „Abenteuerzeit“ dem letzten Biom).
    if (times.length) out.push({ id: `${m[1]}/${m[2]}`, at: Math.max(...times) });
  }
  return out;
}

export const kindOf = (id: string): MinecraftAdvancement['kind'] => (CHALLENGES.has(id) ? 'challenge' : GOALS.has(id) ? 'goal' : 'task');

/** Ersatz, wenn der deutsche Name fehlt: „story/mine_diamond“ → „Mine diamond“. */
export function fallbackTitle(id: string): string {
  const last = id.split('/').at(-1)!.replace(/_/g, ' ');
  return last.charAt(0).toUpperCase() + last.slice(1);
}

async function readSmall(file: string): Promise<string | null> {
  const h = await fs.open(file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)).catch(() => null);
  if (!h) return null;
  try {
    const st = await h.stat();
    if (!st.isFile() || st.size > MAX_FILE) return null;
    return (await h.readFile()).toString('utf8');
  } finally {
    await h.close();
  }
}

type Titles = Record<string, string>;
const json = async (fetchImpl: typeof fetch, url: string) => {
  const r = await fetchImpl(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(String(r.status));
  return r.json() as Promise<unknown>;
};

/** Deutsche Erfolgsnamen (Schlüssel wie „story/mine_diamond“). Leer, wenn Mojang nicht erreichbar ist. */
export async function germanTitles(cacheDir: string, version: string, fetchImpl: typeof fetch = fetch): Promise<Titles> {
  const file = path.join(cacheDir, LANG_CACHE);
  const cached = await readSmall(file);
  if (cached) {
    try {
      const c = JSON.parse(cached) as { version?: unknown; titles?: unknown };
      if (c.version === version && c.titles && typeof c.titles === 'object') return c.titles as Titles;
    } catch { /* neu holen */ }
  }
  try {
    const manifest = await json(fetchImpl, 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json') as { latest?: { release?: string }; versions?: { id: string; url: string }[] };
    const v = manifest.versions?.find((x) => x.id === version) ?? manifest.versions?.find((x) => x.id === manifest.latest?.release);
    if (!v || !/^https:\/\/piston-meta\.mojang\.com\//.test(v.url)) return {};
    const meta = await json(fetchImpl, v.url) as { assetIndex?: { url?: string } };
    const indexUrl = meta.assetIndex?.url;
    if (!indexUrl || !/^https:\/\/piston-meta\.mojang\.com\//.test(indexUrl)) return {};
    const index = await json(fetchImpl, indexUrl) as { objects?: Record<string, { hash?: string }> };
    const hash = index.objects?.['minecraft/lang/de_de.json']?.hash;
    if (!hash || !/^[0-9a-f]{40}$/.test(hash)) return {};
    const lang = await json(fetchImpl, `https://resources.download.minecraft.net/${hash.slice(0, 2)}/${hash}`) as Record<string, unknown>;
    const titles: Titles = {};
    for (const [k, t] of Object.entries(lang)) {
      const m = /^advancements\.([a-z_]+)\.([a-z0-9_]+)\.title$/.exec(k);
      if (m && typeof t === 'string' && t.length <= 80) titles[`${m[1]}/${m[2]}`] = t;
    }
    if (Object.keys(titles).length) {
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify({ version, titles }), { mode: 0o600 });
      await fs.rename(tmp, file);
    }
    return titles;
  } catch {
    return {};
  }
}

/** Die neuesten Erfolge aller Spieler zuerst. names: UUID → Name. */
export async function readAdvancements(worldDir: string, names: Map<string, string>, titles: Titles, limit = 40): Promise<MinecraftAdvancement[]> {
  let dir = '';
  for (const parts of [['players', 'advancements'], ['advancements']]) {
    const p = path.join(worldDir, ...parts);
    if ((await fs.lstat(p).catch(() => null))?.isDirectory()) { dir = p; break; }
  }
  if (!dir) return [];
  const all: MinecraftAdvancement[] = [];
  for (const f of await fs.readdir(dir).catch(() => [] as string[])) {
    const m = UUID_FILE.exec(f);
    if (!m) continue;
    const text = await readSmall(path.join(dir, f));
    if (!text) continue;
    const player = names.get(m[1]!) ?? m[1]!.slice(0, 8);
    for (const a of parseAdvancementFile(text)) {
      // Die Wurzeln („Minecraft“, „Nether“ …) bekommt man sofort, die zeigt das Spiel auch nicht an.
      if (a.id.endsWith('/root')) continue;
      all.push({ at: a.at, player, uuid: m[1]!, title: titles[a.id] ?? fallbackTitle(a.id), kind: kindOf(a.id) });
    }
  }
  return all.sort((a, b) => b.at - a.at).slice(0, limit);
}
