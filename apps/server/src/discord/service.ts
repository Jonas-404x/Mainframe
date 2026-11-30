import path from 'node:path';
import type { AppEngine } from '../apps/engine.ts';
import { readRegular } from '../minecraft/files.ts';
import { MINECRAFT_ID } from '../minecraft/logic.ts';
import { badgeFor, readBadges } from '../minecraft/badges.ts';
import { parseList, parseProperties } from '../minecraft/props.ts';
import { isPlayerName, listPlayers, parseListUuids, parsePlayerFile, readAllStats, readStats, safeLevelName } from '../minecraft/players.ts';
import { createDiscordBridge, type DiscordBridge, type DiscordConfig } from './bridge.ts';
import {
  addressEmbed, errorEmbed, helpEmbed, infoCards, isTopCategory, onlineEmbed, playtimeEmbed, resolveCardChannels, statsEmbed, topEmbed, versionEmbed,
  joinDmEmbed, startEmbed, watchEmbed, type Channel, type CommandCall, type Embed, type ServerFacts, type StartResult,
} from './commands.ts';
import { germanTitles, readAdvancements } from '../minecraft/advancements.ts';
import type { MainframeEvent, ServiceStatus, SystemStats } from '@mainframe/shared';
import type { EventLog } from '../system/events.ts';
import { feedEmbed, feedFilter } from './mainframe-cards.ts';
import { discordTellraw, motdToAnsi, parseMcLine, type McEvent } from './mclog.ts';
import { shouldNotify, toggleWatch, watchersOf, watchesOf } from './watch.ts';
import type { CardKey, DiscordConfigStore, DiscordEvents } from './settings.ts';

export type DiscordState = 'off' | 'incomplete' | 'starting' | 'connected' | 'error';

export interface DiscordService {
  state(): {
    state: DiscordState; error: string | null; warnings: string[];
    /** Textkanäle für die Auswahl; null = Bot nicht verbunden. */
    channels: Channel[] | null;
    /** Wohin jede Info-Karte gerade geht (fest oder automatisch erkannt); null = keine Karte. */
    cardChannels: Record<CardKey, string | null>;
  };
  /** Nach Änderungen an den Einstellungen: Brücke neu aufbauen. */
  restart(): Promise<void>;
  /** Einmal pro Takt: Server-Zustand prüfen, Log neu abonnieren, Status schicken. */
  tick(): Promise<void>;
  stop(): Promise<void>;
}

export interface DiscordServiceDeps {
  engine: AppEngine;
  config: DiscordConfigStore;
  createBridge?: typeof createDiscordBridge;
  log?: (line: string) => void;
  /** Ein Start über /start ist gewollt, kein Absturz (Verlauf, Server-Monitor). */
  onUserStart?: () => void;
  /** Heimserver-Werte für Systemstatus und Live-Werte. */
  system?: { stats: () => Promise<SystemStats>; services: () => Promise<ServiceStatus[]> };
  /** Protokoll von Mainframe, für die Kanäle Meldungen und Protokoll. */
  events?: EventLog;
}

/** Ganze Sätze für die Ereignis-Zeilen in Discord. */
const EVENT_TEXT: Record<'join' | 'leave' | 'advancement' | 'start' | 'stop', (e: McEvent) => string> = {
  join: (e) => `${'player' in e ? e.player : ''} ist beigetreten`,
  leave: (e) => `${'player' in e ? e.player : ''} hat den Server verlassen`,
  advancement: (e) => `${'player' in e ? e.player : ''} hat den Fortschritt [${'text' in e ? e.text : ''}] erzielt`,
  start: () => 'Der Server ist gestartet',
  stop: () => 'Der Server fährt herunter',
};

/** Welcher Schalter in den Einstellungen gilt für welches Ereignis. */
const TOGGLE: Record<McEvent['type'], keyof DiscordEvents> = {
  chat: 'chat', join: 'join', leave: 'leave', death: 'death', advancement: 'advancement', start: 'startStop', stop: 'startStop',
};

const MAX_ICON = 256 * 1024;
const MAX_PROPS = 1024 * 1024;
const MAX_CACHE = 4 * 1024 * 1024;

