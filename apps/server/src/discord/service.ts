import type { AppEngine } from '../apps/engine.ts';
import { MINECRAFT_ID } from '../minecraft/logic.ts';
import { parseList } from '../minecraft/props.ts';
import { parseListUuids } from '../minecraft/players.ts';
import { createDiscordBridge, type DiscordBridge, type DiscordConfig } from './bridge.ts';
import { discordTellraw, parseMcLine, type McEvent } from './mclog.ts';
import type { DiscordConfigStore } from './settings.ts';

export type DiscordState = 'off' | 'incomplete' | 'starting' | 'connected' | 'error';

export interface DiscordService {
  state(): { state: DiscordState; error: string | null };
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
}

const EVENT_TEXT: Record<'join' | 'leave' | 'advancement' | 'start' | 'stop', (e: McEvent) => string> = {
  join: () => 'ist beigetreten',
  leave: () => 'hat den Server verlassen',
  advancement: (e) => `hat den Fortschritt [${'text' in e ? e.text : ''}] erzielt`,
  start: () => 'Der Server ist gestartet.',
  stop: () => 'Der Server fährt herunter.',
};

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
  const online = new Set<string>();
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

  const minecraft = async () => (await deps.engine.list().catch(() => [])).find((a) => a.id === MINECRAFT_ID) ?? null;
  const rcon = async (cmd: string) => {
    try {
      return await deps.engine.exec(MINECRAFT_ID, 'minecraft', ['rcon-cli', cmd]);
    } catch {
      return null;
    }
  };
  // Fehler beim Senden nur loggen: Discord darf Minecraft nie aufhalten.
  const send = (p: Promise<void> | undefined) => void p?.catch(() => log('Discord: Senden fehlgeschlagen'));

  const onLine = (line: string) => {
    const e = parseMcLine(line, online);
    if (!e || !bridge || state !== 'connected') return;
    if (e.type === 'join') online.add(e.player);
    if (e.type === 'leave') online.delete(e.player);
    if (e.type === 'chat') send(bridge.postChat({ player: e.player, text: e.text }));
    else if (e.type === 'death') send(bridge.postEvent({ kind: 'death', player: e.player, text: e.text }));
    else send(bridge.postEvent({ kind: e.type, player: 'player' in e ? e.player : undefined, text: EVENT_TEXT[e.type](e) }));
    if (e.type === 'join' || e.type === 'leave' || e.type === 'stop') void serial(pushStatus).catch(() => log('Discord: Status ging nicht'));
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
    const names = listOut ? parseListUuids(listOut).map((p) => p.name) : [];
    online.clear();
    for (const n of names) online.add(n);
    const version = app ? (await deps.engine.values(MINECRAFT_ID).catch(() => ({}) as Record<string, string>)).version : undefined;
    await bridge.setStatus({ online: running && counts !== null, players: counts?.online ?? 0, max: counts?.max ?? 0, names, version: version || undefined });
  }

  async function syncLogs() {
    const app = await minecraft();
    if (app?.state !== 'running') {
      unfollowLogs();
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
    sub = await deps.engine.followLogs(MINECRAFT_ID, onLine, { tail: 0, onEnd }).catch(() => null);
    unfollow = sub;
    if (sub) followedStart = startedAt;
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
          await rcon(discordTellraw(m.author, m.text));
        })().catch(() => {});
      },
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
    state: () => ({ state, error }),
    restart: () => serial(bringUp),
    tick: () => serial(async () => {
      if (state === 'error') return Date.now() - failedAt >= RETRY_MS ? bringUp() : undefined;
      if (state !== 'connected') return;
      await syncLogs();
      await pushStatus().catch(() => log('Discord: Status ging nicht'));
    }),
    stop: () => serial(async () => {
      await shutdown();
      state = 'off';
    }),
  };
}
