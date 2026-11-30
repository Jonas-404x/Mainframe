import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { ComposeRunner } from '../src/apps/compose-runner.ts';
import type { DockerStatus } from '../src/apps/docker-status.ts';
import { createAppEngine } from '../src/apps/engine.ts';
import { createStateStore } from '../src/apps/state-store.ts';
import { loadCatalog } from '../src/catalog/loader.ts';
import { registerMinecraft, type MinecraftDeps } from '../src/minecraft/routes.ts';
import { setupAndLogin, testConfig, testDeps } from './helpers.ts';

const repoRoot = path.resolve(import.meta.dirname, '../../..');

class FakeCompose implements ComposeRunner {
  calls: string[] = [];
  execResult: string | Error = 'ok';
  execFn: ((args: string[]) => string) | null = null;
  async up(dir: string, opts?: { noStart?: boolean }) { this.calls.push(`up${opts?.noStart ? ' --no-start' : ''}`); }
  async down() { this.calls.push('down'); }
  /** Fake-Docker-Zustand: Start/Stopp ändern ihn wie echte Container. */
  state: { running: boolean } | null = null;
  async start() { this.calls.push('start'); if (this.state) this.state.running = true; }
  async stop() { this.calls.push('stop'); if (this.state) this.state.running = false; }
  async restart() { this.calls.push('restart'); }
  async exec(_dir: string, service: string, args: string[]) {
    this.calls.push(`exec ${service} ${JSON.stringify(args)}`);
    if (this.execFn) return this.execFn(args);
    if (this.execResult instanceof Error) throw this.execResult;
    return this.execResult;
  }
}

function fakeDocker(state: { running: boolean; startedAt?: string }): DockerStatus {
  return {
    ping: async () => true,
    containersByApp: async () => new Map(state.running ? [['minecraft', [{ state: 'running' }]]] : []),
    followLogs: async () => () => {},
    usage: async () => new Map(),
    df: async () => ({ Containers: [], Volumes: [] }),
    inspect: async () => ({ containers: state.startedAt ? [{ name: 'mc', state: 'running', health: null, restartCount: 0, exitCode: 0, oomKilled: false, startedAt: state.startedAt, ports: [] }] : [], logs: [] }),
  };
}

// Modrinth hat alles, Mojang kennt drei Versionen.
const fakeFetch = (async (url: string | URL) => {
  const u = String(url);
  if (u.includes('mojang')) {
    return new Response(JSON.stringify({ versions: [{ id: '26.3', type: 'release' }, { id: '26.4-pre-1', type: 'snapshot' }, { id: '26.2', type: 'release' }] }));
  }
  return new Response(JSON.stringify([{ id: 'x', version_type: 'release' }]));
}) as typeof fetch;