export function createDiscordService(deps: DiscordServiceDeps): DiscordService {
  const make = deps.createBridge ?? createDiscordBridge;
  const log = deps.log ?? (() => {});
  let bridge: DiscordBridge | null = null;
  // Zählt bei jedem Abbau hoch: späte Rückrufe einer alten Brücke tun dann nichts mehr.
  let gen = 0;
  // Fehlgeschlagene Brücke mit gleicher Einstellung wiederverwenden: sie merkt sich ihre Statusnachricht (sonst doppelte Nachrichten).
  let failed: { key: string; bridge: DiscordBridge } | null = null;
  let state: DiscordState = 'off';
  let error: string | null = null;
  let unfollow: (() => void) | null = null;
  let followedStart: string | null = null;
  // Letzter Container-Lauf, dessen Log wir gelesen haben: ein neuer Lauf wird ab seinem Start gelesen.
  let seenStart: string | null = null;
  const online = new Set<string>();
  let lastOnline: number | null = null;
  // Nach einem Fehler höchstens alle 5 Minuten neu versuchen (falscher Token soll Discord nicht fluten).
  const RETRY_MS = 5 * 60 * 1000;
  let failedAt = 0;
  let queue: Promise<unknown> = Promise.resolve();
  // Alles nacheinander: Neustart, Takt und Stopp dürfen sich nicht überholen.
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.catch(() => {}).then(fn);
    queue = run;
    return run;
  };

  const dataDir = () => deps.engine.appDataDir(MINECRAFT_ID);
  const typeName = (t: string | undefined) => (t === 'PAPER' ? 'Paper' : t ? 'Fabric' : undefined);
  const minecraft = async () => (await deps.engine.list().catch(() => [])).find((a) => a.id === MINECRAFT_ID) ?? null;
  const rcon = async (cmd: string) => {
    try {
      return await deps.engine.exec(MINECRAFT_ID, 'minecraft', ['rcon-cli', cmd]);
    } catch {
      return null;
    }
  };

  // Name → UUID der Spieler. Der Kopf in Discord kommt über die UUID: über den Namen liefert der Bilderdienst oft nur Steve.
  const uuids = new Map<string, string>();
  async function uuidOf(name: string): Promise<string | undefined> {
    const hit = uuids.get(name);
    if (hit) return hit;
    // Neu beigetreten, aber noch nicht in „list“: der Server schreibt die usercache.json beim Einloggen.
    const dir = deps.engine.appDataDir(MINECRAFT_ID);
    const buf = await readRegular(path.join(dir, 'usercache.json'), MAX_CACHE).catch(() => null);
    const found = buf ? parsePlayerFile(buf.toString('utf8')).find((p) => p.name === name)?.uuid : undefined;
    if (found) {
      if (uuids.size > 1000) uuids.clear();
      uuids.set(name, found);
    }
    return found;
  }
  // Fehler beim Senden nur loggen: Discord darf Minecraft nie aufhalten.
  // Ausgehende Nachrichten in Reihenfolge: das Nachschlagen der UUID darf Chatzeilen nicht vertauschen.
  let outbox: Promise<void> = Promise.resolve();
  const post = (b: DiscordBridge, player: string | undefined, fn: (uuid: string | undefined) => Promise<void>) => {
    const at = gen;
    outbox = outbox.then(async () => {
      const uuid = player ? await uuidOf(player).catch(() => undefined) : undefined;
      if (at !== gen || bridge !== b) return;
      await fn(uuid);
    }).catch(() => log('Discord: Senden fehlgeschlagen'));
  };
  const withUuid = (uuid: string | undefined) => (uuid ? { uuid } : {});

  const notified = new Map<string, number>();
  async function notifyWatchers(b: DiscordBridge, player: string, uuid: string | undefined) {
    if (!b.dm) return;
    const ids = await watchersOf(path.dirname(dataDir()), player).catch(() => []);
    if (!ids.length) return;
    const embed = joinDmEmbed(player, uuid, deps.config.get().serverName);
    for (const id of ids) {
      if (!shouldNotify(notified, id, player, Date.now())) continue;
      if (!(await b.dm(id, embed).catch(() => false))) log('Discord: Direktnachricht ging nicht (DMs aus?)');
    }
  }
  async function watchAnswer(c: CommandCall): Promise<Embed> {
    if (!c.userId) return errorEmbed('Das ging gerade nicht. Versuch es gleich nochmal.');
    const dir = path.dirname(dataDir());
    const name = c.options.spieler?.trim() ?? '';
    if (!name) return watchEmbed({ kind: 'list', players: await watchesOf(dir, c.userId) });
    if (!isPlayerName(name)) return errorEmbed('Das ist kein Minecraft-Name. Erlaubt sind Buchstaben, Ziffern und _ (bis 16 Zeichen).');
    // Den Namen so schreiben, wie der Server ihn kennt, wenn es ihn schon gibt.
    const known = (await listPlayers(dataDir(), await level(), null).catch(() => [])).find((p) => p.name.toLowerCase() === name.toLowerCase())?.name ?? name;
    return watchEmbed({ kind: await toggleWatch(dir, c.userId, known), player: known });
  }

  const onLine = (line: string) => {
    const e = parseMcLine(line, online);
    const b = bridge;
    if (!e || !b || state !== 'connected') return;
    if (e.type === 'join') online.add(e.player);
    if (e.type === 'leave') online.delete(e.player);
    if (e.type === 'join' || e.type === 'leave' || e.type === 'stop') void serial(pushStatus).catch(() => log('Discord: Status ging nicht'));
    // Die Statistik schreibt der Server erst kurz nach dem Verlassen: Bestenliste danach nochmal.
    if (e.type === 'leave') setTimeout(() => void serial(pushStatus).catch(() => {}), 15_000).unref?.();
    // Bescheid sagen kommt immer, auch wenn Beitritte im Kanal ausgeschaltet sind.
    if (e.type === 'join') post(b, e.player, (uuid) => notifyWatchers(b, e.player, uuid));
    if (!deps.config.get().events[TOGGLE[e.type]]) return;
    // Erfolge kommen aus den Fortschritts-Dateien (pollAdvancements), Minecraft 26 schreibt sie nicht mehr ins Log.
    if (e.type === 'advancement') return;
    if (e.type === 'chat') {
      post(b, e.player, async (uuid) => {
        const badge = badgeFor(await readBadges(path.dirname(dataDir())), uuid)?.label;
        await b.postChat({ player: e.player, text: e.text, ...withUuid(uuid), ...(badge ? { badge } : {}) });
      });
    } else if (e.type === 'death') post(b, e.player, (uuid) => b.postEvent({ kind: 'death', player: e.player, text: e.text, ...withUuid(uuid) }));
    else {
      const player = 'player' in e ? e.player : undefined;
      const text = EVENT_TEXT[e.type](e);
      const kind = e.type;
      post(b, player, (uuid) => b.postEvent({ kind, player, text, ...withUuid(uuid) }));
    }
  };

  const unfollowLogs = () => {
    unfollow?.();
    unfollow = null;
    followedStart = null;
  };

  async function pushStatus() {
    if (!bridge || state !== 'connected') return;
    const app = await minecraft();
    const running = app?.state === 'running';
    const listOut = running ? await rcon('list uuids') : null;
    const counts = listOut ? parseList(listOut) : null;
    const listed = listOut ? parseListUuids(listOut) : [];
    const names = listed.map((p) => p.name);
    for (const p of listed) uuids.set(p.name, p.uuid);
    online.clear();
    for (const n of names) online.add(n);
    const isOnline = running && counts !== null;
    // Wann zuletzt online: nur aus diesem Lauf von Mainframe bekannt.
    if (isOnline) lastOnline = Date.now();
    const values = app ? await deps.engine.values(MINECRAFT_ID).catch(() => ({}) as Record<string, string>) : ({} as Record<string, string>);
    const dir = app ? deps.engine.appDataDir(MINECRAFT_ID) : null;
    const propsBuf = dir ? await readRegular(path.join(dir, 'server.properties'), MAX_PROPS).catch(() => null) : null;
    const icon = dir ? await readRegular(path.join(dir, 'server-icon.png'), MAX_ICON).catch(() => null) : null;
    const motd = propsBuf ? parseProperties(propsBuf.toString('utf8')).get('motd') ?? '' : '';
    const info = isOnline ? await deps.engine.inspect(MINECRAFT_ID).catch(() => null) : null;
    const started = info?.containers.find((c) => c.startedAt)?.startedAt;
    await bridge.setStatus({
      online: isOnline,
      players: counts?.online ?? 0,
      max: counts?.max ?? 0,
      names,
      version: values.version || undefined,
      serverType: typeName(values.serverType),
      serverName: deps.config.get().serverName,
      motdAnsi: motd ? motdToAnsi(motd) : undefined,
      startedAt: started ? Date.parse(started) : null,
      lastOnline: isOnline ? null : lastOnline,
      icon,
    });
    const s = deps.config.get();
    const top = await readAllStats(dataDir(), await level()).catch(() => []);
    const system = deps.system
      ? { stats: await deps.system.stats().catch(() => null), services: await deps.system.services().catch(() => []), mc: isOnline ? { players: counts?.online ?? null, tps: null } : null }
      : undefined;
    await bridge.setCards(infoCards(s, { online: isOnline, version: values.version || undefined, serverType: typeName(values.serverType), address: s.address || undefined, top, system }, bridge.channels()));
  }

  // ---- Slash-Befehle: nur lesen, nie einen Discord-Text in einen Minecraft-Befehl stecken. ----
  // Erfolge: alle 60 Sekunden die Fortschritts-Dateien ansehen. Beim ersten Mal nur merken, was es schon gibt.
  let advSeen: Set<string> | null = null;
  let advAt = 0;
  const ADV_WORD = { task: 'den Fortschritt', goal: 'das Ziel', challenge: 'die Herausforderung' } as const;
  async function pollAdvancements() {
    const b = bridge;
    if (!b || Date.now() - advAt < 60_000) return;
    advAt = Date.now();
    const lvl = await level();
    const world = path.join(dataDir(), lvl);
    const names = new Map((await listPlayers(dataDir(), lvl, null).catch(() => [])).map((p) => [p.uuid, p.name]));
    const key = (a: { uuid: string; at: number }) => `${a.uuid}|${a.at}`;
    const all = await readAdvancements(world, names, {}, 500);
    if (advSeen === null) { advSeen = new Set(all.map(key)); return; }
    const fresh = all.filter((a) => !advSeen!.has(key(a)));
    for (const a of fresh) advSeen.add(key(a));
    // Nur Frisches (falls Mainframe länger aus war, kein Schwall alter Erfolge).
    const recent = fresh.filter((a) => a.at > Date.now() - 6 * 3_600_000);
    if (!recent.length || !deps.config.get().events.advancement) return;
    const values = await deps.engine.values(MINECRAFT_ID).catch(() => ({}) as Record<string, string>);
    const titles = await germanTitles(path.dirname(dataDir()), values.version ?? '');
    const named = new Map((await readAdvancements(world, names, titles, 500)).map((a) => [key(a), a]));
    for (const r of recent.reverse()) {
      const a = named.get(key(r)) ?? r;
      await b.postEvent({ kind: 'advancement', player: a.player, text: `${a.player} hat ${ADV_WORD[a.kind]} [${a.title}] geschafft`, uuid: a.uuid }).catch(() => {});
    }
  }

  // Meldungen und Protokoll: sammeln, im Takt als eine Nachricht schicken (nicht jede Zeile einzeln).
  const pending: Record<'meldungen' | 'protokoll', MainframeEvent[]> = { meldungen: [], protokoll: [] };
  deps.events?.onAdd((e) => {
    const f = feedFilter(e);
    for (const k of ['meldungen', 'protokoll'] as const) {
      if (!f[k]) continue;
      pending[k].push(e);
      if (pending[k].length > 100) pending[k].shift();
    }
  });
  async function flushFeeds() {
    const b = bridge;
    if (!b?.postTo) return;
    const s = deps.config.get();
    const where = resolveCardChannels(s.cards, b.channels(), [s.statusChannelId, s.chatChannelId]);
    for (const k of ['meldungen', 'protokoll'] as const) {
      // Älteres (Discord war aus) nicht nachschicken.
      const list = pending[k].filter((e) => e.at > Date.now() - 10 * 60_000).reverse();
      pending[k] = [];
      const id = where[k];
      if (id && list.length) await b.postTo(id, feedEmbed(k, list)).catch(() => {});
    }
  }

  async function level() {
    const buf = await readRegular(path.join(dataDir(), 'server.properties'), MAX_PROPS).catch(() => null);
    return safeLevelName(parseProperties(buf?.toString('utf8') ?? '').get('level-name'));
  }
  async function facts(): Promise<ServerFacts> {
    const app = await minecraft();
    const values = app ? await deps.engine.values(MINECRAFT_ID).catch(() => ({}) as Record<string, string>) : ({} as Record<string, string>);
    return { online: app?.state === 'running', version: values.version || undefined, serverType: typeName(values.serverType), address: deps.config.get().address || undefined };
  }
  async function onlineList() {
    if ((await minecraft())?.state !== 'running') return null;
    return rcon('list uuids');
  }
  async function playerAnswer(raw: string | undefined, kind: 'spielzeit' | 'stats'): Promise<Embed> {
    const name = raw?.trim() ?? '';
    if (!isPlayerName(name)) return errorEmbed('Das ist kein Minecraft-Name. Erlaubt sind Buchstaben, Ziffern und _ (bis 16 Zeichen).');
    const lv = await level();
    const out = await onlineList();
    const players = await listPlayers(dataDir(), lv, out === null ? null : parseListUuids(out));
    const p = players.find((x) => x.name === name) ?? players.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!p) return errorEmbed(`${name} war noch nie auf dem Server.`);
    const stats = await readStats(dataDir(), lv, p.uuid);
    if (!stats) return errorEmbed(`Von ${p.name} gibt es noch keine Statistik.`);
    const view = { name: p.name, uuid: p.uuid, online: p.online, lastSeen: p.lastSeen, stats };
    return kind === 'stats' ? statsEmbed(view) : playtimeEmbed(view);
  }
  // Nur ein Start gleichzeitig; Discord-Text steckt nie in einem Befehl.
  let starting = false;
  async function startServer(user: string | undefined): Promise<StartResult> {
    if (!deps.config.get().allowStart) return 'disabled';
    const app = await minecraft();
    if (!app) return 'missing';
    if (app.state === 'running') return 'running';
    if (starting || app.state === 'restarting' || app.state === 'installing') return 'busy';
    starting = true;
    try {
      deps.onUserStart?.();
      await deps.engine.start(MINECRAFT_ID);
      log(`Discord: Minecraft-Server gestartet${user ? ` von ${user}` : ''} (/start)`);
      return 'started';
    } catch {
      return 'failed';
    } finally {
      starting = false;
    }
  }

  async function answer(c: CommandCall): Promise<Embed> {
    switch (c.name) {
      case 'online': {
        const out = await onlineList();
        const counts = out ? parseList(out) : null;
        return onlineEmbed(counts !== null, out ? parseListUuids(out).map((p) => p.name) : [], counts?.max ?? 0);
      }
      case 'spielzeit':
      case 'stats':
        return playerAnswer(c.options.spieler, c.name);
      case 'top': {
        const cat = isTopCategory(c.options.was) ? c.options.was : 'spielzeit';
        return topEmbed(cat, await readAllStats(dataDir(), await level()));
      }
      case 'bescheid':
        return watchAnswer(c);
      case 'adresse':
        return addressEmbed(await facts());
      case 'start':
        return startEmbed(await startServer(c.user));
      case 'version':
        return versionEmbed(await facts());
      case 'hilfe':
        return helpEmbed();
      default:
        return errorEmbed('Diesen Befehl kenne ich nicht.');
    }
  }
  async function suggest(query: string): Promise<string[]> {
    const q = query.toLowerCase();
    const players = await listPlayers(dataDir(), await level(), null);
    return players.map((p) => p.name).filter((n) => n.toLowerCase().startsWith(q)).slice(0, 25);
  }

  async function syncLogs() {
    const app = await minecraft();
    if (app?.state !== 'running') {
      unfollowLogs();
      // Der nächste Lauf ist sicher neu: von seinem Start an lesen.
      seenStart ??= 'stopped';
      return;
    }
    // Neuer Container-Lauf (Neustart): der alte Log-Strom ist zu Ende, neu abonnieren.
    const info = await deps.engine.inspect(MINECRAFT_ID).catch(() => null);
    const startedAt = info?.containers.find((c) => c.startedAt)?.startedAt ?? 'unknown';
    if (unfollow && followedStart === startedAt) return;
    unfollowLogs();
    // tail 0: nur Neues, sonst käme alter Chat nach jedem Neustart nochmal.
    let sub: (() => void) | null = null;
    const onEnd = () => {
      // Nur das eigene Abo zurücksetzen; der nächste Takt abonniert neu (tail 0, also ohne Wiederholung).
      if (unfollow === sub) { unfollow = null; followedStart = null; }
    };
    // Neuer Lauf (Neustart, /start): ab Containerstart lesen, sonst ginge „Server ist gestartet“ verloren.
    // Beim ersten Mal nach dem Start von Mainframe nur Neues (tail 0), sonst käme alter Chat nochmal.
    const since = seenStart !== null && seenStart !== startedAt && startedAt !== 'unknown' ? Math.floor(Date.parse(startedAt) / 1000) : 0;
    sub = await deps.engine.followLogs(MINECRAFT_ID, onLine, since > 0 ? { since, onEnd } : { tail: 0, onEnd }).catch(() => null);
    unfollow = sub;
    if (sub) {
      followedStart = startedAt;
      seenStart = startedAt;
    }
  }

  async function shutdown() {
    gen++;
    unfollowLogs();
    const b = bridge;
    bridge = null;
    if (b) await b.stop().catch(() => {});
  }

  async function bringUp() {
    await shutdown();
    error = null;
    const s = deps.config.get();
    const token = deps.config.token();
    if (!s.enabled) { state = 'off'; return; }
    if (!token || !s.guildId || !s.statusChannelId || !s.chatChannelId) { state = 'incomplete'; return; }
    const cfg: DiscordConfig = { token, guildId: s.guildId, statusChannelId: s.statusChannelId, chatChannelId: s.chatChannelId };
    const key = JSON.stringify(cfg);
    const mine = gen;
    const reuse = failed?.key === key ? failed.bridge : null;
    failed = null;
    const b = reuse ?? make(cfg, {
      onChatFromDiscord: (m) => {
        const at = gen;
        void (async () => {
          if ((await minecraft())?.state !== 'running') return;
          if (at !== gen || bridge === null) return;
          if (!deps.config.get().events.discordToGame) return;
          await rcon(discordTellraw(m.author, m.text));
        })().catch(() => {});
      },
      onCommand: (c) => answer(c),
      onAutocomplete: (q) => suggest(q),
      log,
    });
    state = 'starting';
    try {
      await b.start();
      bridge = b;
      state = 'connected';
      log('Discord: verbunden');
      await syncLogs();
      await pushStatus();
    } catch {
      if (mine === gen) unfollowLogs();
      bridge = null;
      await b.stop().catch(() => {});
      failed = { key, bridge: b };
      state = 'error';
      failedAt = Date.now();
      // Die Brücke meldet absichtlich keine Einzelheiten (kein Token im Log); hier steht, was man prüfen kann.
      error = 'Discord-Verbindung ging nicht. Prüf den Token, den „Message Content Intent“ und die Rechte des Bots in beiden Kanälen.';
      log('Discord: Verbindung fehlgeschlagen');
    }
  }

  return {
    state: () => {
      const live = state === 'connected' && bridge ? bridge : null;
      const s = deps.config.get();
      const channels = live ? live.channels() : null;
      return {
        state, error,
        warnings: live ? live.notes() : [],
        channels,
        cardChannels: resolveCardChannels(s.cards, channels, [s.statusChannelId, s.chatChannelId]),
      };
    },
    restart: () => serial(bringUp),
    tick: () => serial(async () => {
      if (state === 'error') return Date.now() - failedAt >= RETRY_MS ? bringUp() : undefined;
      if (state !== 'connected') return;
      await syncLogs();
      await pushStatus().catch(() => log('Discord: Status ging nicht'));
      await pollAdvancements().catch(() => {});
      await flushFeeds().catch(() => {});
    }),
    stop: () => serial(async () => {
      await shutdown();
      state = 'off';
    }),
  };
}
