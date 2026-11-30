import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { MinecraftInfo } from '@mainframe/shared';
import type { AppEngine } from '../apps/engine.ts';
import { MainframeError } from '../errors.ts';
import { lanSubnet } from '../network/scanner.ts';
import { createMinecraftPrepare, fetchReleases, MINECRAFT_ID } from './logic.ts';
import { deleteMod, listMods, saveMod } from './mods.ts';
import fs from 'node:fs/promises';
import { assertRealDir, atomicWrite, readInside, readRegular } from './files.ts';
import { GAME_RULES, isPng64, parseGameRule, parseList, parseProperties, parseTps, updateProperties, validateGameRule, validateProperties, EDITABLE_PROPERTIES } from './props.ts';
import { archiveWorld, chownTree, freeWorldName, listWorlds, WORLD_NAME, worldLabel } from './worlds.ts';
import { DEFAULT_WORLD_LIMITS, extractWorld, WorldZipError } from './world-zip.ts';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Transform, type Readable } from 'node:stream';
import { actionCommands, commandFailed, createSkinCache, isPlayerName, isUuid, listPlayers, OFFLINE_ACTIONS, readAllStats, parseListUuids, PLAYER_ACTIONS, playerDir, readStats, safeLevelName } from './players.ts';
import { isIp, liveVitals, readBannedIps, readChat } from './player-info.ts';
import { playerVitals, readNbt } from './nbt.ts';
import type { MinecraftAdvancement, MinecraftMaintenance, MinecraftLeaderboard, MinecraftCrash, MinecraftHistory, MinecraftLeaderboardEntry, MinecraftBackup, MinecraftBackups, MinecraftBadges, MinecraftBannedIp, MinecraftChatLine, MinecraftPlayerAction, MinecraftPlayers, MinecraftPlayerVitals } from '@mainframe/shared';
import { USER_AGENT } from './logic.ts';
import { assignBadge, parseTeamList, readBadges, saveBadgeList, teamCommands } from './badges.ts';
import { backupSource } from './joins.ts';
import { backupDir, backupName, backupSlug, collectFiles, listBackups, parseBackupName, removeBackup, rotateBackups, worldFolders, writeBackupZip, type BackupPlace } from './backups.ts';
import { listDir, makeDir, MAX_FILE_UPLOAD, openForDownload, readText, removeEntry, renameEntry, splitPath, uploadFile, writeText } from './file-browser.ts';
import { dayKey, isDue, markRun, nextRun, readSchedules, saveSchedules, WINDOW_MIN } from './schedules.ts';
import { backupDays, readBackupLog, recordBackupRun } from './backup-log.ts';
import { baselineDay, readStatsDays, recordStatsDay } from './stats-days.ts';
import { germanTitles, readAdvancements } from './advancements.ts';
import { DEFAULT_MAINTENANCE_TEXT, kickCommand, kickTargets, MAINTENANCE_KEYS, maintenanceMotd, readMaintenance, saveMaintenance, validateMaintenanceText } from './maintenance.ts';
import { explainCrashReport, explainStartLog, listCrashReports, readCapped } from './crash.ts';
import { loadHistory, HISTORY_KEEP_MS, type History } from './history.ts';
import { broadcastCommand, MAX_BROADCAST_TEXT, nextBroadcast, readBroadcasts, saveBroadcasts } from './broadcasts.ts';

export interface MinecraftDeps {
  fetchImpl?: typeof fetch;
  /** Eigene Adresse im Heimnetz (Tests). */
  lanAddress?: () => string | null;
  /** Wohin Backups gehen. Fehlt es, gibt es keine Backups. label: wie der Ordner auf dem PC heißt. */
  backup?: BackupPlace & { label: string };
  /** Abstand der Zeitplan-Prüfung (Tests). */
  scheduleTickMs?: number;
  /** Abstand der Verlaufs-Messung (Tests), 0 = aus. Standard: eine Minute. */
  historyTickMs?: number;
}

const MAX_UPLOAD = 100 * 1024 * 1024;
// Welt-ZIPs: groß, aber nicht unbegrenzt. Platz: ZIP plus entpackt (bis etwa dreifach).
const MAX_WORLD_ZIP = 8 * 1024 ** 3;
const WORLD_SPACE_FACTOR = 4;
const MAX_ICON = 256 * 1024;
const MAX_PROPS = 1024 * 1024;

/** Versionsliste höchstens einmal pro Stunde bei Mojang holen. */
function cachedReleases(fetchImpl: typeof fetch) {
  let cache: { at: number; list: string[] } | null = null;
  return async () => {
    if (cache && Date.now() - cache.at < 60 * 60 * 1000) return cache.list;
    const list = await fetchReleases(fetchImpl);
    cache = { at: Date.now(), list };
    return list;
  };
}

