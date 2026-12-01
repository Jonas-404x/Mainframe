import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import type { ApiError, ServiceStatus, SystemStats } from '@mainframe/shared';
import { registerAuthGuard } from './auth/plugin.ts';
import { registerAuthRoutes } from './auth/routes.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { MainframeError } from './errors.ts';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import type { AppEngine } from './apps/engine.ts';
import { registerAppRoutes } from './apps/routes.ts';
import { registerSystemRoutes } from './system/routes.ts';
import type { SystemSource } from './system/details.ts';
import { createStatsProvider, type StatsProvider } from './system/stats.ts';
import { createWsHub, type WsHub } from './ws/hub.ts';
import { registerAdminRoutes } from './system/admin-routes.ts';
import { createDockerAdmin, type DockerAdmin } from './system/docker-admin.ts';
import { createEventLog, type EventLog } from './system/events.ts';
import { registerPrefsRoutes } from './prefs/routes.ts';
import { registerServiceRoutes } from './services/routes.ts';
import { registerDeviceRoutes } from './network/routes.ts';
import { realScanDeps, type ScanDeps } from './network/scanner.ts';
import { registerInternetRoutes, type InternetDeps } from './internet/routes.ts';
import { createPrefsStore, type PrefsStore } from './prefs/store.ts';
import { buildStatusReport, registerStatusRoutes, type StatusSources } from './status/routes.ts';
import { createAiEngine } from './ai/engine.ts';
import { createGeminiProvider } from './ai/gemini.ts';
import { registerAiRoutes } from './ai/routes.ts';
import { createAiConfig } from './ai/settings.ts';
import type { AiProvider } from './ai/types.ts';
import { createInsights, type Insights } from './insights/loop.ts';
import { createInsightsStore } from './insights/store.ts';
import { registerDiagnoseRoutes } from './diagnose/routes.ts';
import { realDiagnoseDeps, type DiagnoseDeps } from './diagnose/facts.ts';
import { requireAdminPassword } from './auth/passwords.ts';
import { registerKioskRoutes } from './kiosk/routes.ts';
import { createKioskStore, type KioskStore } from './kiosk/store.ts';
import { buildKioskSnapshot, osLine } from './kiosk/snapshot.ts';
import { createStatusCache } from './kiosk/status.ts';
import { mainframeVersion, systemInfo } from './system/info.ts';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import type { AppUsage, StatusReport } from '@mainframe/shared';
import { registerShareRoutes } from './share/routes.ts';
import { registerPowerRoutes } from './power/routes.ts';
import { createRealPowerSystem, type PowerSystem } from './power/wol.ts';
import { createShareService, type ShareService } from './share/service.ts';
import { createActivityFeed, type ActivityFeed } from './activity/feed.ts';
import { registerActivityRoutes } from './activity/routes.ts';
import { appSource, cachedNames, deviceSource, internetSource, loginSource, serviceSource } from './activity/sources.ts';
import { createNetStore } from './internet/store.ts';
import { createRealShareSystem } from './share/system.ts';
import { registerFilesRoutes } from './files/routes.ts';
import { createFilesService, type FilesService } from './files/service.ts';

declare module 'fastify' {
  interface FastifyInstance {
    hub: WsHub;
    prefs: PrefsStore;
    events: EventLog;
    insights: Insights;
    /** Zeitleiste „Aktivität“; Plugins (Minecraft) melden hier eigene Quellen an. */
    activity: ActivityFeed;
    /** Werte des Heimservers für Plugins (z. B. Discord-Kanäle). */
    mainframeSystem?: { stats: () => Promise<SystemStats>; services: () => Promise<ServiceStatus[]> };
  }
}

