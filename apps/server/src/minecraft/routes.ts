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
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Transform, type Readable } from 'node:stream';
import { actionCommands, commandFailed, createSkinCache, isPlayerName, isUuid, listPlayers, OFFLINE_ACTIONS, parseListUuids, PLAYER_ACTIONS, playerDir, readStats, safeLevelName } from './players.ts';
import { isIp, liveVitals, readBannedIps, readChat } from './player-info.ts';
import { playerVitals, readNbt } from './nbt.ts';
import type { MinecraftBadges, MinecraftBannedIp, MinecraftChatLine, MinecraftPlayerAction, MinecraftPlayers, MinecraftPlayerVitals } from '@mainframe/shared';
import { USER_AGENT } from './logic.ts';
import { assignBadge, parseTeamList, readBadges, saveBadgeList, teamCommands } from './badges.ts';

export interface MinecraftDeps {
  fetchImpl?: typeof fetch;
  /** Eigene Adresse im Heimnetz (Tests). */
  lanAddress?: () => string | null;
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
          let levelLabel: string | null;
          try {
            // Entpackt nie mehr, als auf der Platte frei ist (1 GB bleibt übrig): schützt vor ZIP-Bomben.
            const free = fsInfo ? fsInfo.bavail * fsInfo.bsize - length - 1024 ** 3 : DEFAULT_WORLD_LIMITS.maxTotalBytes;
            levelLabel = (await extractWorld(zip, tmp, { ...DEFAULT_WORLD_LIMITS, maxTotalBytes: Math.max(0, Math.min(DEFAULT_WORLD_LIMITS.maxTotalBytes, free)) })).levelName;
          } catch (err) {
            if (err instanceof WorldZipError) throw new MainframeError('invalid_world', err.message, 400);
            throw err;
          }
          const stem = typeof req.query.file === 'string' ? req.query.file.replace(/\.zip$/i, '') : '';
          // Besitzer setzen, solange die Welt noch im geschützten Ordner liegt.
          const owner = await fs.stat(base);
          await chownTree(tmp, owner.uid, owner.gid).catch(() => app.events?.add('warn', 'Minecraft: Besitzer der neuen Welt ließ sich nicht setzen'));
          const name = await freeWorldName(base, levelLabel ?? (stem || 'welt'));
          await fs.rename(tmp, path.join(base, name));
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
    // Nach jedem Start (auch Weltwechsel) einmal nachziehen, sobald RCON antwortet.
    const badgeWatcher = setInterval(() => {
      void (async () => {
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
  };
}
