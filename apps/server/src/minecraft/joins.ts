/**
 * Beitritte und Abgänge auf dem Minecraft-Server für die Aktivität. Dafür gab es noch keinen Speicher:
 * eine kleine Tabelle (30 Tage), gefüllt aus dem Log. Gelesen wird nur Neues, damit nach einem Neustart
 * von Mainframe nichts doppelt landet. Backups brauchen keinen Speicher: die Zip-Dateien sind der Verlauf.
 */
import type { ActivityEntry, MinecraftBackup } from '@mainframe/shared';
import { windowOf, withTies, type ActivitySource } from '../activity/feed.ts';
import type { AppEngine } from '../apps/engine.ts';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db.ts';
import { parseMcLine } from '../discord/mclog.ts';
import { MINECRAFT_ID } from './logic.ts';

export const JOINS_KEEP_MS = 30 * 24 * 3600_000;

export interface JoinRow {
  id: number;
  at: number;
  player: string;
  kind: 'join' | 'leave';
}

export function createJoinStore(db: Db) {
  const q = {
    add: db.sql.prepare('INSERT INTO mc_joins (at, player, kind) VALUES (?, ?, ?)'),
    at: db.sql.prepare('SELECT rowid AS id, at, player, kind FROM mc_joins WHERE at = ?'),
    older: db.sql.prepare('SELECT rowid AS id, at, player, kind FROM mc_joins WHERE at < ? ORDER BY at DESC, rowid DESC LIMIT ?'),
    prune: db.sql.prepare('DELETE FROM mc_joins WHERE at < ?'),
  };
  const toRow = (r: Record<string, unknown>): JoinRow => ({ id: Number(r.id), at: Number(r.at), player: String(r.player), kind: r.kind === 'leave' ? 'leave' : 'join' });
  return {
    add: (at: number, player: string, kind: JoinRow['kind']) => void q.add.run(at, player, kind),
    /** Alle genau bei untilAt und höchstens limit davor, neueste zuerst. */
    list: (untilAt: number, limit: number): JoinRow[] =>
      [
        ...(q.at.all(untilAt) as Record<string, unknown>[]).map(toRow),
        ...withTies((q.older.all(untilAt, limit) as Record<string, unknown>[]).map(toRow), limit, (t) => (q.at.all(t) as Record<string, unknown>[]).map(toRow)),
      ].sort((a, b) => b.at - a.at || b.id - a.id),
    prune: (before: number) => void q.prune.run(before),
  };
}
export type JoinStore = ReturnType<typeof createJoinStore>;

export function joinSource(store: JoinStore): ActivitySource {
  return {
    category: 'minecraft',
    list: (untilAt, limit) =>
      store.list(untilAt, limit).map((r) => ({
        id: `mc:${r.id}`,
        at: r.at,
        category: 'minecraft',
        kind: r.kind === 'join' ? 'mc-join' : 'mc-leave',
        text: r.kind === 'join' ? `${r.player} ist dem Server beigetreten` : `${r.player} hat den Server verlassen`,
        link: '/minecraft/spieler',
      })),
  };
}

/** Backups, die es noch gibt (nach dem Aufräumen alter automatischer Backups). */
export function backupSource(list: () => Promise<MinecraftBackup[]>): ActivitySource {
  return {
    category: 'backups',
    async list(untilAt, limit) {
      const items: ActivityEntry[] = (await list()).flatMap((b) => {
        const at = Date.parse(b.at);
        if (!Number.isFinite(at)) return [];
        return [{
          id: `backup:${b.name}`,
          at,
          category: 'backups',
          kind: 'backup',
          text: `Backup der Welt ${b.world} (${b.kind === 'auto' ? 'automatisch' : 'von Hand'})`,
          link: '/minecraft/backups',
        } satisfies ActivityEntry];
      });
      return windowOf(items, untilAt, limit);
    },
  };
}

export type JoinEngine = Pick<AppEngine, 'list' | 'inspect' | 'followLogs'>;

/** Liest das Minecraft-Log mit, solange der Server läuft, und schreibt Beitritte und Abgänge. */
export function createJoinFollower(opts: { engine: JoinEngine; store: JoinStore; onChange: () => void; now?: () => number }) {
  const now = opts.now ?? Date.now;
  const online = new Set<string>();
  let unfollow: (() => void) | null = null;
  let followedStart: string | null = null;
  // Start des Laufs, den wir schon kennen; ein anderer ist neu und wird ab seinem Anfang gelesen.
  let seenStart: string | null = null;

  const onLine = (line: string) => {
    const e = parseMcLine(line, online);
    if (!e || (e.type !== 'join' && e.type !== 'leave')) return;
    if (e.type === 'join') online.add(e.player);
    else online.delete(e.player);
    opts.store.add(now(), e.player, e.type);
    opts.onChange();
  };
  const stop = () => {
    unfollow?.();
    unfollow = null;
    followedStart = null;
  };

  return {
    async sync(): Promise<void> {
      const app = (await opts.engine.list().catch(() => [])).find((a) => a.id === MINECRAFT_ID);
      if (app?.state !== 'running') {
        stop();
        online.clear();
        seenStart ??= 'stopped';
        return;
      }
      const info = await opts.engine.inspect(MINECRAFT_ID).catch(() => null);
      const startedAt = info?.containers.find((c) => c.startedAt)?.startedAt ?? 'unknown';
      if (unfollow && followedStart === startedAt) return;
      stop();
      const since = seenStart !== null && seenStart !== startedAt && startedAt !== 'unknown' ? Math.floor(Date.parse(startedAt) / 1000) : 0;
      if (since > 0) online.clear();
      let sub: (() => void) | null = null;
      const onEnd = () => {
        if (unfollow === sub) {
          unfollow = null;
          followedStart = null;
        }
      };
      sub = await opts.engine.followLogs(MINECRAFT_ID, onLine, since > 0 ? { since, onEnd } : { tail: 0, onEnd }).catch(() => null);
      unfollow = sub;
      if (sub) {
        followedStart = startedAt;
        seenStart = startedAt;
      }
    },
    stop,
  };
}

/** Plugin: Log mitlesen (alle 15 s nachsehen, ob der Server läuft), alte Einträge täglich löschen. */
export function registerMinecraftJoins(engine: JoinEngine, db: Db, opts: { tickMs?: number } = {}) {
  return (app: FastifyInstance) => {
    const store = createJoinStore(db);
    app.activity.register(joinSource(store));
    const follower = createJoinFollower({ engine, store, onChange: () => app.activity.notify() });
    const tickMs = opts.tickMs ?? 15_000;
    if (tickMs <= 0) return;
    let lastPrune = 0;
    const tick = () => {
      const now = Date.now();
      if (now - lastPrune > 24 * 3600_000) {
        lastPrune = now;
        store.prune(now - JOINS_KEEP_MS);
      }
      void follower.sync().catch(() => {});
    };
    const timer = setInterval(tick, tickMs);
    timer.unref?.();
    app.addHook('onReady', async () => tick());
    app.addHook('onClose', async () => {
      clearInterval(timer);
      follower.stop();
    });
  };
}