export interface AppDeps {
  config: Config;
  db: Db;
  statsProvider?: StatsProvider;
  statsIntervalMs?: number;
  /** Takt des Verlaufs, 0 = aus (Standard 10000). */
  historySampleMs?: number;
  hub?: WsHub;
  engine?: AppEngine;
  prefs?: PrefsStore;
  events?: EventLog;
  dockerAdmin?: DockerAdmin;
  /** Takt der Dienste-Prüfung, 0 = aus (Tests). Ohne Angabe gilt checkIntervalSec. */
  checkIntervalMs?: number;
  /** Takt des Netzwerk-Scans, 0 = aus (Tests). Ohne Angabe gilt scanMinutes. */
  scanIntervalMs?: number;
  /** Werkzeuge des Scanners (Tests). */
  network?: ScanDeps;
  /** Takt des Internet-Wächters, 0 = aus (Tests). */
  internetIntervalMs?: number;
  /** Probe und Speedtest (Tests). */
  internet?: InternetDeps;
  /** Werkzeuge für die Diagnose (Tests). */
  diagnose?: DiagnoseDeps;
  /** Quelle für Detailansicht und Prozess-Liste (Tests). */
  system?: SystemSource;
  /** Takt der Hinweise (Verlauf, Vorfälle, Muster, KI), 0 = aus (Tests). Standard 30000. */
  insightsIntervalMs?: number;
  /** Anbieter für die KI-Hinweise (Tests); Standard ist Gemini. */
  aiProvider?: (apiKey: string, model: string) => AiProvider;
  /** Abwarten vor einer KI-Anfrage (Tests: 0). Standard 2 Minuten. */
  aiDebounceMs?: number;
  /** Wie lange ein wichtiger Vorfall anstehen muss, bevor er zählt (Tests: 0). Standard 2 Minuten. */
  incidentOpenAfterMs?: number;
  /** Schlüssel und Sitzungen des Server-Monitors (Tests). ensureKey() ruft index.ts auf, nicht buildApp. */
  kiosk?: KioskStore;
  /** Netzwerkfreigabe (Tests). Standard: echtes Samba, nur auf dem Linux-Server aktiv. */
  share?: ShareService;
  /** Seite „Dateien“ (Tests). Standard: der Freigabe-Ordner auf der Festplatte. */
  files?: FilesService;
  /** Wake-on-LAN, Neustart, Herunterfahren (Tests). */
  power?: PowerSystem;
  /** Verzögerung vor Neustart/Herunterfahren (Tests: 0). Standard 1000 ms. */
  powerDelayMs?: number;
  /** Bündelung der Live-Meldung „activity“ (Tests: 0). Standard 1000 ms. */
  activityDebounceMs?: number;
  /** Weitere Routen (z. B. AdGuard), die Zugriff auf Engine und Hub brauchen. */
  plugins?: ((app: FastifyInstance) => void | Promise<void>)[];
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: deps.config.dev ? false : { level: 'info' } });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof MainframeError) {
      return reply.code(err.status).send({ code: err.code, message: err.message } satisfies ApiError);
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ code: 'invalid_request', message: 'Die Anfrage war ungültig.' } satisfies ApiError);
    }
    req.log.error(err);
    return reply.code(500).send({ code: 'internal', message: 'Da ist was schiefgelaufen.' } satisfies ApiError);
  });

  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(websocket);
  const hub = deps.hub ?? createWsHub();
  app.decorate('hub', hub);
  const prefs = deps.prefs ?? createPrefsStore(deps.db);
  app.decorate('prefs', prefs);
  const events = deps.events ?? createEventLog();
  app.decorate('events', events);
  events.onAdd((data) => hub.broadcast({ type: 'event', data }));
  // Aktivität: liest die vorhandenen Speicher; das Protokoll dient nur als Auslöser für die Live-Meldung.
  const activity = createActivityFeed({ debounceMs: deps.activityDebounceMs });
  app.decorate('activity', activity);
  activity.onChange(() => hub.broadcast({ type: 'activity' }));
  events.onAdd(() => activity.notify());
  const kiosk = deps.kiosk ?? createKioskStore(deps.db, deps.config.dataRoot, (m) => app.log.warn(m));
  registerAuthGuard(app, deps.db, kiosk);
  // Nach Abmelden/Passwortwechsel offene Live-Verbindungen ohne gültige Session trennen.
  const onSessionsChanged = () => hub.closeInvalidSessions((sid) => deps.db.getSession(sid) !== null);
  registerAuthRoutes(app, deps.db, onSessionsChanged);
  app.get('/api/ws', { websocket: true }, (socket, req) => {
    if (!req.sessionId) {
      socket.close(4401, 'not_logged_in');
      return;
    }
    hub.add(socket, req.sessionId);
  });
  app.addHook('preClose', async () => hub.closeAll());
  registerPrefsRoutes(app, prefs, hub);
  registerPowerRoutes(app, {
    power: deps.power ?? createRealPowerSystem(process.platform === 'linux' && !deps.config.dev),
    db: deps.db,
    events,
    delayMs: deps.powerDelayMs,
  });
  const share = deps.share ?? createShareService(createRealShareSystem(), { root: deps.config.shareRoot, mount: deps.config.shareMount });
  registerShareRoutes(app, { share, db: deps.db, events });
  // Neuer Freigabe-Ordner in der Einstellung: eine eingeschaltete Freigabe zieht beim Start mit um.
  void share
    .sync()
    .then((changed) => changed && events.add('info', `Netzwerkfreigabe zeigt jetzt auf ${deps.config.shareRoot}`))
    .catch((err: unknown) => app.log.warn({ err }, 'Netzwerkfreigabe ließ sich nicht anpassen'));
  const shareSystem = createRealShareSystem();
  registerFilesRoutes(app, {
    files:
      deps.files ??
      createFilesService({ root: deps.config.filesRoot, mount: deps.config.shareMount, shareRoot: deps.config.shareRoot, sys: shareSystem }),
    events,
  });
  registerAdminRoutes(app, {
    config: deps.config,
    db: deps.db,
    prefs,
    events,
    docker: deps.dockerAdmin ?? createDockerAdmin(),
    startedAt: Date.now(),
    onSessionsChanged,
  });
  // Jede Messung merken: Statusübersicht und Diagnose nehmen den letzten Wert (Verlauf misst alle 10 s),
  // statt selbst neu zu messen. Das dauert unter Windows unter Last mehrere Sekunden.
  const measure = deps.statsProvider ?? createStatsProvider();
  let lastStats: { at: number; value: SystemStats } | null = null;
  const statsProvider: StatsProvider = async () => {
    const value = await measure();
    lastStats = { at: Date.now(), value };
    return value;
  };
  const recentStats = () => (lastStats && Date.now() - lastStats.at < 30_000 ? Promise.resolve(lastStats.value) : statsProvider());
  const system = registerSystemRoutes(app, hub, statsProvider, prefs, {
    intervalMs: deps.statsIntervalMs,
    historySampleMs: deps.historySampleMs,
    db: deps.db,
    events,
    system: deps.system,
  });
  // Erst Insights anlegen, damit die App-Routen deine Starts und Stopps melden können.
  let onUserAction: ((id: string, action: 'start' | 'stop' | 'restart' | 'install') => void) | undefined;
  const appRoutes = deps.engine ? registerAppRoutes(app, deps.engine, hub, (id, action) => onUserAction?.(id, action)) : null;
  const services = registerServiceRoutes(app, { db: deps.db, prefs, events, engine: deps.engine, intervalMs: deps.checkIntervalMs });
  const internet = registerInternetRoutes(app, { db: deps.db, prefs, events, deps: deps.internet, intervalMs: deps.internetIntervalMs });
  const devices = registerDeviceRoutes(app, { db: deps.db, prefs, events, deps: deps.network ?? realScanDeps(deps.config.dataRoot), intervalMs: deps.scanIntervalMs });
  const statusSources: StatusSources = { db: deps.db, prefs, engine: deps.engine, stats: recentStats, services: services.list, internetOnline: internet.online, devices: devices.list };
  const aiConfig = createAiConfig(deps.db);
  const insightsStore = createInsightsStore(deps.db);
  // Abstürze und Neustarts landen nur im App-Verlauf, nicht im Protokoll: auch dort Bescheid geben.
  const addAppEvent = insightsStore.addEvent;
  insightsStore.addEvent = (e) => {
    addAppEvent(e);
    activity.notify();
  };
  const appNames = cachedNames(async () => new Map((deps.engine ? await deps.engine.list() : []).map((a) => [a.id, a.name] as const)));
  activity.register(appSource(deps.db, appNames));
  activity.register(serviceSource(deps.db, cachedNames(async () => new Map((await services.list()).map((s) => [s.id, s.name] as const)))));
  activity.register(internetSource(createNetStore(deps.db)));
  activity.register(deviceSource(deps.db));
  activity.register(loginSource(deps.db));
  registerActivityRoutes(app, activity);
  // Offene Browser bekommen die Übersicht neu, sobald es KI-Texte, Vorfälle oder Hinweise gibt.
  let pushing = false;
  // Letzte Übersicht für den Server-Monitor: der fragt alle 10 s, neu gebaut wird sie höchstens alle 30 s.
  const kioskStatusCache = createStatusCache(() => buildStatusReport(statusSources, insights), 30_000);
  const pushStatus = () => {
    if (pushing || hub.clientCount() === 0) return;
    pushing = true;
    void buildStatusReport(statusSources, insights)
      .then((data) => {
        kioskStatusCache.set(data);
        hub.broadcast({ type: 'status', data });
      })
      .catch((err: unknown) => app.log.warn({ err }, 'Statusübersicht konnte nicht verschickt werden'))
      .finally(() => (pushing = false));
  };
  const ai = createAiEngine({
    db: deps.db,
    store: insightsStore,
    config: aiConfig,
    providerFor: deps.aiProvider ?? ((apiKey, model) => createGeminiProvider({ apiKey, model })),
    onTexts: pushStatus,
    debounceMs: deps.aiDebounceMs,
    // Den Kopfsatz für „alles läuft“ nur holen, wenn jemand die Übersicht offen hat.
    // Der Server-Monitor zählt nicht: er zeigt keine KI-Texte.
    isWatched: () => hub.adminCount() > 0,
  });
  const insights = createInsights({ db: deps.db, store: insightsStore, sources: statusSources, engine: deps.engine, ai, config: aiConfig, push: pushStatus, intervalMs: deps.insightsIntervalMs ?? 30_000, incidentOpenAfterMs: deps.incidentOpenAfterMs });
  onUserAction = insights.userAction;
  app.decorate('insights', insights);
  app.decorate('mainframeSystem', { stats: recentStats, services: services.list });
  // Beim Öffnen gleich einmal nachsehen, statt bis zum nächsten Takt zu warten.
  if ((deps.insightsIntervalMs ?? 30_000) > 0) hub.onFirstClient(() => void insights.tick().catch(() => {}));
  app.addHook('onClose', async () => insights.stop());
  registerStatusRoutes(app, { ...statusSources, insights });
  registerAiRoutes(app, { config: aiConfig, ai, onChange: pushStatus });
  registerDiagnoseRoutes(app, { stats: recentStats, services: services.list, prefs, engine: deps.engine, deps: deps.diagnose ?? realDiagnoseDeps });
  let osRelease: string | null = null;
  try {
    osRelease = readFileSync('/etc/os-release', 'utf8');
  } catch {
    // Windows oder ohne os-release: dann steht dort die Plattform.
  }
  const osText = osLine(osRelease, process.platform);
  registerKioskRoutes(app, {
    kiosk,
    hub,
    snapshot: () =>
      buildKioskSnapshot({
        stats: recentStats,
        details: system.details,
        history: system.history,
        internetLast: internet.last,
        services: services.list,
        apps: async () => (deps.engine ? deps.engine.list() : []),
        usage: async () => (appRoutes ? appRoutes.usage() : ([] as AppUsage[])),
        events: () => events.list(),
        status: () => kioskStatusCache.get(),
        prefs: () => {
          const p = prefs.get();
          return { thresholds: p.thresholds, liveIntervalSec: p.liveIntervalSec };
        },
        info: () => ({
          hostname: os.hostname(),
          os: osText,
          ip: systemInfo(deps.config, 0).addresses[0]?.ip ?? null,
          version: mainframeVersion(),
        }),
      }),
    requirePassword: (pw) => requireAdminPassword(deps.db, pw),
  });
  for (const p of deps.plugins ?? []) await p(app);

  if (deps.config.webDistDir) {
    await app.register(fastifyStatic, { root: deps.config.webDistDir, wildcard: false });
  }
  app.setNotFoundHandler((req, reply) => {
    const path = req.url.split('?')[0]!;
    if (deps.config.webDistDir && req.method === 'GET' && !path.startsWith('/api/')) {
      return reply.type('text/html').sendFile('index.html');
    }
    return reply.code(404).send({ code: 'not_found', message: 'Gibt es nicht.' } satisfies ApiError);
  });

  return app;
}