/** Setzt den prepare-Hook und gibt die Routen als Plugin für buildApp zurück. */
export function registerMinecraft(engine: AppEngine, deps: MinecraftDeps = {}): (app: FastifyInstance) => void {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const releases = cachedReleases(fetchImpl);
  engine.hooks.set(MINECRAFT_ID, { ...engine.hooks.get(MINECRAFT_ID), prepare: createMinecraftPrepare({ fetchImpl, releases }) });
  const skin = createSkinCache(fetchImpl, USER_AGENT);
  const lanAddress = deps.lanAddress ?? (() => lanSubnet()?.self ?? null);

  return (app) => {
    const values = () => engine.values(MINECRAFT_ID);
    const modDir = (v: Record<string, string>) => (v.serverType === 'PAPER' ? 'plugins' : 'mods');
    const modPath = async () => path.join(engine.appDataDir(MINECRAFT_ID), modDir(await values()));
    const dataDir = () => engine.appDataDir(MINECRAFT_ID);
    const propsFile = () => path.join(dataDir(), 'server.properties');
    // Fehlt die Datei, ist sie leer. Jeder andere Lesefehler bricht ab, sonst würde Speichern alles andere löschen.
    const readProps = async () => (await readRegular(propsFile(), MAX_PROPS))?.toString('utf8') ?? '';
    // Zeitpunkt der letzten Änderung an Datei oder Icon; wirkt erst nach dem nächsten Start.
    let editedAt: number | null = null;
    const markEdited = () => { editedAt = Date.now(); };
    let worldBusy = false;
    // Lesen, ändern, schreiben nacheinander: zwei gleichzeitige Speicherungen würden sich sonst überschreiben.
    let propsQueue: Promise<unknown> = Promise.resolve();

    const installedApp = async () => {
      const me = (await engine.list()).find((a) => a.id === MINECRAFT_ID);
      if (!me) throw new MainframeError('not_installed', 'Der Minecraft-Server ist nicht eingerichtet.', 404);
      return me;
    };
    const startedAt = async (): Promise<number | null> => {
      const info = await engine.inspect(MINECRAFT_ID).catch(() => null);
      const at = info?.containers.find((c) => c.startedAt)?.startedAt;
      return at ? Date.parse(at) : null;
    };
    const restartNeeded = async (running: boolean) => {
      if (editedAt === null) return false;
      if (!running) return false;
      const at = await startedAt();
      return at === null || editedAt > at;
    };
    /** rcon-cli ohne Fehler nach außen: null, wenn der Server (noch) nicht antwortet. */
    const rcon = async (command: string): Promise<string | null> => {
      try {
        return await engine.exec(MINECRAFT_ID, 'minecraft', ['rcon-cli', command]);
      } catch {
        return null;
      }
    };
    const writeProps = (changes: Record<string, string>) => {
      const run = propsQueue.catch(() => {}).then(async () => {
        await atomicWrite(dataDir(), 'server.properties', updateProperties(await readProps(), changes), dataDir());
      });
      propsQueue = run;
      return run;
    };

    app.get('/api/minecraft/versions', async () => releases());

    app.get('/api/minecraft/info', async (): Promise<MinecraftInfo> => {
      const v = await values();
      const ip = lanAddress();
      return {
        address: ip ? `${ip}:${v.game}` : null,
        port: Number(v.game),
        serverType: v.serverType === 'PAPER' ? 'PAPER' : 'FABRIC',
        version: v.version ?? '',
        memory: v.memory ?? '',
        perfMods: v.perfMods === 'true',
        skippedMods: (v.modrinthSkipped ?? '').split(',').filter(Boolean),
        modDir: modDir(v),
      };
    });

    app.post<{ Body: { command?: unknown } }>('/api/minecraft/command', async (req) => {
      const raw = req.body?.command;
      const command = typeof raw === 'string' ? raw.trim().replace(/^\//, '') : '';
      if (!command) throw new MainframeError('invalid_input', 'Gib einen Befehl ein.', 400);
      if (command.length > 1000 || /[\r\n]/.test(command)) {
        throw new MainframeError('invalid_input', 'Der Befehl ist zu lang oder hat Zeilenumbrüche.', 400);
      }
      const me = (await engine.list()).find((a) => a.id === MINECRAFT_ID);
      if (!me) throw new MainframeError('not_installed', 'Der Minecraft-Server ist nicht eingerichtet.', 404);
      if (me.state !== 'running') throw new MainframeError('not_running', 'Der Server läuft gerade nicht.', 409);
      let output: string;
      try {
        output = await engine.exec(MINECRAFT_ID, 'minecraft', ['rcon-cli', command]);
      } catch (err) {
        if (err instanceof MainframeError) throw err;
        // RCON ist erst da, wenn der Server fertig geladen hat.
        throw new MainframeError('not_ready', 'Der Server startet noch. Versuch es gleich nochmal.', 409);
      }
      app.events?.add('info', `Minecraft: /${command.slice(0, 80)}`);
      return { output: output.trim() };
    });

    app.get('/api/minecraft/mods', async () => listMods(await modPath()));

    // Eigener Bereich, damit der Binär-Parser nur hier gilt (der Login-Schutz greift trotzdem).
    app.register(async (scope) => {
      scope.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_UPLOAD }, (_req, body, done) => done(null, body));
      scope.put<{ Params: { name: string } }>('/api/minecraft/mods/:name', { bodyLimit: MAX_UPLOAD }, async (req, reply) => {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new MainframeError('invalid_input', 'Die Datei ist leer.', 400);
        await saveMod(await modPath(), req.params.name, req.body, engine.appDataDir(MINECRAFT_ID));
        app.events?.add('info', `Minecraft: ${req.params.name} hochgeladen`);
        return reply.code(204).send();
      });
      scope.put('/api/minecraft/icon', { bodyLimit: MAX_ICON }, async (req, reply) => {
        await installedApp();
        if (!Buffer.isBuffer(req.body) || !isPng64(req.body)) throw new MainframeError('invalid_input', 'Das Icon muss ein PNG mit 64 × 64 Pixeln sein.', 400);
        await atomicWrite(dataDir(), 'server-icon.png', req.body, dataDir());
        markEdited();
        app.events?.add('info', 'Minecraft: Server-Icon geändert');
        return reply.code(204).send();
      });
    });

    app.delete<{ Params: { name: string } }>('/api/minecraft/mods/:name', async (req, reply) => {
      await deleteMod(await modPath(), req.params.name);
      app.events?.add('info', `Minecraft: ${req.params.name} gelöscht`);
      return reply.code(204).send();
    });

    app.put<{ Body: Record<string, unknown> | undefined }>('/api/minecraft/settings', async (req) => {
      const body = req.body ?? {};
      const input: Record<string, unknown> = {};
      for (const key of ['serverType', 'version', 'memory', 'perfMods'] as const) if (key in body) input[key] = body[key];
      // Der Container wird neu erzeugt: das ist dein Neustart, kein Absturz (Verlauf, Server-Monitor).
      app.insights?.userAction(MINECRAFT_ID, 'restart');
      try {
        const result = await engine.reconfigure(MINECRAFT_ID, input);
        app.events?.add('info', 'Minecraft: Einstellungen geändert');
        return result;
      } finally {
        app.hub.broadcast({ type: 'apps', data: await engine.list().catch(() => []) });
      }
    });

    app.get('/api/minecraft/properties', async () => {
      const me = await installedApp();
      const all = parseProperties(await readProps());
      const out: Record<string, string> = {};
      for (const key of Object.keys(EDITABLE_PROPERTIES)) {
        const v = all.get(key);
        if (v !== undefined) out[key] = v;
      }
      return { values: out, restartNeeded: await restartNeeded(me.state === 'running') };
    });

    app.put<{ Body: Record<string, unknown> | undefined }>('/api/minecraft/properties', async (req) => {
      const me = await installedApp();
      const changes = validateProperties(req.body ?? {});
      if (Object.keys(changes).length > 0) {
        await writeProps(changes);
        markEdited();
        app.events?.add('info', 'Minecraft: Eigenschaften geändert');
      }
      return { restartNeeded: await restartNeeded(me.state === 'running') };
    });

    app.get('/api/minecraft/icon', async (_req, reply) => {
      await installedApp();
      const buf = await readRegular(path.join(dataDir(), 'server-icon.png'), MAX_ICON);
      if (!buf) throw new MainframeError('not_found', 'Es gibt noch kein Icon.', 404);
      return reply.header('cache-control', 'no-store').type('image/png').send(buf);
    });

    app.delete('/api/minecraft/icon', async (_req, reply) => {
      await installedApp();
      await fs.rm(path.join(dataDir(), 'server-icon.png'), { force: true });
      markEdited();
      return reply.code(204).send();
    });

    app.get('/api/minecraft/gamerules', async () => {
      const me = await installedApp();
      if (me.state !== 'running') throw new MainframeError('not_running', 'Spielregeln gehen nur, während der Server läuft.', 409);
      const names = Object.keys(GAME_RULES);
      const outputs = await Promise.all(names.map((n) => rcon(`gamerule ${n}`)));
      if (outputs.every((o) => o === null)) throw new MainframeError('not_ready', 'Der Server startet noch. Versuch es gleich nochmal.', 409);
      const rules: Record<string, string> = {};
      names.forEach((n, i) => {
        const v = outputs[i] === null ? null : parseGameRule(outputs[i]!);
        if (v !== null) rules[n] = v;
      });
      return rules;
    });

    app.put<{ Body: { name?: unknown; value?: unknown } | undefined }>('/api/minecraft/gamerules', async (req) => {
      const me = await installedApp();
      const { name, value } = validateGameRule(req.body?.name, req.body?.value);
      if (me.state !== 'running') throw new MainframeError('not_running', 'Spielregeln gehen nur, während der Server läuft.', 409);
      const out = await rcon(`gamerule ${name} ${value}`);
      if (out === null) throw new MainframeError('not_ready', 'Der Server startet noch. Versuch es gleich nochmal.', 409);
      app.events?.add('info', `Minecraft: Spielregel ${name} = ${value}`);
      return { name, value };
    });

    app.get('/api/minecraft/status', async () => {
      const me = await installedApp();
      const running = me.state === 'running';
      const [list, tick, at] = running ? await Promise.all([rcon('list'), rcon('tick query'), startedAt()]) : [null, null, null];
      const players = list === null ? null : parseList(list);
      return {
        online: players?.online ?? null,
        max: players?.max ?? null,
        tps: tick === null ? null : parseTps(tick),
        startedAt: at === null ? null : new Date(at).toISOString(),
        restartNeeded: await restartNeeded(running),
      };
    });

    app.get('/api/minecraft/worlds', async () => {
      await installedApp();
      const props = parseProperties(await readProps());
      const level = props.get('level-name') || 'world';
      return { ...(await listWorlds(dataDir(), level)), seed: props.get('level-seed') ?? '' };
    });

    app.post<{ Body: { seed?: unknown } | undefined }>('/api/minecraft/world/new', async (req) => {
      const raw = req.body?.seed ?? '';
      if (typeof raw !== 'string' || raw.length > 64 || /[\r\n]/.test(raw)) {
        throw new MainframeError('invalid_input', 'Der Seed darf höchstens 64 Zeichen haben.', 400);
      }
      await installedApp();
      if (worldBusy) throw new MainframeError('busy', 'Es wird schon eine neue Welt erzeugt.', 409);
      worldBusy = true;
      try {
        const level = parseProperties(await readProps()).get('level-name') || 'world';
        if (!/^[A-Za-z0-9_-]+$/.test(level)) throw new MainframeError('invalid_input', 'Der Weltname in server.properties ist ungewöhnlich, so mache ich da nichts.', 400);
        // Eigener Stopp und Start, kein Absturz (Verlauf, Server-Monitor).
        app.insights?.userAction(MINECRAFT_ID, 'stop');
        // Exklusiv: solange laufen kein Start, Neustart oder Ändern dazwischen, die Welt wird nur bei gestopptem Server verschoben.
        const { result: archived, wasRunning } = await engine.withStopped(MINECRAFT_ID, async () => {
          const moved = await archiveWorld(dataDir(), level);
          await writeProps({ 'level-seed': raw.trim() });
          app.insights?.userAction(MINECRAFT_ID, 'start');
          return moved;
        });
        app.events?.add('info', archived ? `Minecraft: neue Welt, alte liegt in ${archived}` : 'Minecraft: neue Welt');
        return { archived, started: wasRunning };
      } finally {
        worldBusy = false;
        app.hub.broadcast({ type: 'apps', data: await engine.list().catch(() => []) });
      }
    });

    const levelName = async () => safeLevelName(parseProperties(await readProps()).get('level-name'));

    // Welt wechseln: nur level-name ändern, keine Welt wird verschoben oder gelöscht.
    app.post<{ Body: { name?: unknown } | undefined }>('/api/minecraft/world/switch', async (req) => {
      const name = req.body?.name;
      if (typeof name !== 'string' || !WORLD_NAME.test(name)) throw new MainframeError('invalid_input', 'Diesen Weltnamen kenne ich nicht.', 400);
      await installedApp();
      const dir = path.join(dataDir(), name);
      const st = await fs.lstat(dir).catch(() => null);
      if (!st?.isDirectory()) throw new MainframeError('not_found', 'Diese Welt gibt es nicht mehr.', 404);
      if (!(await fs.lstat(path.join(dir, 'level.dat')).catch(() => null))?.isFile()) throw new MainframeError('invalid_input', 'In dem Ordner ist keine Welt (level.dat fehlt).', 400);
      if (worldBusy) throw new MainframeError('busy', 'Gerade passiert schon etwas mit den Welten.', 409);
      worldBusy = true;
      try {
        if ((await levelName()) === name) return { started: false, current: name };
        app.insights?.userAction(MINECRAFT_ID, 'stop');
        const { wasRunning } = await engine.withStopped(MINECRAFT_ID, async () => {
          await writeProps({ 'level-name': name });
          app.insights?.userAction(MINECRAFT_ID, 'start');
        });
        app.events?.add('info', `Minecraft: Welt gewechselt zu ${name}`);
        return { started: wasRunning, current: name };
      } finally {
        worldBusy = false;
        app.hub.broadcast({ type: 'apps', data: await engine.list().catch(() => []) });
      }
    });

    // Hochladen und Entpacken passieren außerhalb des Datenordners in einem Ordner nur für root:
    // der Minecraft-Prozess (UID 1000) kann dort nichts umbiegen. Erst fertig und mit Besitzer wird verschoben.
    const stagingDir = () => path.join(path.dirname(dataDir()), '.mainframe-staging');
    // Reste eines abgebrochenen Uploads (Neustart mittendrin) wegräumen.
    void fs.rm(stagingDir(), { recursive: true, force: true }).catch(() => {});

    /**
     * Welt-ZIP sicher nach tmp (im Staging-Ordner) entpacken, Besitzer setzen und unter einem freien
     * Namen in den Datenordner legen. Nichts Vorhandenes wird überschrieben. Liefert den Ordnernamen.
     */
    const importWorldZip = async (zip: string, tmp: string, stem: string, zipBytes: number, preferStem = false): Promise<string> => {
      const base = dataDir();
      const fsInfo = await fs.statfs(base).catch(() => null);
      let levelLabel: string | null;
      try {
        // Entpackt nie mehr, als auf der Platte frei ist (1 GB bleibt übrig): schützt vor ZIP-Bomben.
        const free = fsInfo ? fsInfo.bavail * fsInfo.bsize - zipBytes - 1024 ** 3 : DEFAULT_WORLD_LIMITS.maxTotalBytes;
        levelLabel = (await extractWorld(zip, tmp, { ...DEFAULT_WORLD_LIMITS, maxTotalBytes: Math.max(0, Math.min(DEFAULT_WORLD_LIMITS.maxTotalBytes, free)) })).levelName;
      } catch (err) {
        if (err instanceof WorldZipError) throw new MainframeError('invalid_world', err.message, 400);
        throw err;
      }
      // Besitzer setzen, solange die Welt noch im geschützten Ordner liegt.
      const owner = await fs.stat(base);
      await chownTree(tmp, owner.uid, owner.gid).catch(() => app.events?.add('warn', 'Minecraft: Besitzer der neuen Welt ließ sich nicht setzen'));
      const name = await freeWorldName(base, (preferStem && stem) || levelLabel || stem || 'welt');
      await fs.rename(tmp, path.join(base, name));
      return name;
    };

    // Welt hochladen: ZIP als Strom auf die Platte, sicher entpacken, als eigener Ordner ablegen.
    app.register(async (scope) => {
      scope.addContentTypeParser('application/zip', (_req, payload, done) => done(null, payload));
      scope.put<{ Querystring: { file?: string } }>('/api/minecraft/worlds/upload', { bodyLimit: MAX_WORLD_ZIP }, async (req) => {
        await installedApp();
        const length = Number(req.headers['content-length']);
        if (!Number.isFinite(length) || length <= 0) throw new MainframeError('invalid_input', 'Die Datei ist leer.', 400);
        if (length > MAX_WORLD_ZIP) throw new MainframeError('too_large', 'Die Welt ist größer als 8 GB. So groß geht es nicht.', 413);
        const base = dataDir();
        await assertRealDir(base);
        const fsInfo = await fs.statfs(base).catch(() => null);
        if (fsInfo && fsInfo.bavail * fsInfo.bsize < length * WORLD_SPACE_FACTOR) {
          throw new MainframeError('no_space', 'Auf dem Server ist nicht genug Platz für diese Welt.', 507);
        }
        if (worldBusy) throw new MainframeError('busy', 'Gerade passiert schon etwas mit den Welten.', 409);
        worldBusy = true;
        const id = randomUUID();
        const staging = stagingDir();
        const zip = path.join(staging, `${id}.zip`);
        const tmp = path.join(staging, id);
        try {
          await fs.mkdir(staging, { recursive: true, mode: 0o700 });
          await fs.chmod(staging, 0o700);
          await assertRealDir(staging);
          let seen = 0;
          // Nicht mehr annehmen als angekündigt: schützt die Platte vor endlosen Uploads.
          const cap = new Transform({
            transform(chunk: Buffer, _enc, cb) {
              seen += chunk.length;
              if (seen > length || seen > MAX_WORLD_ZIP) cb(new MainframeError('too_large', 'Die Datei ist größer als angekündigt.', 413));
              else cb(null, chunk);
            },
          });
          await pipeline(req.body as Readable, cap, createWriteStream(zip, { flags: 'wx' }));
          const stem = typeof req.query.file === 'string' ? req.query.file.replace(/\.zip$/i, '') : '';
          const name = await importWorldZip(zip, tmp, stem, length);
          app.events?.add('info', `Minecraft: Welt ${name} hochgeladen`);
          return { name, label: await worldLabel(path.join(base, name)) };
        } finally {
          worldBusy = false;
          await fs.rm(zip, { force: true }).catch(() => {});
          await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
        }
      });
    });

    app.get('/api/minecraft/players', async (): Promise<MinecraftPlayers> => {
      const me = await installedApp();
      const running = me.state === 'running';
      const list = running ? await rcon('list uuids') : null;
      const props = parseProperties(await readProps());
      return {
        running,
        whitelistOn: props.get('white-list') === 'true',
        players: await listPlayers(dataDir(), await levelName(), list === null ? null : parseListUuids(list)),
      };
    });

    const maintenanceView = async (): Promise<MinecraftMaintenance> => {
      const me = await installedApp();
      const m = await readMaintenance(badgeDir());
      return { on: !!m, since: m?.since ?? null, message: m?.message ?? DEFAULT_MAINTENANCE_TEXT, restartNeeded: await restartNeeded(me.state === 'running') };
    };
    app.get('/api/minecraft/maintenance', maintenanceView);

    app.put<{ Body: { on?: unknown; message?: unknown } | undefined }>('/api/minecraft/maintenance', async (req) => {
      const me = await installedApp();
      const on = req.body?.on;
      if (typeof on !== 'boolean') throw new MainframeError('invalid_input', 'on muss an oder aus sein.');
      const running = me.state === 'running';
      const current = await readMaintenance(badgeDir());
      if (on) {
        const message = validateMaintenanceText(req.body?.message);
        const props = parseProperties(await readProps());
        // Beim zweiten Einschalten (neuer Hinweis) die ursprünglichen Werte behalten.
        const saved = current?.saved ?? Object.fromEntries(MAINTENANCE_KEYS.map((k) => [k, props.get(k) ?? null])) as Record<(typeof MAINTENANCE_KEYS)[number], string | null>;
        await saveMaintenance(badgeDir(), { since: current?.since ?? Date.now(), message, saved });
        await writeProps({ motd: maintenanceMotd(message), 'white-list': 'true', 'enforce-whitelist': 'true' });
        markEdited();
        if (running) {
          await rcon('whitelist on');
          const list = await rcon('list uuids');
          const players = await listPlayers(dataDir(), await levelName(), list === null ? null : parseListUuids(list));
          for (const name of kickTargets(players)) if (isPlayerName(name)) await rcon(kickCommand(name, message));
        }
        if (!current) app.events?.add('info', 'Minecraft: Wartung gestartet');
      } else if (current) {
        const s = current.saved;
        await writeProps({ motd: s.motd ?? 'A Minecraft Server', 'white-list': s['white-list'] ?? 'false', 'enforce-whitelist': s['enforce-whitelist'] ?? 'false' });
        markEdited();
        if (running && s['white-list'] !== 'true') await rcon('whitelist off');
        await saveMaintenance(badgeDir(), null);
        app.events?.add('info', 'Minecraft: Wartung beendet');
      }
      return maintenanceView();
    });

    app.get('/api/minecraft/advancements', async (): Promise<MinecraftAdvancement[]> => {
      await installedApp();
      const level = await levelName();
      const names = new Map((await listPlayers(dataDir(), level, null)).map((p) => [p.uuid, p.name]));
      const titles = await germanTitles(badgeDir(), (await values()).version ?? '', deps.fetchImpl ?? fetch);
      return readAdvancements(path.join(dataDir(), level), names, titles, 40);
    });

    app.get('/api/minecraft/leaderboard', async (): Promise<MinecraftLeaderboard> => {
      await installedApp();
      const players: MinecraftLeaderboardEntry[] = await readAllStats(dataDir(), await levelName());
      // Erster Stand des Tages auch hier, damit die Aufsteiger nicht erst auf den Takt warten.
      await recordStatsDay(badgeDir(), dayKey(new Date()), players).catch(() => {});
      const base = baselineDay(await readStatsDays(badgeDir()), dayKey(new Date()));
      return { players, baseline: base ? { day: base.day, stats: base.stats } : null };
    });

    app.get<{ Params: { uuid: string } }>('/api/minecraft/players/:uuid/stats', async (req) => {
      await installedApp();
      const stats = await readStats(dataDir(), await levelName(), req.params.uuid);
      if (!stats) throw new MainframeError('not_found', 'Für diesen Spieler gibt es noch keine Statistik.', 404);
      return stats;
    });

    // Spieler über die UUID finden (Name kann sich ändern).
    const knownPlayer = async (uuid: string) => {
      if (!isUuid(uuid)) throw new MainframeError('invalid_input', 'Ungültige Spieler-ID.', 400);
      const me = await installedApp();
      const list = me.state === 'running' ? await rcon('list uuids') : null;
      const players = await listPlayers(dataDir(), await levelName(), list === null ? null : parseListUuids(list));
      const p = players.find((x) => x.uuid === uuid.toLowerCase());
      if (!p) throw new MainframeError('not_found', 'Diesen Spieler kennt der Server nicht.', 404);
      return p;
    };

    app.get<{ Params: { uuid: string } }>('/api/minecraft/players/:uuid/vitals', async (req): Promise<MinecraftPlayerVitals> => {
      const p = await knownPlayer(req.params.uuid);
      if (p.online) return liveVitals(p.name, rcon);
      // Offline: Stand beim letzten Speichern aus playerdata/<uuid>.dat.
      const lv = await levelName();
      const buf = await readInside(dataDir(), [lv, ...(await playerDir(dataDir(), lv, 'data')), `${p.uuid}.dat`], 4 * 1024 * 1024).catch(() => null);
      if (!buf) throw new MainframeError('not_found', 'Für diesen Spieler gibt es noch keine Spielerdatei.', 404);
      try {
        return { live: false, ...playerVitals(readNbt(buf)) };
      } catch {
        throw new MainframeError('unreadable', 'Die Spielerdatei lässt sich nicht lesen.', 422);
      }
    });

    app.get<{ Params: { uuid: string } }>('/api/minecraft/players/:uuid/chat', async (req): Promise<MinecraftChatLine[]> => {
      const p = await knownPlayer(req.params.uuid);
      return readChat(dataDir(), p.name);
    });

    app.get('/api/minecraft/banned-ips', async (): Promise<MinecraftBannedIp[]> => {
      await installedApp();
      return readBannedIps(dataDir());
    });

    app.post<{ Body: { ip?: unknown } | undefined }>('/api/minecraft/banned-ips/pardon', async (req) => {
      const ip = req.body?.ip;
      if (!isIp(ip)) throw new MainframeError('invalid_input', 'Das ist keine IP-Adresse.', 400);
      const me = await installedApp();
      if (me.state !== 'running') throw new MainframeError('not_running', 'Das geht nur, während der Server läuft.', 409);
      const out = await rcon(`pardon-ip ${ip}`);
      if (out === null) throw new MainframeError('not_ready', 'Der Server hat nicht geantwortet. Versuch es gleich nochmal.', 409);
      if (commandFailed(out)) throw new MainframeError('command_failed', `Minecraft sagt: ${out.trim().slice(0, 200)}`, 409);
      app.events?.add('info', 'Minecraft: IP entbannt');
      return { ok: true };
    });

    app.get<{ Params: { uuid: string } }>('/api/minecraft/skins/:uuid', async (req, reply) => {
      const png = await skin(req.params.uuid);
      if (!png) throw new MainframeError('not_found', 'Kein Skin gefunden.', 404);
      return reply.header('cache-control', 'private, max-age=21600').type('image/png').send(png);
    });

    app.post<{ Params: { name: string }; Body: { action?: unknown; target?: unknown; uuid?: unknown } | undefined }>('/api/minecraft/players/:name/action', async (req) => {
      const { name } = req.params;
      const action = req.body?.action;
      const uuid = req.body?.uuid;
      if (!isUuid(uuid)) throw new MainframeError('invalid_input', 'Ungültige Spieler-ID.', 400);
      if (!PLAYER_ACTIONS.includes(action as MinecraftPlayerAction)) throw new MainframeError('invalid_input', 'Unbekannte Aktion.', 400);
      const target = typeof req.body?.target === 'string' ? req.body.target : undefined;
      const commands = actionCommands(action as MinecraftPlayerAction, name, target);
      const me = await installedApp();
      if (me.state !== 'running') throw new MainframeError('not_running', 'Das geht nur, während der Server läuft.', 409);
      const list = await rcon('list uuids');
      if (list === null) throw new MainframeError('not_ready', 'Der Server startet noch. Versuch es gleich nochmal.', 409);
      // Spielmodus, Heilen, Streiche usw. nur bei Spielern, die gerade da sind.
      const needsOnline = !OFFLINE_ACTIONS.includes(action as MinecraftPlayerAction);
      const online = parseListUuids(list).map((p) => p.name.toLowerCase());
      if (needsOnline && !online.includes(name.toLowerCase())) throw new MainframeError('not_online', `${name} ist gerade nicht online.`, 409);
      if (action === 'tp' && !online.includes(target!.toLowerCase())) throw new MainframeError('not_online', `${target} ist gerade nicht online.`, 409);
      // Befehle gehen per Name. Der Name muss zu genau dieser UUID gehören, sonst trifft es nach einer Umbenennung den Falschen.
      const known = await listPlayers(dataDir(), await levelName(), parseListUuids(list));
      const same = known.filter((p) => p.name.toLowerCase() === name.toLowerCase());
      const me2 = same.find((p) => p.uuid === uuid.toLowerCase());
      if (!me2 || (same.length > 1 && !me2.online)) {
        throw new MainframeError('ambiguous', `Der Name ${name} gehört gerade nicht eindeutig zu diesem Spieler. Lade die Liste neu.`, 409);
      }
      const outputs: string[] = [];
      for (const c of commands) {
        const out = await rcon(c);
        if (out === null) throw new MainframeError('not_ready', 'Der Server hat nicht geantwortet. Versuch es gleich nochmal.', 409);
        if (commandFailed(out)) throw new MainframeError('command_failed', `Minecraft sagt: ${out.trim().slice(0, 200)}`, 409);
        outputs.push(out.trim());
      }
      app.events?.add('info', `Minecraft: ${action} ${name}${action === 'tp' && target && isPlayerName(target) ? ` → ${target}` : ''}`);
      return { output: outputs.join('\n') };
    });

    // Badges: liegen neben dem Datenordner, im Spiel als Teams.
    const badgeDir = () => path.dirname(dataDir());
    let badgeQueue: Promise<unknown> = Promise.resolve();
    let badgesAppliedFor: number | null = null;
    /** Teams im Spiel angleichen. false: Server aus oder antwortet nicht (dann beim nächsten Start). */
    const applyBadges = (): Promise<boolean> => {
      const run = badgeQueue.catch(() => {}).then(async () => {
        const me = (await engine.list()).find((a) => a.id === MINECRAFT_ID);
        if (me?.state !== 'running') return false;
        const list = await rcon('team list');
        if (list === null) return false;
        for (const c of teamCommands(await readBadges(badgeDir()), parseTeamList(list))) {
          if ((await rcon(c)) === null) return false;
        }
        badgesAppliedFor = await startedAt();
        return true;
      });
      badgeQueue = run;
      return run;
    };
    // Mainframe spricht über RCON mit dem Server (Badges, Nachrichten). Sonst sähen Admins jeden
    // dieser Befehle als „[Rcon: …]“ im Chat. Wirkt ab dem nächsten Start.
    const quietRcon = async () => {
      const props = await readProps().catch(() => null);
      if (props === null || props === '' || parseProperties(props).get('broadcast-rcon-to-ops') === 'false') return;
      await writeProps({ 'broadcast-rcon-to-ops': 'false' });
    };
    void quietRcon().catch(() => {});
    // Nach jedem Start (auch Weltwechsel) einmal nachziehen, sobald RCON antwortet.
    const badgeWatcher = setInterval(() => {
      void (async () => {
        await quietRcon().catch(() => {});
        const at = await startedAt();
        if (at === null || at === badgesAppliedFor) return;
        const data = await readBadges(badgeDir());
        if (data.badges.length === 0) { badgesAppliedFor = at; return; }
        await applyBadges();
      })().catch(() => {});
    }, 20_000);
    badgeWatcher.unref?.();
    app.addHook('onClose', async () => clearInterval(badgeWatcher));

    app.get('/api/minecraft/badges', async (): Promise<MinecraftBadges> => {
      await installedApp();
      return readBadges(badgeDir());
    });

    app.put<{ Body: { badges?: unknown } | undefined }>('/api/minecraft/badges', async (req) => {
      await installedApp();
      const saved = await saveBadgeList(badgeDir(), req.body?.badges);
      app.events?.add('info', 'Minecraft: Badges geändert');
      return { ...saved, applied: await applyBadges() };
    });

    app.put<{ Params: { uuid: string }; Body: { badge?: unknown } | undefined }>('/api/minecraft/players/:uuid/badge', async (req) => {
      const p = await knownPlayer(req.params.uuid);
      const saved = await assignBadge(badgeDir(), p.uuid, p.name, req.body?.badge ?? null);
      return { ...saved, applied: await applyBadges() };
    });

    // Backups auf der USB-Festplatte und Zeitpläne. Teilen sich worldBusy mit den Welt-Aktionen.
    const place = deps.backup ?? null;
    let backupRunning = false;
    let backupError: string | null = null;
    const backupsDir = async (create: boolean) => {
      if (!place) throw new MainframeError('disk_missing', 'Für Backups ist keine Festplatte eingerichtet.', 409);
      return backupDir(place, create);
    };
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref?.());
    /** Ein Backup der aktuellen Welt. Läuft der Server, schreibt er währenddessen nichts (save-off). */
    const runBackup = async (kind: MinecraftBackup['kind']): Promise<MinecraftBackup | null> => {
      if (worldBusy) throw new MainframeError('busy', 'Gerade passiert schon etwas mit den Welten.', 409);
      worldBusy = true;
      backupRunning = true;
      let saveOff = false;
      try {
        const dir = (await backupsDir(true))!;
        const base = dataDir();
        await assertRealDir(base);
        const level = await levelName();
        const folders = await worldFolders(base, level);
        if (folders.length === 0) throw new MainframeError('not_found', 'Es gibt noch keine Welt zum Sichern.', 404);
        const me = await installedApp();
        const running = me.state === 'running';
        // Automatisch und Server aus: nur sichern, wenn sich seit dem letzten Backup etwas geändert hat.
        if (kind === 'auto' && !running) {
          const levelDat = await fs.lstat(path.join(base, level, 'level.dat')).catch(() => null);
          const last = (await listBackups(dir)).find((b) => b.world === backupSlug(level));
          if (levelDat && last && Date.parse(last.at) > levelDat.mtimeMs) return null;
        }
        const { bytes } = await collectFiles(base, folders);
        const space = await fs.statfs(dir).catch(() => null);
        if (space && space.bavail * space.bsize < bytes + 512 * 1024 ** 2) {
          throw new MainframeError('no_space', 'Auf der Festplatte ist nicht genug Platz für das Backup.', 507);
        }
        if (running) {
          if ((await rcon('save-off')) === null) throw new MainframeError('not_ready', 'Der Server hat nicht geantwortet. Versuch es gleich nochmal.', 409);
          saveOff = true;
          if ((await rcon('save-all flush')) === null) throw new MainframeError('not_ready', 'Der Server hat nicht geantwortet. Versuch es gleich nochmal.', 409);
        }
        const name = backupName(level, kind);
        const size = await writeBackupZip(base, folders, dir, name);
        if (saveOff) { await rcon('save-on'); saveOff = false; }
        if (kind === 'auto') {
          const keep = (await readSchedules(badgeDir())).backup.keep;
          await rotateBackups(dir, keep).catch(() => app.events?.add('warn', 'Minecraft: alte Backups ließen sich nicht aufräumen'));
        }
        app.events?.add('info', `Minecraft: Backup ${name}`);
        backupError = null;
        return (await listBackups(dir)).find((b) => b.name === name) ?? null;
      } finally {
        // Immer wieder einschalten, sonst speichert der Server nie mehr.
        if (saveOff) await rcon('save-on');
        worldBusy = false;
        backupRunning = false;
      }
    };
    /** Im Hintergrund, damit eine große Welt nicht an der Zeitgrenze der Anfrage scheitert. */
    const startBackup = (kind: MinecraftBackup['kind']) => {
      if (worldBusy) throw new MainframeError('busy', 'Gerade passiert schon etwas mit den Welten.', 409);
      const job = runBackup(kind);
      // Ins Tagebuch für den 14-Tage-Streifen. null: nichts geändert, also kein Lauf.
      job.then((b) => (b ? recordBackupRun(badgeDir(), true) : undefined), (err: unknown) => {
        const msg = err instanceof MainframeError ? err.message : 'Das Backup ist fehlgeschlagen.';
        if (msg !== backupError) app.events?.add('warn', `Minecraft: Backup fehlgeschlagen: ${msg}`);
        backupError = msg;
        return recordBackupRun(badgeDir(), false);
      }).catch(() => {});
      return job;
    };

    let restartPending = false;
    const say = (text: string) => rcon(`tellraw @a ${JSON.stringify([{ text: '[Mainframe] ', color: 'gold' }, { text, color: 'yellow' }])}`);
    const scheduledRestart = async () => {
      restartPending = true;
      try {
        await say('Der Server startet in 1 Minute neu.');
        await sleep(50_000);
        await say('Neustart in 10 Sekunden.');
        await sleep(10_000);
        // Ein laufendes Backup erst fertig werden lassen (höchstens 30 Minuten).
        for (let i = 0; worldBusy && i < 360; i++) await sleep(5000);
        const me = await installedApp();
        // Nie einen gestoppten Server starten.
        if (me.state !== 'running' || me.busy || worldBusy) return;
        app.insights?.userAction(MINECRAFT_ID, 'restart');
        await engine.restart(MINECRAFT_ID);
        app.events?.add('info', 'Minecraft: geplanter Neustart');
      } finally {
        restartPending = false;
      }
    };
    // Geplante Nachrichten: Zeiten nur im Speicher. Nach einem Neustart von Mainframe beginnt der Abstand neu.
    const broadcastLast = new Map<string, number>();
    let broadcastAny = 0;
    const tickBroadcasts = async (now: number) => {
      const list = await readBroadcasts(badgeDir());
      const me = (await engine.list()).find((a) => a.id === MINECRAFT_ID);
      if (me?.state !== 'running' || me.busy) {
        // Server aus: Abstand beim nächsten Start neu beginnen, sonst kämen alle Nachrichten auf einmal.
        broadcastLast.clear();
        return;
      }
      const next = nextBroadcast(list, broadcastLast, broadcastAny, now);
      if (!next) return;
      const counts = parseList((await rcon('list')) ?? '');
      // Niemand da: als gesendet zählen, damit sie nicht sofort beim ersten Spieler kommt.
      broadcastLast.set(next.id, now);
      if (!counts || counts.online === 0) return;
      if ((await rcon(broadcastCommand(next.text))) !== null) broadcastAny = now;
    };
    const tickSchedules = async (now = new Date()) => {
      if (!(await engine.list()).some((a) => a.id === MINECRAFT_ID)) return;
      await tickBroadcasts(now.getTime()).catch(() => {});
      const s = await readSchedules(badgeDir());
      if (s.backup.enabled && !worldBusy && isDue(now, s.backup.time, s.lastRun.backup, WINDOW_MIN.backup)) {
        // Erst bei Erfolg als erledigt merken: so versucht er es im Zeitfenster nochmal (Platte weg, Server startet gerade).
        await startBackup('auto').then(() => markRun(badgeDir(), 'backup', now), () => {});
      }
      if (s.restart.enabled && !restartPending && isDue(now, s.restart.time, s.lastRun.restart, WINDOW_MIN.restart)) {
        await markRun(badgeDir(), 'restart', now);
        const me = (await engine.list()).find((a) => a.id === MINECRAFT_ID);
        if (me?.state === 'running' && !me.busy) void scheduledRestart().catch(() => app.events?.add('warn', 'Minecraft: geplanter Neustart ging nicht'));
      }
    };
    const scheduleTimer = setInterval(() => void tickSchedules().catch(() => {}), deps.scheduleTickMs ?? 30_000);
    scheduleTimer.unref?.();
    app.addHook('onClose', async () => clearInterval(scheduleTimer));

    // Verlauf: Spieler, TPS und RAM einmal pro Minute. Datei erst beim ersten Bedarf laden.
    let history: Promise<History> | null = null;
    const getHistory = () => (history ??= loadHistory(badgeDir()));
    let historyTicks = 0;
    const sampleHistory = async () => {
      const me = (await engine.list()).find((a) => a.id === MINECRAFT_ID);
      if (!me) return;
      const h = await getHistory();
      const now = Date.now();
      if (me.state !== 'running' || me.busy) {
        h.gap(now);
      } else {
        const [list, tick, usage] = await Promise.all([rcon('list'), rcon('tick query'), engine.usage().catch(() => [])]);
        const players = list === null ? null : (parseList(list)?.online ?? null);
        const tps = tick === null ? null : parseTps(tick);
        const mem = usage.find((u) => u.appId === MINECRAFT_ID)?.memBytes;
        h.add({ at: now, players, tps: tps === null ? null : Math.round(tps * 10) / 10, memMb: mem ? Math.round(mem / 1024 ** 2) : null });
      }
      // Alle 5 Minuten auf die Platte, und beim Beenden.
      if (++historyTicks % 5 === 0) await h.flush();
      await watchCrashes().catch(() => {});
      // Einmal am Tag den Stand der Statistik merken (für die Aufsteiger der Woche).
      const today = dayKey(new Date(now));
      if (today !== statsDayDone) {
        statsDayDone = today;
        await recordStatsDay(badgeDir(), today, await readAllStats(dataDir(), await levelName())).catch(() => {});
      }
    };
    let statsDayDone = '';
    const historyMs = deps.historyTickMs ?? 60_000;
    if (historyMs > 0) {
      const historyTimer = setInterval(() => void sampleHistory().catch(() => {}), historyMs);
      historyTimer.unref?.();
      app.addHook('onClose', async () => {
        clearInterval(historyTimer);
        if (history) await (await history).flush();
      });
    }

    // Abstürze: der neueste Bericht der letzten 24 Stunden, oder ein Fehler beim Starten aus dem Log.
    const DAY = 24 * 3600_000;
    const seenFile = () => path.join(badgeDir(), 'mainframe-crash-seen.json');
    const readSeen = async () => {
      try { const id = (JSON.parse(await fs.readFile(seenFile(), 'utf8')) as { id?: unknown }).id; return typeof id === 'string' ? id : null; } catch { return null; }
    };
    const reportsOf = async () => {
      const base = dataDir();
      // Kein Link als crash-reports-Ordner: sonst läse Mainframe Dateien außerhalb.
      const st = await fs.lstat(path.join(base, 'crash-reports')).catch(() => null);
      return st?.isDirectory() ? listCrashReports(base) : [];
    };
    const currentCrash = async (): Promise<MinecraftCrash | null> => {
      const me = await installedApp();
      const base = dataDir();
      const now = Date.now();
      const reports = (await reportsOf()).filter((r) => now - r.mtime < DAY);
      const seen = await readSeen();
      if (me.state === 'error' || me.state === 'restarting') {
        const log = (await readCapped(path.join(base, 'logs', 'latest.log'), true)) ?? '';
        const docker = (await engine.inspect(MINECRAFT_ID).catch(() => null))?.logs.join('\n') ?? '';
        const cause = explainStartLog(`${log}\n${docker}`);
        if (cause) {
          const id = `log:${createHash('sha1').update(cause.title).digest('hex').slice(0, 12)}`;
          return { id, at: new Date(now).toISOString(), ...cause, source: 'log', file: null, recent: reports.length };
        }
      }
      const newest = reports[0];
      if (!newest || newest.name === seen) return null;
      const text = await readCapped(path.join(base, 'crash-reports', newest.name));
      if (!text) return null;
      return { id: newest.name, at: new Date(newest.mtime).toISOString(), ...explainCrashReport(text), source: 'crash-report', file: `crash-reports/${newest.name}`, recent: reports.length };
    };
    // Neuer Bericht: einmal in die Ereignisse von Mainframe. Beim ersten Blick nach dem Start nur merken.
    let lastReport: string | null | undefined;
    const watchCrashes = async () => {
      const newest = (await reportsOf())[0]?.name ?? null;
      if (lastReport !== undefined && newest && newest !== lastReport) {
        const c = await currentCrash().catch(() => null);
        app.events?.add('warn', `Minecraft abgestürzt: ${c?.title ?? 'siehe Absturzbericht'}`);
      }
      lastReport = newest;
    };

    app.get('/api/minecraft/crash', async () => ({ crash: await currentCrash() }));

    app.post<{ Body: { id?: unknown } }>('/api/minecraft/crash/dismiss', async (req) => {
      await installedApp();
      const id = req.body?.id;
      if (typeof id !== 'string' || !/^(crash-[\w.-]{1,80}\.txt|log:[0-9a-f]{12})$/.test(id)) throw new MainframeError('invalid_input', 'Diesen Absturz kenne ich nicht.', 400);
      const file = seenFile();
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify({ id }), { mode: 0o600 });
      await fs.rename(tmp, file);
      return { ok: true };
    });

    app.get<{ Querystring: { hours?: string } }>('/api/minecraft/history', async (req): Promise<MinecraftHistory> => {
      await installedApp();
      const hours = Number(req.query.hours ?? 24);
      const span = Number.isFinite(hours) && hours > 0 ? Math.min(hours * 3600_000, HISTORY_KEEP_MS) : HISTORY_KEEP_MS;
      const v = await values();
      const gb = /^(\d+)G$/i.exec(v.memory ?? '');
      return { points: (await getHistory()).since(Date.now() - span), memLimitMb: gb ? Number(gb[1]) * 1024 : null };
    });

    // Aktivität: die Zip-Dateien sind der Verlauf der Backups (ohne Festplatte keine).
    app.activity.register(backupSource(async () => {
      if (!place || !(await place.isMounted(place.mount))) return [];
      const dir = await backupsDir(false).catch(() => null);
      return dir ? listBackups(dir) : [];
    }));

    app.get('/api/minecraft/backups', async (): Promise<MinecraftBackups> => {
      await installedApp();
      const s = await readSchedules(badgeDir());
      const mounted = place ? await place.isMounted(place.mount) : false;
      let backups: MinecraftBackup[] = [];
      let freeBytes: number | null = null;
      let totalBytes: number | null = null;
      if (mounted) {
        const dir = await backupsDir(false).catch(() => null);
        if (dir) backups = await listBackups(dir);
        // Nur Zahlen der Platte lesen, nichts anderes darauf anfassen.
        const space = await fs.statfs(place!.mount).catch(() => null);
        freeBytes = space ? space.bavail * space.bsize : null;
        totalBytes = space ? space.blocks * space.bsize : null;
      }
      const now = new Date();
      const next = s.backup.enabled ? nextRun(now, s.backup.time, s.lastRun.backup, WINDOW_MIN.backup) : null;
      return {
        diskMounted: mounted, folder: deps.backup?.label ?? '', freeBytes, totalBytes, backups, busy: backupRunning,
        schedules: { backup: s.backup, restart: s.restart }, lastRun: s.lastRun, lastError: backupError,
        nextBackupAt: next ? next.toISOString() : null,
        days: backupDays(await readBackupLog(badgeDir()), backups, now),
      };
    });

    app.post('/api/minecraft/backups', async () => {
      await installedApp();
      await backupsDir(true);
      void startBackup('manuell').catch(() => {});
      return { started: true };
    });

    app.delete<{ Params: { name: string } }>('/api/minecraft/backups/:name', async (req) => {
      await installedApp();
      const dir = await backupsDir(false);
      if (!dir) throw new MainframeError('not_found', 'Dieses Backup gibt es nicht.', 404);
      await removeBackup(dir, req.params.name);
      app.events?.add('info', `Minecraft: Backup ${req.params.name} gelöscht`);
      return { ok: true };
    });

    // Wiederherstellen legt das Backup als eigene Welt neben die anderen. Gespielt wird sie erst mit „Spielen“.
    app.post<{ Params: { name: string } }>('/api/minecraft/backups/:name/restore', async (req) => {
      await installedApp();
      const info = parseBackupName(req.params.name);
      if (!info) throw new MainframeError('invalid_input', 'Das ist kein Backup von Mainframe.', 400);
      const dir = await backupsDir(false);
      const file = dir ? path.join(dir, req.params.name) : null;
      const st = file ? await fs.lstat(file).catch(() => null) : null;
      if (!file || !st?.isFile()) throw new MainframeError('not_found', 'Dieses Backup gibt es nicht.', 404);
      if (worldBusy) throw new MainframeError('busy', 'Gerade passiert schon etwas mit den Welten.', 409);
      worldBusy = true;
      const staging = stagingDir();
      const tmp = path.join(staging, randomUUID());
      try {
        await fs.mkdir(staging, { recursive: true, mode: 0o700 });
        await fs.chmod(staging, 0o700);
        await assertRealDir(staging);
        const d = info.at;
        const stem = `${info.world}-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const name = await importWorldZip(file, tmp, stem, st.size, true);
        app.events?.add('info', `Minecraft: Backup ${req.params.name} als Welt ${name} wiederhergestellt`);
        return { name, label: await worldLabel(path.join(dataDir(), name)) };
      } finally {
        worldBusy = false;
        await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
      }
    });

    app.put<{ Body: unknown }>('/api/minecraft/schedules', async (req) => {
      await installedApp();
      const s = await saveSchedules(badgeDir(), req.body);
      app.events?.add('info', 'Minecraft: Zeitpläne geändert');
      return { schedules: { backup: s.backup, restart: s.restart }, lastRun: s.lastRun };
    });
    app.get('/api/minecraft/broadcasts', async () => {
      await installedApp();
      return readBroadcasts(badgeDir());
    });

    app.put<{ Body: unknown }>('/api/minecraft/broadcasts', async (req) => {
      await installedApp();
      const list = await saveBroadcasts(badgeDir(), req.body);
      app.events?.add('info', 'Minecraft: Chat-Nachrichten geändert');
      return list;
    });

    // Einmal sofort senden, zum Ausprobieren.
    app.post<{ Body: { text?: unknown } }>('/api/minecraft/broadcasts/send', async (req) => {
      await installedApp();
      const raw = req.body?.text;
      const text = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim() : '';
      if (!text || text.length > MAX_BROADCAST_TEXT) throw new MainframeError('invalid_input', `Text mit höchstens ${MAX_BROADCAST_TEXT} Zeichen.`, 400);
      const me = await installedApp();
      if (me.state !== 'running') throw new MainframeError('not_running', 'Der Server ist aus.', 409);
      if ((await rcon(broadcastCommand(text))) === null) throw new MainframeError('not_ready', 'Der Server hat nicht geantwortet. Versuch es gleich nochmal.', 409);
      return { ok: true };
    });

    // Dateibrowser im Serverordner.
    const PROTECTED = ['server.properties', 'eula.txt'];
    const fileBase = async () => { await installedApp(); const b = dataDir(); await assertRealDir(b); return b; };
    const filePath = (q: unknown) => splitPath(q);
    app.get<{ Querystring: { path?: string } }>('/api/minecraft/files', async (req) => {
      const parts = filePath(req.query.path);
      return { path: parts.join('/'), entries: await listDir(await fileBase(), parts) };
    });
    app.get<{ Querystring: { path?: string } }>('/api/minecraft/files/content', async (req) => readText(await fileBase(), filePath(req.query.path)));
    app.put<{ Querystring: { path?: string }; Body: { text?: unknown; modified?: unknown } | undefined }>('/api/minecraft/files/content', async (req) => {
      const parts = filePath(req.query.path);
      const modified = await writeText(await fileBase(), parts, req.body?.text, req.body?.modified);
      if (parts.length === 1 && parts[0] === 'server.properties') markEdited();
      app.events?.add('info', `Minecraft: Datei ${parts.join('/')} gespeichert`);
      return { modified };
    });
    app.get<{ Querystring: { path?: string } }>('/api/minecraft/files/download', async (req, reply) => {
      const parts = filePath(req.query.path);
      const { handle, size } = await openForDownload(await fileBase(), parts);
      const name = parts.at(-1)!;
      return reply
        .header('content-length', size)
        .header('content-disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`)
        .type('application/octet-stream')
        .send(handle.createReadStream());
    });
    app.register(async (scope) => {
      scope.addContentTypeParser('application/octet-stream', (_req, payload, done) => done(null, payload));
      scope.put<{ Querystring: { path?: string; name?: string; overwrite?: string } }>('/api/minecraft/files/upload', { bodyLimit: MAX_FILE_UPLOAD }, async (req) => {
        const parts = filePath(req.query.path);
        const name = await uploadFile(await fileBase(), parts, req.query.name, req.body as Readable, Number(req.headers['content-length']), req.query.overwrite === '1');
        app.events?.add('info', `Minecraft: Datei ${[...parts, name].join('/')} hochgeladen`);
        return { name };
      });
    });
    app.post<{ Body: { path?: unknown; name?: unknown } | undefined }>('/api/minecraft/files/mkdir', async (req) => {
      return { name: await makeDir(await fileBase(), filePath(req.body?.path), req.body?.name) };
    });
    app.post<{ Body: { path?: unknown; name?: unknown } | undefined }>('/api/minecraft/files/rename', async (req) => {
      const parts = filePath(req.body?.path);
      const name = await renameEntry(await fileBase(), parts, req.body?.name, PROTECTED);
      app.events?.add('info', `Minecraft: ${parts.join('/')} umbenannt in ${name}`);
      return { name };
    });
    app.delete<{ Querystring: { path?: string } }>('/api/minecraft/files', async (req) => {
      const parts = filePath(req.query.path);
      await removeEntry(await fileBase(), parts, PROTECTED);
      app.events?.add('info', `Minecraft: ${parts.join('/')} gelöscht`);
      return { ok: true };
    });
  };
}
