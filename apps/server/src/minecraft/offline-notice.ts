import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AppEngine } from '../apps/engine.ts';
import type { Db } from '../db.ts';
import { createDiscordConfig } from '../discord/settings.ts';
import { readRegular } from './files.ts';
import { MINECRAFT_ID } from './logic.ts';
import { createOfflineResponder, type OfflineView } from './offline.ts';
import { parseProperties } from './props.ts';

const TICK_MS = 5000;
/** Nach einem Start so lange nicht wieder lauschen: der Container braucht den Port. */
const HOLD_MS = 120_000;
const MAX_PROPS = 1024 * 1024;
const MAX_ICON = 256 * 1024;

/**
 * Offline-Hinweis in der Serverliste: lauscht auf dem Minecraft-Port nur, solange der Server
 * gestoppt ist, und gibt ihn vor jedem Start frei (Hook der App-Engine).
 */
export function registerOfflineNotice(engine: AppEngine, db: Db, opts: { tickMs?: number } = {}) {
  const discord = createDiscordConfig(db);
  const view = async (): Promise<OfflineView> => {
    const dir = engine.appDataDir(MINECRAFT_ID);
    const props = parseProperties((await readRegular(path.join(dir, 'server.properties'), MAX_PROPS).catch(() => null))?.toString('utf8') ?? '');
    const icon = await readRegular(path.join(dir, 'server-icon.png'), MAX_ICON).catch(() => null);
    const d = discord.get();
    return {
      motd: props.get('motd') ?? 'A Minecraft Server',
      max: Number(props.get('max-players')) || 20,
      icon: icon ? icon.toString('base64') : null,
      discordStart: d.enabled && d.allowStart && discord.hasToken(),
    };
  };
  const responder = createOfflineResponder(view);
  let holdUntil = 0;
  // Öffnen und Schließen nacheinander, sonst könnte ein Takt den Port nach dem Freigeben wieder belegen.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>) => {
    const run = queue.catch(() => {}).then(fn);
    queue = run;
    return run;
  };

  engine.hooks.set(MINECRAFT_ID, {
    ...engine.hooks.get(MINECRAFT_ID),
    beforeStart: async () => {
      holdUntil = Date.now() + HOLD_MS;
      await serial(() => responder.close());
    },
  });

  const sync = () =>
    serial(async () => {
      const app = (await engine.list().catch(() => [])).find((a) => a.id === MINECRAFT_ID);
      if (app?.state === 'running') holdUntil = 0;
      if (!app || app.state !== 'stopped' || Date.now() < holdUntil) return responder.close();
      const port = Number((await engine.values(MINECRAFT_ID).catch(() => ({}) as Record<string, string>)).game);
      if (!Number.isInteger(port) || port <= 0 || port > 65535) return responder.close();
      await responder.open(port);
    });

  return (app: FastifyInstance) => {
    const tickMs = opts.tickMs ?? TICK_MS;
    let timer: ReturnType<typeof setInterval> | undefined;
    app.addHook('onReady', async () => {
      void sync().catch(() => {});
      if (tickMs > 0) {
        timer = setInterval(() => void sync().catch(() => {}), tickMs);
        timer.unref();
      }
    });
    app.addHook('onClose', async () => {
      clearInterval(timer);
      await serial(() => responder.close());
    });
  };
}