let dataRoot: string;
beforeEach(() => { dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-mc-')); });
// Jede App hat Timer (Insights, Hub): ohne close() stauen sie sich und spätere Tests laufen in den Timeout.
const openApps: { close(): Promise<unknown> }[] = [];
afterEach(async () => {
  await Promise.all(openApps.splice(0).map((a) => a.close().catch(() => {})));
  fs.rmSync(dataRoot, { recursive: true, force: true });
});

async function setup(opts: { install?: Record<string, unknown> | null; deps?: Partial<MinecraftDeps> } = {}) {
  const compose = new FakeCompose();
  const state: { running: boolean; startedAt?: string } = { running: true };
  compose.state = state;
  const engine = createAppEngine({
    config: testConfig({ dataRoot }),
    catalog: await loadCatalog(path.join(repoRoot, 'catalog')),
    compose,
    docker: fakeDocker(state),
    store: createStateStore(dataRoot),
  });
  const plugin = registerMinecraft(engine, { fetchImpl: fakeFetch, lanAddress: () => '192.168.1.20', ...opts.deps });
  const app = await buildApp(testDeps({ config: testConfig({ dataRoot }), engine, plugins: [plugin] }));
  openApps.push(app);
  const cookie = await setupAndLogin(app);
  if (opts.install !== null) await engine.install('minecraft', opts.install ?? { eula: true });
  return { app, cookie, compose, state, engine };
}

const modsDir = (sub = 'mods') => path.join(dataRoot, 'apps', 'minecraft', 'data', sub);

describe('Minecraft-Routen', () => {
  it('verlangt eine Anmeldung', async () => {
    const { app } = await setup({ install: null });
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/info' })).statusCode).toBe(401);
  });

  it('lehnt eine Installation ohne EULA ab', async () => {
    const { app, cookie } = await setup({ install: null });
    const res = await app.inject({ method: 'POST', url: '/api/apps/minecraft/install', headers: { cookie }, payload: { values: {} } });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toBe('Bitte akzeptiere die Minecraft-EULA.');
  });

  it('liefert Adresse, Typ und Spar-Mods', async () => {
    const { app, cookie } = await setup();
    const info = (await app.inject({ method: 'GET', url: '/api/minecraft/info', headers: { cookie } })).json();
    expect(info).toEqual({
      address: '192.168.1.20:25565', port: 25565, serverType: 'FABRIC', version: '26.3', memory: '4G',
      perfMods: true, skippedMods: [], modDir: 'mods',
    });
    const yml = fs.readFileSync(path.join(dataRoot, 'apps', 'minecraft', 'docker-compose.yml'), 'utf8');
    expect(yml).toContain('MODRINTH_PROJECTS: fabric-api,lithium,ferrite-core,krypton');
  });

  it('liefert nur Release-Versionen', async () => {
    const { app, cookie } = await setup({ install: null });
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/versions', headers: { cookie } })).json()).toEqual(['26.3', '26.2']);
  });

  it('schickt Befehle ohne / über rcon-cli', async () => {
    const { app, cookie, compose } = await setup();
    compose.execResult = 'Gesagt.\n';
    const res = await app.inject({ method: 'POST', url: '/api/minecraft/command', headers: { cookie }, payload: { command: '/say hi' } });
    expect(res.json()).toEqual({ output: 'Gesagt.' });
    expect(compose.calls.at(-1)).toBe('exec minecraft ["rcon-cli","say hi"]');
  });

  it('meldet 409, wenn der Server nicht läuft oder noch startet', async () => {
    const { app, cookie, compose, state } = await setup();
    compose.execResult = new Error('connection refused');
    let res = await app.inject({ method: 'POST', url: '/api/minecraft/command', headers: { cookie }, payload: { command: 'list' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toBe('Der Server startet noch. Versuch es gleich nochmal.');
    state.running = false;
    res = await app.inject({ method: 'POST', url: '/api/minecraft/command', headers: { cookie }, payload: { command: 'list' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toBe('Der Server läuft gerade nicht.');
  });

  it('weist leere, zu lange und mehrzeilige Befehle ab', async () => {
    const { app, cookie } = await setup();
    for (const command of ['', '/', 'a'.repeat(1001), 'say a\nstop', 42]) {
      const res = await app.inject({ method: 'POST', url: '/api/minecraft/command', headers: { cookie }, payload: { command } });
      expect(res.statusCode).toBe(400);
    }
  });

  it('lädt Mods hoch, listet und löscht sie', async () => {
    const { app, cookie } = await setup();
    const put = (name: string, body = Buffer.from('jar-inhalt')) =>
      app.inject({ method: 'PUT', url: `/api/minecraft/mods/${encodeURIComponent(name)}`, headers: { cookie, 'content-type': 'application/octet-stream' }, payload: body });
    expect((await put('lithium.jar')).statusCode).toBe(204);
    expect(fs.readFileSync(path.join(modsDir(), 'lithium.jar'), 'utf8')).toBe('jar-inhalt');
    const list = (await app.inject({ method: 'GET', url: '/api/minecraft/mods', headers: { cookie } })).json();
    expect(list).toEqual([{ name: 'lithium.jar', size: 10 }]);
    expect((await app.inject({ method: 'DELETE', url: '/api/minecraft/mods/lithium.jar', headers: { cookie } })).statusCode).toBe(204);
    expect(fs.existsSync(path.join(modsDir(), 'lithium.jar'))).toBe(false);
    expect((await app.inject({ method: 'DELETE', url: '/api/minecraft/mods/lithium.jar', headers: { cookie } })).statusCode).toBe(404);
  });

  it('lässt keine fremden Pfade oder Dateitypen zu', async () => {
    const { app, cookie } = await setup();
    for (const name of ['../evil.jar', '..\\evil.jar', 'bad.txt', '.hidden.jar', 'a/b.jar']) {
      const res = await app.inject({ method: 'PUT', url: `/api/minecraft/mods/${encodeURIComponent(name)}`, headers: { cookie, 'content-type': 'application/octet-stream' }, payload: Buffer.from('x') });
      expect(res.statusCode).toBe(400);
    }
    expect(fs.existsSync(path.join(dataRoot, 'apps', 'minecraft', 'data', 'evil.jar'))).toBe(false);
    expect(fs.existsSync(modsDir())).toBe(false);
  });

  it('nimmt bei Paper den plugins-Ordner', async () => {
    const { app, cookie } = await setup({ install: { eula: true, serverType: 'PAPER' } });
    await app.inject({ method: 'PUT', url: '/api/minecraft/mods/essentials.jar', headers: { cookie, 'content-type': 'application/octet-stream' }, payload: Buffer.from('x') });
    expect(fs.existsSync(path.join(modsDir('plugins'), 'essentials.jar'))).toBe(true);
    const info = (await app.inject({ method: 'GET', url: '/api/minecraft/info', headers: { cookie } })).json();
    expect(info.modDir).toBe('plugins');
  });

  it('ändert Einstellungen und lehnt ein Downgrade ab', async () => {
    const { app, cookie, compose } = await setup();
    let res = await app.inject({ method: 'PUT', url: '/api/minecraft/settings', headers: { cookie }, payload: { memory: '6G', eula: false } });
    expect(res.statusCode).toBe(200);
    expect(compose.calls.at(-1)).toBe('up');
    const info = (await app.inject({ method: 'GET', url: '/api/minecraft/info', headers: { cookie } })).json();
    expect(info.memory).toBe('6G');
    res = await app.inject({ method: 'PUT', url: '/api/minecraft/settings', headers: { cookie }, payload: { version: '26.2' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toBe('Ältere Versionen können deine Welt kaputt machen.');
  });
});

describe('Minecraft Teil 2', () => {
  const dataDir = () => path.join(dataRoot, 'apps', 'minecraft', 'data');
  const propsPath = () => path.join(dataDir(), 'server.properties');
  const png = (w: number, h: number) => {
    const b = Buffer.alloc(40);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
    b.writeUInt32BE(13, 8);
    b.write('IHDR', 12, 'ascii');
    b.writeUInt32BE(w, 16);
    b.writeUInt32BE(h, 20);
    return b;
  };

  it('liest und schreibt server.properties, Kommentare bleiben', async () => {
    const { app, cookie } = await setup();
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.writeFileSync(propsPath(), '#Minecraft server properties\nmotd=A Minecraft Server\nmax-players=20\nrcon.port=25575\n');
    let res = await app.inject({ method: 'GET', url: '/api/minecraft/properties', headers: { cookie } });
    expect(res.json()).toEqual({ values: { motd: 'A Minecraft Server', 'max-players': '20' }, restartNeeded: false });
    res = await app.inject({ method: 'PUT', url: '/api/minecraft/properties', headers: { cookie }, payload: { motd: '§6Hallo: ü', 'max-players': 8 } });
    expect(res.json()).toEqual({ restartNeeded: true });
    expect(fs.readFileSync(propsPath(), 'utf8')).toBe('#Minecraft server properties\nmotd=\\u00A76Hallo\\: \\u00FC\nmax-players=8\nrcon.port=25575\n');
  });

  it('weist unbekannte Schlüssel und falsche Werte ab und lässt die Datei in Ruhe', async () => {
    const { app, cookie } = await setup();
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.writeFileSync(propsPath(), 'max-players=20\n');
    for (const payload of [{ 'rcon.password': 'x' }, { 'max-players': 0 }, { 'max-players': 8, gamemode: 'god' }]) {
      const res = await app.inject({ method: 'PUT', url: '/api/minecraft/properties', headers: { cookie }, payload });
      expect(res.statusCode).toBe(400);
    }
    expect(fs.readFileSync(propsPath(), 'utf8')).toBe('max-players=20\n');
  });

  it('Neustart-Hinweis verschwindet nach einem Start', async () => {
    const { app, cookie, state } = await setup();
    state.startedAt = new Date(Date.now() - 60_000).toISOString();
    await app.inject({ method: 'PUT', url: '/api/minecraft/properties', headers: { cookie }, payload: { hardcore: true } });
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/status', headers: { cookie } })).json().restartNeeded).toBe(true);
    state.startedAt = new Date(Date.now() + 1000).toISOString();
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/status', headers: { cookie } })).json().restartNeeded).toBe(false);
  });

  it('nimmt nur ein PNG mit 64 × 64 als Icon', async () => {
    const { app, cookie } = await setup();
    const put = (body: Buffer) => app.inject({ method: 'PUT', url: '/api/minecraft/icon', headers: { cookie, 'content-type': 'application/octet-stream' }, payload: body });
    expect((await put(png(32, 32))).statusCode).toBe(400);
    expect((await put(Buffer.from('kein bild'))).statusCode).toBe(400);
    expect((await put(png(64, 64))).statusCode).toBe(204);
    const got = await app.inject({ method: 'GET', url: '/api/minecraft/icon', headers: { cookie } });
    expect(got.headers['content-type']).toBe('image/png');
    expect(got.rawPayload.equals(png(64, 64))).toBe(true);
    expect((await app.inject({ method: 'DELETE', url: '/api/minecraft/icon', headers: { cookie } })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/icon', headers: { cookie } })).statusCode).toBe(404);
  });

  it('liest und setzt Spielregeln, aber nur wenn der Server läuft', async () => {
    const { app, cookie, compose, state } = await setup();
    compose.execFn = (args) => {
      const parts = args[1].split(' ');
      if (parts[0] !== 'gamerule' || parts.length !== 2) return 'ok';
      return `Game rule ${parts[1]} is currently set to ${parts[1].endsWith('percentage') ? '100' : 'false'}\u001b[0m`;
    };
    let res = await app.inject({ method: 'GET', url: '/api/minecraft/gamerules', headers: { cookie } });
    expect(res.json()).toMatchObject({ pvp: 'false', keep_inventory: 'false', players_sleeping_percentage: '100' });
    res = await app.inject({ method: 'PUT', url: '/api/minecraft/gamerules', headers: { cookie }, payload: { name: 'keep_inventory', value: true } });
    expect(res.json()).toEqual({ name: 'keep_inventory', value: 'true' });
    expect(compose.calls.at(-1)).toBe('exec minecraft ["rcon-cli","gamerule keep_inventory true"]');
    res = await app.inject({ method: 'PUT', url: '/api/minecraft/gamerules', headers: { cookie }, payload: { name: 'stop; op x', value: true } });
    expect(res.statusCode).toBe(400);
    state.running = false;
    res = await app.inject({ method: 'PUT', url: '/api/minecraft/gamerules', headers: { cookie }, payload: { name: 'pvp', value: false } });
    expect(res.statusCode).toBe(409);
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/gamerules', headers: { cookie } })).statusCode).toBe(409);
  });

  it('liefert Spieler und TPS im Status', async () => {
    const { app, cookie, compose, state } = await setup();
    compose.execFn = (args) => (args[1] === 'list'
      ? 'There are 2 of a max of 20 players online: a, b'
      : 'The game is running normallyTarget tick rate: 20.0 per second.\u001b[0mAverage time per tick: 100.0ms (Target: 50.0ms)');
    let res = await app.inject({ method: 'GET', url: '/api/minecraft/status', headers: { cookie } });
    expect(res.json()).toMatchObject({ online: 2, max: 20, tps: 10 });
    state.running = false;
    res = await app.inject({ method: 'GET', url: '/api/minecraft/status', headers: { cookie } });
    expect(res.json()).toEqual({ online: null, max: null, tps: null, startedAt: null, restartNeeded: false });
  });

  it('neue Welt: stoppt, legt die alte beiseite, setzt den Seed und startet wieder', async () => {
    const { app, cookie, compose } = await setup();
    fs.mkdirSync(path.join(dataDir(), 'world'), { recursive: true });
    fs.writeFileSync(path.join(dataDir(), 'world', 'level.dat'), 'alt');
    fs.writeFileSync(propsPath(), 'level-name=world\nlevel-seed=\n');
    compose.calls = [];
    const res = await app.inject({ method: 'POST', url: '/api/minecraft/world/new', headers: { cookie }, payload: { seed: '12345' } });
    expect(res.statusCode).toBe(200);
    const { archived, started } = res.json();
    expect(started).toBe(true);
    expect(archived).toMatch(/^world-alt-\d{4}-\d{2}-\d{2}-\d{4}$/);
    expect(fs.readFileSync(path.join(dataDir(), archived, 'level.dat'), 'utf8')).toBe('alt');
    expect(fs.existsSync(path.join(dataDir(), 'world'))).toBe(false);
    expect(fs.readFileSync(propsPath(), 'utf8')).toBe('level-name=world\nlevel-seed=12345\n');
    expect(compose.calls).toEqual(['stop', 'start']);
    const worlds = (await app.inject({ method: 'GET', url: '/api/minecraft/worlds', headers: { cookie } })).json();
    expect(worlds).toMatchObject({ current: null, old: [{ name: archived, size: 3 }], seed: '12345' });
  });

  it('neue Welt bei gestopptem Server bleibt gestoppt', async () => {
    const { app, cookie, compose, state, engine } = await setup();
    await engine.stop('minecraft');
    state.running = false;
    compose.calls = [];
    const res = await app.inject({ method: 'POST', url: '/api/minecraft/world/new', headers: { cookie }, payload: {} });
    expect(res.json()).toEqual({ archived: null, started: false });
    expect(compose.calls).toEqual([]);
  });

  it('zwei gleichzeitige Speicherungen gehen beide durch', async () => {
    const { app, cookie } = await setup();
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.writeFileSync(propsPath(), 'motd=alt\nmax-players=20\n');
    await Promise.all([
      app.inject({ method: 'PUT', url: '/api/minecraft/properties', headers: { cookie }, payload: { motd: 'neu' } }),
      app.inject({ method: 'PUT', url: '/api/minecraft/properties', headers: { cookie }, payload: { 'max-players': 5 } }),
    ]);
    expect(fs.readFileSync(propsPath(), 'utf8')).toBe('motd=neu\nmax-players=5\n');
  });

  it('schreibt nichts, wenn server.properties nicht lesbar ist', async () => {
    const { app, cookie } = await setup();
    fs.mkdirSync(propsPath(), { recursive: true }); // ein Ordner statt einer Datei
    const res = await app.inject({ method: 'PUT', url: '/api/minecraft/properties', headers: { cookie }, payload: { motd: 'x' } });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(fs.statSync(propsPath()).isDirectory()).toBe(true);
  });

  it.skipIf(process.platform === 'win32')('liefert kein Icon über einen Symlink aus', async () => {
    const { app, cookie } = await setup();
    fs.mkdirSync(dataDir(), { recursive: true });
    const secret = path.join(dataRoot, 'geheim.txt');
    fs.writeFileSync(secret, 'geheim');
    fs.symlinkSync(secret, path.join(dataDir(), 'server-icon.png'));
    const res = await app.inject({ method: 'GET', url: '/api/minecraft/icon', headers: { cookie } });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('geheim');
  });

  it('ein Start wartet, bis die neue Welt fertig ist', async () => {
    const { app, cookie, compose } = await setup();
    fs.mkdirSync(path.join(dataDir(), 'world'), { recursive: true });
    const starts: boolean[] = [];
    const stop = compose.stop.bind(compose);
    const start = compose.start.bind(compose);
    compose.stop = async () => { await new Promise((r) => setTimeout(r, 80)); await stop(); };
    // Merkt bei jedem Start, ob die alte Welt noch am alten Platz liegt.
    compose.start = async () => { starts.push(fs.existsSync(path.join(dataDir(), 'world'))); await start(); };
    const world = app.inject({ method: 'POST', url: '/api/minecraft/world/new', headers: { cookie }, payload: {} });
    await new Promise((r) => setTimeout(r, 20));
    const other = app.inject({ method: 'POST', url: '/api/apps/minecraft/start', headers: { cookie } });
    await Promise.all([world, other]);
    // Kein Start, solange die alte Welt noch verschoben wird.
    expect(starts).toEqual([false, false]);
  });

  it('lehnt einen zu langen Seed ab', async () => {
    const { app, cookie } = await setup();
    const res = await app.inject({ method: 'POST', url: '/api/minecraft/world/new', headers: { cookie }, payload: { seed: 'x'.repeat(65) } });
    expect(res.statusCode).toBe(400);
  });

  // Kleines ZIP ohne Kompression, reicht für die Tests.
  const zipOf = (files: Record<string, Buffer | string>) => {
    const locals: Buffer[] = [];
    const central: Buffer[] = [];
    let offset = 0;
    for (const [name, raw] of Object.entries(files)) {
      const data = Buffer.from(raw);
      const n = Buffer.from(name);
      const crc = zlib.crc32(data);
      const h = Buffer.alloc(30);
      h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc, 14);
      h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
      locals.push(h, n, data);
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc, 16);
      c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
      central.push(c, n);
      offset += 30 + n.length + data.length;
    }
    const cd = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
    end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, cd, end]);
  };
  const upload = (app: Awaited<ReturnType<typeof setup>>['app'], cookie: string, body: Buffer, file = 'Meine Welt.zip') =>
    app.inject({ method: 'PUT', url: `/api/minecraft/worlds/upload?file=${encodeURIComponent(file)}`, headers: { cookie, 'content-type': 'application/zip' }, payload: body });

  it('lädt eine Welt als ZIP hoch, legt sie als eigenen Ordner ab und löscht nichts', async () => {
    const { app, cookie, compose } = await setup();
    fs.mkdirSync(path.join(dataDir(), 'world'), { recursive: true });
    fs.writeFileSync(path.join(dataDir(), 'world', 'level.dat'), 'aktiv');
    fs.writeFileSync(propsPath(), 'level-name=world\n');
    compose.calls = [];
    const res = await upload(app, cookie, zipOf({ 'Meine Welt/level.dat': 'neu', 'Meine Welt/region/r.0.0.mca': 'x' }));
    expect(res.statusCode).toBe(200);
    expect(res.json().name).toBe('Meine-Welt');
    expect(fs.readFileSync(path.join(dataDir(), 'Meine-Welt', 'level.dat'), 'utf8')).toBe('neu');
    expect(fs.readFileSync(path.join(dataDir(), 'world', 'level.dat'), 'utf8')).toBe('aktiv');
    // Hochladen startet nichts neu und lässt keine Reste liegen.
    expect(compose.calls).toEqual([]);
    expect(fs.readdirSync(dataDir()).filter((n) => n.startsWith('.'))).toEqual([]);
    const worlds = (await app.inject({ method: 'GET', url: '/api/minecraft/worlds', headers: { cookie } })).json();
    expect(worlds.old.map((w: { name: string }) => w.name)).toEqual(['Meine-Welt']);
    // Gleicher Name nochmal: bekommt einen freien Namen, überschreibt nichts.
    const again = await upload(app, cookie, zipOf({ 'level.dat': 'zwei' }));
    expect(again.json().name).toBe('Meine-Welt-2');
    expect(fs.readFileSync(path.join(dataDir(), 'Meine-Welt', 'level.dat'), 'utf8')).toBe('neu');
  });

  it('lehnt ein ZIP ohne Welt ab und räumt auf', async () => {
    const { app, cookie } = await setup();
    fs.mkdirSync(dataDir(), { recursive: true });
    const res = await upload(app, cookie, zipOf({ 'readme.txt': 'hallo' }));
    expect(res.statusCode).toBe(400);
    expect(fs.readdirSync(dataDir()).filter((n) => n.startsWith('.'))).toEqual([]);
    const bad = await upload(app, cookie, Buffer.from('kein zip'));
    expect(bad.statusCode).toBe(400);
    expect(fs.readdirSync(dataDir()).filter((n) => n.startsWith('.'))).toEqual([]);
  });

  it('Welt wechseln: setzt level-name, startet neu und behält beide Welten', async () => {
    const { app, cookie, compose } = await setup();
    for (const w of ['world', 'Insel']) {
      fs.mkdirSync(path.join(dataDir(), w), { recursive: true });
      fs.writeFileSync(path.join(dataDir(), w, 'level.dat'), w);
    }
    fs.writeFileSync(propsPath(), 'level-name=world\nmotd=hi\n');
    compose.calls = [];
    const res = await app.inject({ method: 'POST', url: '/api/minecraft/world/switch', headers: { cookie }, payload: { name: 'Insel' } });
    expect(res.json()).toEqual({ started: true, current: 'Insel' });
    expect(fs.readFileSync(propsPath(), 'utf8')).toBe('level-name=Insel\nmotd=hi\n');
    expect(compose.calls).toEqual(['stop', 'start']);
    expect(fs.existsSync(path.join(dataDir(), 'world', 'level.dat'))).toBe(true);
    const worlds = (await app.inject({ method: 'GET', url: '/api/minecraft/worlds', headers: { cookie } })).json();
    expect(worlds.current.name).toBe('Insel');
    expect(worlds.old.map((w: { name: string }) => w.name)).toEqual(['world']);
  });

  it('Welt wechseln: lehnt fremde Namen und Ordner ohne level.dat ab', async () => {
    const { app, cookie, compose } = await setup();
    fs.mkdirSync(path.join(dataDir(), 'leer'), { recursive: true });
    fs.writeFileSync(propsPath(), 'level-name=world\n');
    compose.calls = [];
    const post = (name: unknown) => app.inject({ method: 'POST', url: '/api/minecraft/world/switch', headers: { cookie }, payload: { name } });
    expect((await post('../etc')).statusCode).toBe(400);
    expect((await post('fehlt')).statusCode).toBe(404);
    expect((await post('leer')).statusCode).toBe(400);
    expect(compose.calls).toEqual([]);
    expect(fs.readFileSync(propsPath(), 'utf8')).toBe('level-name=world\n');
  });
});

describe('Minecraft Spieler', () => {
  const STEVE = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
  const ALEX = '853c80ef-3c37-49fd-aa49-938b674adae6';
  const dataDir = () => path.join(dataRoot, 'apps', 'minecraft', 'data');
  const write = (rel: string, data: string) => {
    const f = path.join(dataDir(), rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, data);
  };
  const online = (args: string[]) => (args[1] === 'list uuids' ? `There are 1 of a max of 20 players online: Steve (${STEVE})` : 'ok');

  it('legt Badges an, gibt sie Spielern und setzt die Teams im Spiel', async () => {
    const { app, cookie, compose } = await setup();
    compose.execFn = (args) => (args[1] === 'list uuids' ? `There are 1 of a max of 20 players online: Steve (${STEVE})` : args[1] === 'team list' ? 'There are no teams' : 'ok');
    write('usercache.json', JSON.stringify([{ name: 'Steve', uuid: STEVE }]));
    const put = await app.inject({ method: 'PUT', url: '/api/minecraft/badges', headers: { cookie }, payload: { badges: [{ label: 'Admin', color: 'c', bold: true }] } });
    expect(put.statusCode).toBe(200);
    expect(put.json().applied).toBe(true);
    const id = put.json().badges[0].id;
    expect(compose.calls).toContain(`exec minecraft ["rcon-cli","team add mf_${id}"]`);
    const give = await app.inject({ method: 'PUT', url: `/api/minecraft/players/${STEVE}/badge`, headers: { cookie }, payload: { badge: id } });
    expect(give.statusCode).toBe(200);
    expect(compose.calls.at(-1)).toBe(`exec minecraft ["rcon-cli","team join mf_${id} Steve"]`);
    expect(fs.existsSync(path.join(dataRoot, 'apps', 'minecraft', 'mainframe-badges.json'))).toBe(true);
    const got = (await app.inject({ method: 'GET', url: '/api/minecraft/badges', headers: { cookie } })).json();
    expect(got.players[STEVE]).toEqual({ badge: id, name: 'Steve' });
    expect((await app.inject({ method: 'PUT', url: `/api/minecraft/players/${ALEX}/badge`, headers: { cookie }, payload: { badge: id } })).statusCode).toBe(404);
  });

  it('speichert Badges auch bei gestopptem Server, setzt sie dann später', async () => {
    const { app, cookie, state, compose } = await setup();
    state.running = false;
    compose.calls = [];
    const put = await app.inject({ method: 'PUT', url: '/api/minecraft/badges', headers: { cookie }, payload: { badges: [{ label: 'VIP', color: 'e' }] } });
    expect(put.json().applied).toBe(false);
    expect(compose.calls.filter((c) => c.startsWith('exec'))).toEqual([]);
  });

  it('listet Spieler aus den Server-Dateien und markiert, wer online ist', async () => {
    const { app, cookie, compose } = await setup();
    compose.execFn = online;
    write('usercache.json', JSON.stringify([{ name: 'Steve', uuid: STEVE }, { name: 'Alex', uuid: ALEX }]));
    write('ops.json', JSON.stringify([{ name: 'Alex', uuid: ALEX, level: 4 }]));
    write('banned-players.json', JSON.stringify([{ name: 'Alex', uuid: ALEX }]));
    write(`world/playerdata/${ALEX}.dat`, 'x');
    const res = await app.inject({ method: 'GET', url: '/api/minecraft/players', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.running).toBe(true);
    expect(body.players.map((p: { name: string }) => p.name)).toEqual(['Steve', 'Alex']);
    expect(body.players[0]).toMatchObject({ online: true, op: false });
    expect(body.players[1]).toMatchObject({ online: false, op: true, banned: true });
    expect(body.players[1].lastSeen).not.toBeNull();
  });

  it('liest Statistiken auch bei gestopptem Server und weist schräge IDs ab', async () => {
    const { app, cookie, state } = await setup();
    state.running = false;
    write(`world/stats/${STEVE}.json`, JSON.stringify({ stats: { 'minecraft:custom': { 'minecraft:deaths': 2 } } }));
    const ok = await app.inject({ method: 'GET', url: `/api/minecraft/players/${STEVE}/stats`, headers: { cookie } });
    expect(ok.json()).toMatchObject({ deaths: 2 });
    expect((await app.inject({ method: 'GET', url: `/api/minecraft/players/${ALEX}/stats`, headers: { cookie } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/players/..%2F..%2Fx/stats', headers: { cookie } })).statusCode).toBe(400);
  });

  it('liest Statistik und Spielerdatei auch im Ordner players/ (Minecraft 26)', async () => {
    const { app, cookie, state } = await setup();
    state.running = false;
    write(`world/players/stats/${STEVE}.json`, JSON.stringify({ stats: { 'minecraft:custom': { 'minecraft:deaths': 5 } } }));
    write(`world/players/data/${STEVE}.dat`, 'x');
    write('usercache.json', JSON.stringify([{ name: 'Steve', uuid: STEVE }]));
    const ok = await app.inject({ method: 'GET', url: `/api/minecraft/players/${STEVE}/stats`, headers: { cookie } });
    expect(ok.json()).toMatchObject({ deaths: 5 });
    const list = (await app.inject({ method: 'GET', url: '/api/minecraft/players', headers: { cookie } })).json();
    expect(list.players.find((p: { uuid: string }) => p.uuid === STEVE).lastSeen).not.toBeNull();
  });

  it('Wartung: schaltet Whitelist und Beschreibung um, wirft Fremde raus und stellt alles wieder her', async () => {
    const { app, cookie, compose } = await setup();
    compose.execFn = (args) => (args[1] === 'list uuids' ? `There are 2 of a max of 20 players online: Steve (${STEVE}), Alex (${ALEX})` : 'ok');
    write('usercache.json', JSON.stringify([{ name: 'Steve', uuid: STEVE }, { name: 'Alex', uuid: ALEX }]));
    write('ops.json', JSON.stringify([{ name: 'Alex', uuid: ALEX, level: 4 }]));
    write('server.properties', 'motd=Hallo\nwhite-list=false\n');
    const props = () => fs.readFileSync(path.join(dataDir(), 'server.properties'), 'utf8');
    const put = (payload: Record<string, unknown>) => app.inject({ method: 'PUT', url: '/api/minecraft/maintenance', headers: { cookie }, payload });
    expect((await put({ on: true, message: 'zwei\nZeilen' })).statusCode).toBe(400);
    compose.calls = [];
    const on = await put({ on: true, message: 'Neue Welt kommt' });
    expect(on.json()).toMatchObject({ on: true, message: 'Neue Welt kommt' });
    expect(props()).toContain('white-list=true');
    expect(props()).toContain('enforce-whitelist=true');
    expect(props()).toContain('Wartung');
    expect(compose.calls).toContain('exec minecraft ["rcon-cli","whitelist on"]');
    expect(compose.calls).toContain('exec minecraft ["rcon-cli","kick Steve Wartung: Neue Welt kommt"]');
    expect(compose.calls.some((c) => c.includes('kick Alex'))).toBe(false);
    // Zweites Einschalten mit neuem Text behält die alten Werte.
    await put({ on: true, message: 'Gleich fertig' });
    compose.calls = [];
    const off = await put({ on: false });
    expect(off.json()).toMatchObject({ on: false });
    expect(props()).toBe('motd=Hallo\nwhite-list=false\nenforce-whitelist=false\n');
    expect(compose.calls).toContain('exec minecraft ["rcon-cli","whitelist off"]');
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/maintenance', headers: { cookie } })).json().on).toBe(false);
  });

  it('Bestenliste merkt sich den Stand des Tages und liefert den Vergleichsstand', async () => {
    const { app, cookie, state } = await setup();
    state.running = false;
    write(`world/stats/${STEVE}.json`, JSON.stringify({ stats: { 'minecraft:custom': { 'minecraft:play_time': 7200 } } }));
    write('usercache.json', JSON.stringify([{ name: 'Steve', uuid: STEVE }]));
    const days = path.join(dataRoot, 'apps', 'minecraft', 'mainframe-stats-days.json');
    const old = { playTimeSeconds: 1, deaths: 0, mobKills: 0, playerKills: 0, jumps: 0, distanceKm: 0, blocksMined: 0 };
    fs.writeFileSync(days, JSON.stringify([{ day: '2020-01-01', stats: { [STEVE]: old } }]));
    const body = (await app.inject({ method: 'GET', url: '/api/minecraft/leaderboard', headers: { cookie } })).json();
    expect(body.players.map((p: { name: string }) => p.name)).toEqual(['Steve']);
    expect(body.baseline).toEqual({ day: '2020-01-01', stats: { [STEVE]: old } });
    expect(JSON.parse(fs.readFileSync(days, 'utf8'))).toHaveLength(2);
  });

  it('führt feste Aktionen aus, Streiche nur bei Online-Spielern', async () => {
    const { app, cookie, compose } = await setup();
    compose.execFn = online;
    write('usercache.json', JSON.stringify([{ name: 'Steve', uuid: STEVE }, { name: 'Alex', uuid: ALEX }]));
    const act = (name: string, payload: object) => app.inject({ method: 'POST', url: `/api/minecraft/players/${name}/action`, headers: { cookie }, payload });
    expect((await act('Steve', { action: 'lightning', uuid: STEVE })).statusCode).toBe(200);
    expect(compose.calls.at(-1)).toContain('summon minecraft:lightning_bolt');
    expect((await act('Alex', { action: 'op', uuid: ALEX })).statusCode).toBe(200);
    expect(compose.calls.at(-1)).toContain('"op Alex"');
    expect((await act('Alex', { action: 'creeper', uuid: ALEX })).statusCode).toBe(409);
    expect((await act('Steve', { action: 'tp', uuid: STEVE, target: 'Alex' })).statusCode).toBe(409);
    expect((await act('Steve', { action: 'stop', uuid: STEVE })).statusCode).toBe(400);
    expect((await act('Steve', { action: 'op' })).statusCode).toBe(400);
    expect((await act('Steve%20%40a', { action: 'op', uuid: STEVE })).statusCode).toBe(400);
  });

  it('trifft nach einer Umbenennung nicht den Falschen', async () => {
    const { app, cookie, compose } = await setup();
    compose.execFn = (args) => (args[1] === 'list uuids' ? 'There are 0 of a max of 20 players online: ' : 'ok');
    // Alex hieß früher Steve (ops.json), ein anderes Konto heißt jetzt Steve.
    write('usercache.json', JSON.stringify([{ name: 'Steve', uuid: STEVE }]));
    write('ops.json', JSON.stringify([{ name: 'Steve', uuid: ALEX }]));
    const res = await app.inject({ method: 'POST', url: '/api/minecraft/players/Steve/action', headers: { cookie }, payload: { action: 'ban', uuid: ALEX } });
    expect(res.statusCode).toBe(409);
    expect(compose.calls.some((c) => c.includes('ban Steve'))).toBe(false);
  });

  it('meldet, wenn Minecraft den Befehl ablehnt', async () => {
    const { app, cookie, compose } = await setup();
    compose.execFn = (args) => (args[1] === 'list uuids' ? `There are 1 of a max of 20 players online: Steve (${STEVE})` : 'Nothing changed. The player is already an operator');
    const res = await app.inject({ method: 'POST', url: '/api/minecraft/players/Steve/action', headers: { cookie }, payload: { action: 'op', uuid: STEVE } });
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toContain('already an operator');
  });

  it('Aktionen brauchen einen laufenden Server', async () => {
    const { app, cookie, state } = await setup();
    state.running = false;
    const res = await app.inject({ method: 'POST', url: '/api/minecraft/players/Steve/action', headers: { cookie }, payload: { action: 'op', uuid: STEVE } });
    expect(res.statusCode).toBe(409);
  });

  it('Zustand live per RCON, offline aus der Spielerdatei', async () => {
    const { app, cookie, compose } = await setup();
    write('usercache.json', JSON.stringify([{ name: 'Steve', uuid: STEVE }, { name: 'Alex', uuid: ALEX }]));
    const answers: Record<string, string> = {
      Health: 'Steve has the following entity data: 15.0f',
      foodLevel: 'Steve has the following entity data: 18',
      foodSaturationLevel: 'Steve has the following entity data: 2.5f',
      XpLevel: 'Steve has the following entity data: 7',
      XpP: 'Steve has the following entity data: 0.25f',
      playerGameType: 'Steve has the following entity data: 1',
      Dimension: 'Steve has the following entity data: "minecraft:the_nether"',
    };
    compose.execFn = (args) => (args[1] === 'list uuids' ? `There are 1 of a max of 20 players online: Steve (${STEVE})` : answers[args[1]!.split(' ').at(-1)!] ?? '');
    const live = await app.inject({ method: 'GET', url: `/api/minecraft/players/${STEVE}/vitals`, headers: { cookie } });
    expect(live.json()).toEqual({ live: true, health: 15, food: 18, saturation: 2.5, xpLevel: 7, xpProgress: 0.25, gameMode: 'creative', dimension: 'minecraft:the_nether' });
    // Alex ist offline: kleine NBT-Datei mit Health und foodLevel, gzip wie im Spiel.
    const tag = (type: number, name: string, payload: Buffer) => {
      const n = Buffer.from(name, 'utf8');
      const len = Buffer.alloc(2);
      len.writeUInt16BE(n.length);
      return Buffer.concat([Buffer.from([type]), len, n, payload]);
    };
    const float = (v: number) => { const b = Buffer.alloc(4); b.writeFloatBE(v); return b; };
    const int = (v: number) => { const b = Buffer.alloc(4); b.writeInt32BE(v); return b; };
    const nbt = tag(10, '', Buffer.concat([tag(5, 'Health', float(9)), tag(3, 'foodLevel', int(4)), tag(3, 'playerGameType', int(0)), Buffer.from([0])]));
    const { gzipSync } = await import('node:zlib');
    fs.mkdirSync(path.join(dataDir(), 'world', 'playerdata'), { recursive: true });
    fs.writeFileSync(path.join(dataDir(), 'world', 'playerdata', `${ALEX}.dat`), gzipSync(nbt));
    const off = await app.inject({ method: 'GET', url: `/api/minecraft/players/${ALEX}/vitals`, headers: { cookie } });
    expect(off.json()).toMatchObject({ live: false, health: 9, food: 4, gameMode: 'survival', xpLevel: null });
    fs.writeFileSync(path.join(dataDir(), 'world', 'playerdata', `${ALEX}.dat`), 'kaputt');
    expect((await app.inject({ method: 'GET', url: `/api/minecraft/players/${ALEX}/vitals`, headers: { cookie } })).statusCode).toBe(422);
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/players/853c80ef-3c37-49fd-aa49-000000000000/vitals', headers: { cookie } })).statusCode).toBe(404);
  });

  it('zeigt den Chat eines Spielers aus den Logs', async () => {
    const { app, cookie, compose } = await setup();
    compose.execFn = online;
    write('usercache.json', JSON.stringify([{ name: 'Steve', uuid: STEVE }]));
    const { gzipSync } = await import('node:zlib');
    fs.mkdirSync(path.join(dataDir(), 'logs'), { recursive: true });
    fs.writeFileSync(path.join(dataDir(), 'logs', '2026-11-28-1.log.gz'), gzipSync('[10:00:00] [Server thread/INFO]: <Steve> alt\n[10:00:01] [Server thread/INFO]: <Alex> nicht meins\n'));
    write('logs/latest.log', '[11:00:00] [Server thread/INFO]: [Not Secure] <Steve> neu\n[11:00:01] [Server thread/INFO]: Steve joined the game\n');
    const res = await app.inject({ method: 'GET', url: `/api/minecraft/players/${STEVE}/chat`, headers: { cookie } });
    const lines = res.json() as { at: string | null; text: string }[];
    expect(lines.map((l) => l.text)).toEqual(['alt', 'neu']);
    expect(lines[0]!.at).toContain('2026-11-28');
  });

  it('gebannte IPs lesen und entbannen, Spielmodus und Nachricht', async () => {
    const { app, cookie, compose } = await setup();
    compose.execFn = online;
    write('usercache.json', JSON.stringify([{ name: 'Steve', uuid: STEVE }]));
    write('banned-ips.json', JSON.stringify([{ ip: '192.168.1.50', created: '2026-11-28 10:00:00 +0100', source: 'Server', expires: 'forever', reason: 'Spam' }, { ip: 'kein; befehl' }]));
    const ips = await app.inject({ method: 'GET', url: '/api/minecraft/banned-ips', headers: { cookie } });
    expect(ips.json()).toEqual([{ ip: '192.168.1.50', created: '2026-11-28 10:00:00 +0100', reason: 'Spam' }]);
    expect((await app.inject({ method: 'POST', url: '/api/minecraft/banned-ips/pardon', headers: { cookie }, payload: { ip: '192.168.1.50' } })).statusCode).toBe(200);
    expect(compose.calls.at(-1)).toContain('pardon-ip 192.168.1.50');
    expect((await app.inject({ method: 'POST', url: '/api/minecraft/banned-ips/pardon', headers: { cookie }, payload: { ip: '1.2.3.4; op @a' } })).statusCode).toBe(400);
    const act = (payload: object) => app.inject({ method: 'POST', url: '/api/minecraft/players/Steve/action', headers: { cookie }, payload });
    expect((await act({ action: 'creative', uuid: STEVE })).statusCode).toBe(200);
    expect(compose.calls.at(-1)).toContain('gamemode creative Steve');
    expect((await act({ action: 'message', uuid: STEVE, target: 'Hallo "du"' })).statusCode).toBe(200);
    expect(compose.calls.at(-1)).toContain('tellraw Steve');
    expect((await act({ action: 'message', uuid: STEVE, target: '   ' })).statusCode).toBe(400);
  });

  it('Skin: 404 für Offline-Spieler, 400 für Unsinn', async () => {
    const { app, cookie } = await setup();
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/skins/5627dd98-e6be-3c21-b8a8-e92344183641', headers: { cookie } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/skins/a.b', headers: { cookie } })).statusCode).toBe(400);
  });
});

describe('Minecraft Backups', () => {
  const dataDir = () => path.join(dataRoot, 'apps', 'minecraft', 'data');
  const hdd = () => path.join(dataRoot, 'hdd');
  const place = (mounted: { on: boolean }) => ({
    dir: path.join(hdd(), 'Mainframe', 'Minecraft-Backups'), mount: hdd(), isMounted: async () => mounted.on, label: 'Netzlaufwerk',
  });
  const waitIdle = async (app: Awaited<ReturnType<typeof setup>>['app'], cookie: string) => {
    for (let i = 0; i < 100; i++) {
      const b = (await app.inject({ method: 'GET', url: '/api/minecraft/backups', headers: { cookie } })).json();
      if (!b.busy) return b;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('backup hängt');
  };

  it('sichert die laufende Welt mit save-off und schaltet das Speichern danach wieder ein', async () => {
    fs.mkdirSync(hdd(), { recursive: true });
    const mounted = { on: true };
    const { app, cookie, compose } = await setup({ deps: { backup: place(mounted) } });
    fs.mkdirSync(path.join(dataDir(), 'world'), { recursive: true });
    fs.writeFileSync(path.join(dataDir(), 'world', 'level.dat'), 'L');
    compose.calls = [];
    const res = await app.inject({ method: 'POST', url: '/api/minecraft/backups', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const body = await waitIdle(app, cookie);
    expect(body.lastError).toBeNull();
    expect(body.backups).toHaveLength(1);
    expect(body.backups[0]).toMatchObject({ world: 'world', kind: 'manuell' });
    // Daten für die Seite: Plattengröße, Streifen mit heute als „ok“, Zeitplan aus.
    expect(body.totalBytes).toBeGreaterThan(0);
    expect(body.days).toHaveLength(14);
    expect(body.days.at(-1).state).toBe('ok');
    expect(body.nextBackupAt).toBeNull();
    const rcon = compose.calls.filter((c) => c.startsWith('exec')).map((c) => JSON.parse(c.slice('exec minecraft '.length))[1]);
    expect(rcon).toEqual(['save-off', 'save-all flush', 'save-on']);
    expect(fs.existsSync(path.join(place(mounted).dir, body.backups[0].name))).toBe(true);
    // Das Backup steht auch in der Aktivität.
    const act = (await app.inject({ method: 'GET', url: '/api/activity?cats=backups', headers: { cookie } })).json();
    expect(act.entries.map((e: { text: string }) => e.text)).toEqual(['Backup der Welt world (von Hand)']);

    // Wiederherstellen legt eine eigene Welt an, die alte bleibt.
    const restore = await app.inject({ method: 'POST', url: `/api/minecraft/backups/${body.backups[0].name}/restore`, headers: { cookie } });
    expect(restore.statusCode).toBe(200);
    expect(restore.json().name).toMatch(/^world-backup-\d{4}-\d{2}-\d{2}$/);
    expect(fs.readFileSync(path.join(dataDir(), restore.json().name, 'level.dat'), 'utf8')).toBe('L');
    expect(fs.readFileSync(path.join(dataDir(), 'world', 'level.dat'), 'utf8')).toBe('L');
    expect(compose.calls).not.toContain('restart');

    const del = await app.inject({ method: 'DELETE', url: `/api/minecraft/backups/${body.backups[0].name}`, headers: { cookie } });
    expect(del.statusCode).toBe(200);
    expect((await waitIdle(app, cookie)).backups).toEqual([]);
  });

  it('meldet eine fehlende Festplatte und schreibt dann nichts', async () => {
    const mounted = { on: false };
    const { app, cookie } = await setup({ deps: { backup: place(mounted) } });
    fs.mkdirSync(path.join(dataDir(), 'world'), { recursive: true });
    fs.writeFileSync(path.join(dataDir(), 'world', 'level.dat'), 'L');
    const res = await app.inject({ method: 'POST', url: '/api/minecraft/backups', headers: { cookie } });
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toContain('nicht eingebunden');
    expect(fs.existsSync(hdd())).toBe(false);
    const list = (await app.inject({ method: 'GET', url: '/api/minecraft/backups', headers: { cookie } })).json();
    expect(list.diskMounted).toBe(false);
  });

  it('weist fremde Dateinamen beim Löschen und Wiederherstellen ab', async () => {
    fs.mkdirSync(path.join(hdd(), 'Mainframe', 'Minecraft-Backups'), { recursive: true });
    fs.writeFileSync(path.join(hdd(), 'Mainframe', 'Minecraft-Backups', 'privat.zip'), 'x');
    const { app, cookie } = await setup({ deps: { backup: place({ on: true }) } });
    expect((await app.inject({ method: 'DELETE', url: '/api/minecraft/backups/privat.zip', headers: { cookie } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/minecraft/backups/..%2Fprivat.zip/restore', headers: { cookie } })).statusCode).toBe(400);
    expect(fs.existsSync(path.join(hdd(), 'Mainframe', 'Minecraft-Backups', 'privat.zip'))).toBe(true);
  });

  it('speichert Zeitpläne und lehnt kaputte Uhrzeiten ab', async () => {
    const { app, cookie } = await setup({ deps: { backup: place({ on: true }) } });
    const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/minecraft/schedules', headers: { cookie }, payload });
    expect((await put({ backup: { enabled: true, time: '4:00', keep: 7 }, restart: { enabled: false, time: '05:00' } })).statusCode).toBe(400);
    const ok = await put({ backup: { enabled: true, time: '04:00', keep: 3 }, restart: { enabled: false, time: '05:00' } });
    expect(ok.statusCode).toBe(200);
    const list = (await app.inject({ method: 'GET', url: '/api/minecraft/backups', headers: { cookie } })).json();
    expect(list.schedules).toEqual({ backup: { enabled: true, time: '04:00', keep: 3 }, restart: { enabled: false, time: '05:00' } });
    expect(Date.parse(list.nextBackupAt)).toBeGreaterThan(Date.now() - 121 * 60_000);
    expect(new Date(list.nextBackupAt).getHours()).toBe(4);
  });

  it('erklärt den letzten Absturz und lässt ihn ausblenden', async () => {
    const { app, cookie } = await setup();
    const write = (rel: string, data: string) => {
      const f = path.join(dataRoot, 'apps', 'minecraft', 'data', rel);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, data);
    };
    const get = async () => (await app.inject({ method: 'GET', url: '/api/minecraft/crash', headers: { cookie } })).json().crash;
    expect(await get()).toBeNull();
    write('crash-reports/crash-2026-11-28_19.12.19-server.txt', 'Description: Watching Server\nSuggested: x\n');
    write('crash-reports/notiz.txt', 'egal');
    const c = await get();
    expect(c).toMatchObject({ id: 'crash-2026-11-28_19.12.19-server.txt', title: 'Der Server hing zu lange', source: 'crash-report', file: 'crash-reports/crash-2026-11-28_19.12.19-server.txt', recent: 1 });
    const dismiss = (id: unknown) => app.inject({ method: 'POST', url: '/api/minecraft/crash/dismiss', headers: { cookie }, payload: { id } });
    expect((await dismiss('../../etc/passwd')).statusCode).toBe(400);
    expect((await dismiss(c.id)).statusCode).toBe(200);
    expect(await get()).toBeNull();
  });

  it('misst den Verlauf: Spieler, TPS und RAM', async () => {
    const { app, cookie, compose } = await setup({ deps: { historyTickMs: 20 } });
    compose.execFn = (args) => (args[1] === 'list' ? 'There are 2 of a max of 20 players online: Steve, Alex' : args[1] === 'tick query' ? 'Target tick rate: 20.0 per second. Average time per tick: 25.0ms' : 'ok');
    await new Promise((r) => setTimeout(r, 120));
    const res = await app.inject({ method: 'GET', url: '/api/minecraft/history?hours=6', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const h = res.json() as { points: { players: number | null; tps: number | null }[]; memLimitMb: number | null };
    expect(h.points.length).toBeGreaterThan(0);
    expect(h.points.at(-1)).toMatchObject({ players: 2, tps: 20 });
  });

  it('speichert Chat-Nachrichten und sendet eine zum Ausprobieren', async () => {
    const { app, cookie, compose } = await setup();
    compose.execFn = () => 'ok';
    const put = (payload: unknown) => app.inject({ method: 'PUT', url: '/api/minecraft/broadcasts', headers: { cookie }, payload: payload as object });
    expect((await put([{ text: 'x', everyMin: 5, enabled: true }])).statusCode).toBe(400);
    const ok = await put([{ id: 'neu-1', text: 'Discord: hier', everyMin: 60, enabled: true }]);
    expect(ok.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/broadcasts', headers: { cookie } })).json()).toEqual([{ id: 'neu-1', text: 'Discord: hier', everyMin: 60, enabled: true }]);
    const send = await app.inject({ method: 'POST', url: '/api/minecraft/broadcasts/send', headers: { cookie }, payload: { text: 'Hallo "alle"' } });
    expect(send.statusCode).toBe(200);
    expect(compose.calls.at(-1)).toContain('tellraw @a');
    expect((await app.inject({ method: 'POST', url: '/api/minecraft/broadcasts/send', headers: { cookie }, payload: { text: '' } })).statusCode).toBe(400);
  });
});

describe('Minecraft Dateibrowser', () => {
  const dataDir = () => path.join(dataRoot, 'apps', 'minecraft', 'data');
  const put = (rel: string, data: string) => {
    const f = path.join(dataDir(), rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, data);
  };

  it('listet, liest und speichert Text, erkennt fremde Änderungen', async () => {
    const { app, cookie } = await setup();
    put('config/lithium.properties', 'a=1\n');
    put('mods/x.jar', 'PK\0\0binär');
    const list = (await app.inject({ method: 'GET', url: '/api/minecraft/files?path=', headers: { cookie } })).json();
    expect(list.entries.filter((e: { type: string }) => e.type === 'dir').map((e: { name: string }) => e.name)).toEqual(expect.arrayContaining(['config', 'mods']));
    const read = (await app.inject({ method: 'GET', url: '/api/minecraft/files/content?path=config/lithium.properties', headers: { cookie } })).json();
    expect(read.text).toBe('a=1\n');
    const save = await app.inject({ method: 'PUT', url: '/api/minecraft/files/content?path=config/lithium.properties', headers: { cookie }, payload: { text: 'a=2\n', modified: read.modified } });
    expect(save.statusCode).toBe(200);
    expect(fs.readFileSync(path.join(dataDir(), 'config/lithium.properties'), 'utf8')).toBe('a=2\n');
    const stale = await app.inject({ method: 'PUT', url: '/api/minecraft/files/content?path=config/lithium.properties', headers: { cookie }, payload: { text: 'a=3\n', modified: '2000-01-01T00:00:00.000Z' } });
    expect(stale.statusCode).toBe(409);
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/files/content?path=mods/x.jar', headers: { cookie } })).statusCode).toBe(415);
    const dl = await app.inject({ method: 'GET', url: '/api/minecraft/files/download?path=mods/x.jar', headers: { cookie } });
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-disposition']).toContain('x.jar');
    expect(dl.rawPayload.toString()).toBe('PK\0\0binär');
  });

  it('kommt nicht aus dem Serverordner heraus', async () => {
    const { app, cookie } = await setup();
    put('ok.txt', 'x');
    for (const p of ['../app-state.json', 'a/../../x', '..', 'a\..\b', '/etc/passwd']) {
      expect((await app.inject({ method: 'GET', url: `/api/minecraft/files/content?path=${encodeURIComponent(p)}`, headers: { cookie } })).statusCode).not.toBe(200);
    }
    expect((await app.inject({ method: 'POST', url: '/api/minecraft/files/mkdir', headers: { cookie }, payload: { path: '', name: '../raus' } })).statusCode).toBe(400);
    expect(fs.existsSync(path.join(dataRoot, 'apps', 'minecraft', 'raus'))).toBe(false);
  });

  it.skipIf(process.platform === 'win32')('folgt keinem Link', async () => {
    const { app, cookie } = await setup();
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.writeFileSync(path.join(dataRoot, 'geheim.txt'), 'geheim');
    fs.symlinkSync(path.join(dataRoot, 'geheim.txt'), path.join(dataDir(), 'link.txt'));
    fs.symlinkSync(dataRoot, path.join(dataDir(), 'linkdir'));
    const list = (await app.inject({ method: 'GET', url: '/api/minecraft/files', headers: { cookie } })).json();
    expect(list.entries.find((e: { name: string }) => e.name === 'link.txt').type).toBe('link');
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/files/content?path=link.txt', headers: { cookie } })).statusCode).not.toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/files/download?path=link.txt', headers: { cookie } })).statusCode).not.toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/files?path=linkdir', headers: { cookie } })).statusCode).not.toBe(200);
    expect((await app.inject({ method: 'PUT', url: '/api/minecraft/files/content?path=linkdir/geheim.txt', headers: { cookie }, payload: { text: 'kaputt' } })).statusCode).not.toBe(200);
    expect(fs.readFileSync(path.join(dataRoot, 'geheim.txt'), 'utf8')).toBe('geheim');
  });

  it('löscht Dateien und leere Ordner, aber keine Welt und nichts Wichtiges', async () => {
    const { app, cookie } = await setup();
    put('world/level.dat', 'L');
    put('logs/alt.log', 'x');
    put('server.properties', 'motd=x\n');
    fs.mkdirSync(path.join(dataDir(), 'leer'));
    const del = (p: string) => app.inject({ method: 'DELETE', url: `/api/minecraft/files?path=${encodeURIComponent(p)}`, headers: { cookie } });
    expect((await del('world')).statusCode).toBe(409);
    expect((await del('logs')).statusCode).toBe(409);
    expect((await del('server.properties')).statusCode).toBe(409);
    expect((await del('logs/alt.log')).statusCode).toBe(200);
    expect((await del('leer')).statusCode).toBe(200);
    expect(fs.existsSync(path.join(dataDir(), 'world', 'level.dat'))).toBe(true);
    const ren = (p: string, name: string) => app.inject({ method: 'POST', url: '/api/minecraft/files/rename', headers: { cookie }, payload: { path: p, name } });
    expect((await ren('world', 'w2')).statusCode).toBe(409);
    expect((await ren('logs', 'protokolle')).statusCode).toBe(200);
  });

  it('lädt Dateien hoch, überschreibt nur auf Wunsch', async () => {
    const { app, cookie } = await setup();
    put('config/a.json', '{}');
    const up = (name: string, body: string, overwrite = false) => app.inject({
      method: 'PUT', url: `/api/minecraft/files/upload?path=config&name=${encodeURIComponent(name)}${overwrite ? '&overwrite=1' : ''}`,
      headers: { cookie, 'content-type': 'application/octet-stream' }, payload: Buffer.from(body),
    });
    expect((await up('b.json', '{"b":1}')).statusCode).toBe(200);
    expect(fs.readFileSync(path.join(dataDir(), 'config/b.json'), 'utf8')).toBe('{"b":1}');
    expect((await up('a.json', 'neu')).statusCode).toBe(409);
    expect((await up('a.json', 'neu', true)).statusCode).toBe(200);
    expect(fs.readFileSync(path.join(dataDir(), 'config/a.json'), 'utf8')).toBe('neu');
    expect((await up('../x', 'x')).statusCode).toBe(400);
  });
});
