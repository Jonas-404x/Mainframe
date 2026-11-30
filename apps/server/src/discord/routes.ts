import type { FastifyInstance } from 'fastify';
import type { DiscordInfo } from '@mainframe/shared';
import type { AppEngine } from '../apps/engine.ts';
import type { Db } from '../db.ts';
import { createDiscordService, type DiscordServiceDeps } from './service.ts';
import { createDiscordConfig } from './settings.ts';
import { MINECRAFT_ID } from '../minecraft/logic.ts';

const TICK_MS = 30_000;

/** Discord-Brücke für den Minecraft-Server: Einstellungen, Status und der Takt im Hintergrund. */
export function registerDiscord(engine: AppEngine, db: Db, opts: { createBridge?: DiscordServiceDeps['createBridge']; tickMs?: number } = {}) {
  return (app: FastifyInstance) => {
    const config = createDiscordConfig(db);
    const service = createDiscordService({
      engine,
      config,
      createBridge: opts.createBridge,
      log: (line) => app.events?.add('info', line),
      onUserStart: () => app.insights?.userAction(MINECRAFT_ID, 'start'),
      events: app.events,
      system: app.mainframeSystem,
    });
    const tickMs = opts.tickMs ?? TICK_MS;
    let timer: ReturnType<typeof setInterval> | undefined;
    app.addHook('onReady', async () => {
      void service.restart().catch(() => {});
      if (tickMs > 0) {
        timer = setInterval(() => void service.tick().catch(() => app.events?.add('warn', 'Discord: Takt fehlgeschlagen')), tickMs);
        timer.unref();
      }
    });
    app.addHook('onClose', async () => {
      clearInterval(timer);
      await service.stop();
    });

    const info = (): DiscordInfo => ({ ...config.get(), hasToken: config.hasToken(), ...service.state() });

    app.get('/api/discord', async () => info());

    app.put<{ Body: Record<string, unknown> | undefined }>('/api/discord', async (req) => {
      config.update(req.body ?? {});
      await service.restart();
      app.events?.add('info', 'Discord: Einstellungen geändert');
      return info();
    });

    app.put<{ Body: { token?: unknown } | undefined }>('/api/discord/token', async (req) => {
      config.setToken(req.body?.token);
      await service.restart();
      app.events?.add('info', 'Discord: Bot-Token gespeichert');
      return info();
    });

    app.delete('/api/discord/token', async () => {
      config.clearToken();
      await service.restart();
      app.events?.add('info', 'Discord: Bot-Token entfernt');
      return info();
    });
  };
}
