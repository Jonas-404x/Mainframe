import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppEngine } from '../src/apps/engine.ts';
import { buildApp } from '../src/app.ts';
import { openDb, type Db } from '../src/db.ts';
import type { DiscordBridge, DiscordConfig, DiscordHooks, DiscordStatus } from '../src/discord/bridge.ts';
import type { InfoCard } from '../src/discord/commands.ts';
import { resolveCardChannels } from '../src/discord/commands.ts';
import { registerDiscord } from '../src/discord/routes.ts';
import { createDiscordService } from '../src/discord/service.ts';
import { createDiscordConfig, DISCORD_EVENT_DEFAULTS } from '../src/discord/settings.ts';
import { setupAndLogin, testConfig, testDeps } from './helpers.ts';

const TOKEN = `${'A'.repeat(24)}.${'B'.repeat(6)}.${'C'.repeat(27)}`;
const IDS = { guildId: '111111111111111111', statusChannelId: '222222222222222222', chatChannelId: '333333333333333333' };
const STEVE = '069a79f4-44e9-4726-a5be-fca90e38aaf5';

function fakeBridge(opts: { failStart?: boolean } = {}) {
  const sent: { kind: string; data: unknown }[] = [];
  let onChat: ((m: { author: string; text: string }) => void) | null = null;
  let config: DiscordConfig | null = null;
  const statuses: DiscordStatus[] = [];
  const cards: InfoCard[][] = [];
  let channelList: { id: string; name: string }[] | null = null;
  let hooksRef: DiscordHooks | null = null;
  const create = (cfg: DiscordConfig, hooks: DiscordHooks): DiscordBridge => {
    config = cfg;
    hooksRef = hooks;
    onChat = hooks.onChatFromDiscord;
    return {
      start: async () => { if (opts.failStart) throw new Error('Discord bridge start failed. Check configuration, intents and permissions.'); },
      stop: async () => { sent.push({ kind: 'stop', data: null }); },
      setStatus: async (s) => { statuses.push(s); },
      postChat: async (m) => { sent.push({ kind: 'chat', data: m }); },
      postEvent: async (e) => { sent.push({ kind: 'event', data: e }); },
      setCards: async (c) => { cards.push(c); },
      notes: () => ['Hinweis'],
      channels: () => channelList,
      dm: async (userId, embed) => { sent.push({ kind: 'dm', data: { userId, embed } }); return true; },
    };
  };
  return { create, sent, statuses, cards, setChannels: (c: { id: string; name: string }[] | null) => { channelList = c; }, hooks: () => hooksRef!, chat: (m: { author: string; text: string }) => onChat?.(m), config: () => config };
}

function fakeEngine(state: { running: boolean }) {
  const execs: string[] = [];
  const started = { at: '2026-11-29T10:00:00Z' };
  let lineCb: ((l: string) => void) | null = null;
  let endCb: (() => void) | null = null;
  const follows: { tail?: number; since?: number }[] = [];
  const engine = {
    list: async () => [{ id: 'minecraft', name: 'Minecraft', state: state.running ? 'running' : 'stopped', error: null, webUiUrl: null, installedAt: '' }],
    exec: async (_id: string, _svc: string, args: string[]) => {
      execs.push(args[1]);
      return args[1] === 'list uuids' ? `There are 1 of a max of 20 players online: Steve (${STEVE})` : '';
    },
    values: async () => ({ version: '26.3', serverType: 'FABRIC' }),
    appDataDir: () => path.join(dir, 'mc'),
    inspect: async () => ({ containers: [{ startedAt: started.at }], logs: [] }),
    followLogs: async (_id: string, cb: (l: string) => void, o?: { tail?: number; since?: number; onEnd?: () => void }) => {
      lineCb = cb;
      endCb = o?.onEnd ?? null;
      follows.push(o?.since ? { since: o.since } : { tail: o?.tail });
      return () => { lineCb = null; };
    },
  } as unknown as AppEngine;
  return { engine, execs, follows, started, line: (l: string) => lineCb?.(l), end: () => endCb?.() };
}

let dir: string;
let db: Db;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-dc-'));
  fs.mkdirSync(path.join(dir, 'mc'));
  fs.writeFileSync(path.join(dir, 'mc', 'server.properties'), 'motd=\u00a76Hallo\n');
  db = openDb(path.join(dir, 'test.db'));
});
afterEach(() => {
  db.close?.();
  fs.rmSync(dir, { recursive: true, force: true });
});

// Senden läuft über eine Warteschlange mit Datei-Lesen (usercache): kurz warten statt nur einen Tick.
const flush = () => new Promise((r) => setTimeout(r, 30));

describe('Discord-Dienst', () => {
  it('bleibt aus, bis alles eingetragen und eingeschaltet ist', async () => {
    const config = createDiscordConfig(db);
    const b = fakeBridge();
    const svc = createDiscordService({ engine: fakeEngine({ running: true }).engine, config, createBridge: b.create });
    await svc.restart();
    expect(svc.state().state).toBe('off');
    config.update({ enabled: true, ...IDS });
    await svc.restart();
    expect(svc.state().state).toBe('incomplete');
    config.setToken(TOKEN);
    await svc.restart();
    expect(svc.state().state).toBe('connected');
    expect(b.config()).toEqual({ token: TOKEN, ...IDS });
  });

  it('leitet Chat und Ereignisse weiter und schickt den Status', async () => {
    const config = createDiscordConfig(db);
    config.update({ enabled: true, ...IDS });
    config.setToken(TOKEN);
    const e = fakeEngine({ running: true });
    const b = fakeBridge();
    const svc = createDiscordService({ engine: e.engine, config, createBridge: b.create });
    await svc.restart();
    expect(e.follows).toEqual([{ tail: 0 }]);
    expect(b.statuses.at(-1)).toMatchObject({ online: true, players: 1, max: 20, names: ['Steve'], version: '26.3', serverType: 'Fabric', motdAnsi: expect.stringContaining('Hallo'), startedAt: Date.parse('2026-11-29T10:00:00Z') });
    e.line('[19:22:01] [Server thread/INFO]: <Steve> hallo');
    e.line('[19:22:02] [Server thread/INFO]: Steve was slain by Zombie');
    e.line('[19:22:03] [Server thread/INFO]: Alex joined the game');
    await flush();
    expect(b.sent).toContainEqual({ kind: 'chat', data: { player: 'Steve', uuid: STEVE, text: 'hallo' } });
    expect(b.sent).toContainEqual({ kind: 'event', data: { kind: 'death', player: 'Steve', uuid: STEVE, text: 'Steve was slain by Zombie' } });
    expect(b.sent).toContainEqual({ kind: 'event', data: { kind: 'join', player: 'Alex', text: 'Alex ist beigetreten' } });
  });

  it('leitet Chat aus Minecraft 26 mit Abzeichen weiter und der Chat-Schalter wirkt', async () => {
    const config = createDiscordConfig(db);
    config.update({ enabled: true, ...IDS });
    config.setToken(TOKEN);
    const e = fakeEngine({ running: true });
    const b = fakeBridge();
    const svc = createDiscordService({ engine: e.engine, config, createBridge: b.create });
    await svc.restart();
    const chats = () => b.sent.filter((x) => x.kind === 'chat').map((x) => (x.data as { text: string }).text);
    e.line('[20:40:46] [Server thread/INFO]: System chat: [Admin] Alex joined the game');
    e.line('[20:40:56] [Server thread/INFO]: <[Admin] Steve> eins');
    await flush();
    expect(b.sent).toContainEqual({ kind: 'chat', data: { player: 'Steve', uuid: STEVE, text: 'eins' } });
    expect(b.sent).toContainEqual({ kind: 'event', data: { kind: 'join', player: 'Alex', text: 'Alex ist beigetreten' } });
    // Schalter aus (wie auf der Discord-Seite): danach kein Chat mehr.
    config.update({ events: { chat: false } });
    await svc.restart();
    e.line('[20:42:00] [Server thread/INFO]: <[Admin] Steve> zwei');
    await flush();
    expect(chats()).toEqual(['eins']);
    config.update({ events: { chat: true } });
    await svc.restart();
    e.line('[20:42:06] [Server thread/INFO]: <[Admin] Steve> drei');
    await flush();
    expect(chats()).toEqual(['eins', 'drei']);
  });

  it('/bescheid merkt sich Spieler und schreibt eine Direktnachricht beim Beitreten', async () => {
    const config = createDiscordConfig(db);
    config.update({ enabled: true, ...IDS, serverName: 'Unser Server', events: { ...DISCORD_EVENT_DEFAULTS, join: false } });
    config.setToken(TOKEN);
    const e = fakeEngine({ running: true });
    const b = fakeBridge();
    const svc = createDiscordService({ engine: e.engine, config, createBridge: b.create });
    await svc.restart();
    const ask = (spieler?: string, userId = '123456789012345678') => b.hooks().onCommand!({ name: 'bescheid', options: spieler === undefined ? {} : { spieler }, userId });
    expect((await ask()).description).toContain('Noch bei niemandem');
    expect((await ask('Alex')).description).toContain('Alex');
    expect((await ask(undefined)).description).toContain('Alex');
    expect((await ask('kein name!')).description).toContain('kein Minecraft-Name');
    e.line('[19:22:03] [Server thread/INFO]: Alex joined the game');
    e.line('[19:22:04] [Server thread/INFO]: Steve joined the game');
    await flush();
    const dms = b.sent.filter((x) => x.kind === 'dm');
    expect(dms).toHaveLength(1);
    expect(dms[0]!.data).toMatchObject({ userId: '123456789012345678', embed: { author: { name: 'Alex ist jetzt online' }, description: expect.stringContaining('Unser Server') } });
    // Beitritte im Kanal sind aus, die Direktnachricht kommt trotzdem; zweimal kurz nacheinander nur einmal.
    expect(b.sent.some((x) => x.kind === 'event')).toBe(false);
    e.line('[19:25:03] [Server thread/INFO]: Alex left the game');
    e.line('[19:25:04] [Server thread/INFO]: Alex joined the game');
    await flush();
    expect(b.sent.filter((x) => x.kind === 'dm')).toHaveLength(1);
    expect((await ask('alex')).description).toContain('nicht mehr');
  });

  it('findet die UUID neuer Spieler in der usercache.json und hält die Reihenfolge', async () => {
    const ALEX = 'a69f5d23-4bd0-4db8-a416-d50d6f82baa2';
    fs.writeFileSync(path.join(dir, 'mc', 'usercache.json'), JSON.stringify([{ name: 'Alex', uuid: ALEX, expiresOn: 'x' }]));
    const config = createDiscordConfig(db);
    config.update({ enabled: true, ...IDS });
    config.setToken(TOKEN);
    const e = fakeEngine({ running: true });
    const b = fakeBridge();
    const svc = createDiscordService({ engine: e.engine, config, createBridge: b.create });
    await svc.restart();
    e.line('[19:22:03] [Server thread/INFO]: Alex joined the game');
    e.line('[19:22:04] [Server thread/INFO]: <Alex> eins');
    e.line('[19:22:05] [Server thread/INFO]: <Steve> zwei');
    e.line('[19:22:06] [Server thread/INFO]: <Bob> drei');
    await flush();
    const out = b.sent.filter((x) => x.kind !== 'stop').map((x) => x.data);
    expect(out).toEqual([
      { kind: 'join', player: 'Alex', uuid: ALEX, text: 'Alex ist beigetreten' },
      { player: 'Alex', uuid: ALEX, text: 'eins' },
      { player: 'Steve', uuid: STEVE, text: 'zwei' },
      { player: 'Bob', text: 'drei' },
    ]);
  });

  it('schickt nur die Nachrichten, die eingeschaltet sind', async () => {
    const config = createDiscordConfig(db);
    config.update({ enabled: true, ...IDS, events: { chat: false, death: false } });
    config.setToken(TOKEN);
    const e = fakeEngine({ running: true });
    const b = fakeBridge();
    const svc = createDiscordService({ engine: e.engine, config, createBridge: b.create });
    await svc.restart();
    e.line('[19:22:01] [Server thread/INFO]: <Steve> hallo');
    e.line('[19:22:02] [Server thread/INFO]: Steve was slain by Zombie');
    e.line('[19:22:03] [Server thread/INFO]: Alex joined the game');
    await flush();
    expect(b.sent.filter((x) => x.kind === 'chat')).toHaveLength(0);
    expect(b.sent.some((x) => JSON.stringify(x).includes('slain'))).toBe(false);
    expect(b.sent.some((x) => JSON.stringify(x).includes('Alex ist beigetreten'))).toBe(true);
    expect(config.get().events).toMatchObject({ chat: false, death: false, join: true, discordToGame: true });
  });

  it('schickt Discord-Nachrichten mit Abzeichen nach Minecraft, aber nur wenn der Server läuft', async () => {
    const config = createDiscordConfig(db);
    config.update({ enabled: true, ...IDS });
    config.setToken(TOKEN);
    const state = { running: true };
    const e = fakeEngine(state);
    const b = fakeBridge();
    const svc = createDiscordService({ engine: e.engine, config, createBridge: b.create });
    await svc.restart();
    b.chat({ author: 'Jonas', text: 'moin' });
    await new Promise((r) => setTimeout(r, 10));
    expect(e.execs.some((c) => c.startsWith('tellraw @a ') && c.includes('[Discord] ') && c.includes(': moin'))).toBe(true);
    state.running = false;
    const before = e.execs.length;
    b.chat({ author: 'Jonas', text: 'niemand da' });
    await new Promise((r) => setTimeout(r, 10));
    expect(e.execs.length).toBe(before);
  });

  it('meldet einen Fehler und versucht es nicht bei jedem Takt neu', async () => {
    const config = createDiscordConfig(db);
    config.update({ enabled: true, ...IDS });
    config.setToken(TOKEN);
    let starts = 0;
    const b = fakeBridge({ failStart: true });
    const create: typeof b.create = (c, h) => { starts++; return b.create(c, h); };
    const svc = createDiscordService({ engine: fakeEngine({ running: true }).engine, config, createBridge: create });
    await svc.restart();
    expect(svc.state()).toMatchObject({ state: 'error' });
    expect(svc.state().error).toContain('Message Content Intent');
    await svc.tick();
    expect(starts).toBe(1);
  });
});

describe('Discord-Dienst: robust', () => {
  const ready = () => {
    const config = createDiscordConfig(db);
    config.update({ enabled: true, ...IDS });
    config.setToken(TOKEN);
    return config;
  };

  it('abonniert das Log neu, wenn der Strom endet', async () => {
    const e = fakeEngine({ running: true });
    const svc = createDiscordService({ engine: e.engine, config: ready(), createBridge: fakeBridge().create });
    await svc.restart();
    await svc.tick();
    expect(e.follows).toHaveLength(1);
    e.end();
    await svc.tick();
    expect(e.follows).toHaveLength(2);
  });

  it('liest nach einem Neustart das Log ab Containerstart, damit „gestartet“ nicht fehlt', async () => {
    const e = fakeEngine({ running: true });
    const svc = createDiscordService({ engine: e.engine, config: ready(), createBridge: fakeBridge().create });
    await svc.restart();
    await svc.tick();
    expect(e.follows).toEqual([{ tail: 0 }]);
    e.end();
    e.started.at = '2026-11-29T11:00:00Z';
    await svc.tick();
    expect(e.follows[1]).toEqual({ since: Date.parse('2026-11-29T11:00:00Z') / 1000 });
  });

  it('nach dem Ausschalten schickt eine späte Discord-Nachricht nichts mehr', async () => {
    const config = ready();
    const e = fakeEngine({ running: true });
    const b = fakeBridge();
    const svc = createDiscordService({ engine: e.engine, config, createBridge: b.create });
    await svc.restart();
    b.chat({ author: 'Jonas', text: 'zu spät' });
    await svc.stop();
    await new Promise((r) => setTimeout(r, 10));
    expect(e.execs.some((c) => c.startsWith('tellraw'))).toBe(false);
  });

  it('nimmt beim Wiederversuch dieselbe Brücke (keine doppelte Statusnachricht)', async () => {
    let starts = 0;
    let made = 0;
    const create = (() => {
      made++;
      return { start: async () => { starts++; if (starts === 1) throw new Error('x'); }, stop: async () => {}, setStatus: async () => {}, postChat: async () => {}, postEvent: async () => {}, setCards: async () => {}, notes: () => [], channels: () => null };
    }) as unknown as Parameters<typeof createDiscordService>[0]['createBridge'];
    const svc = createDiscordService({ engine: fakeEngine({ running: true }).engine, config: ready(), createBridge: create });
    await svc.restart();
    expect(svc.state().state).toBe('error');
    await svc.restart();
    expect(svc.state().state).toBe('connected');
    expect(made).toBe(1);
  });

  it('ein fehlgeschlagener Status bringt den Takt nicht zum Absturz', async () => {
    const b = fakeBridge();
    const create: typeof b.create = (c, h) => ({ ...b.create(c, h), setStatus: async () => { throw new Error('discord down'); } });
    const svc = createDiscordService({ engine: fakeEngine({ running: true }).engine, config: ready(), createBridge: create });
    await svc.restart();
    await expect(svc.tick()).resolves.toBeUndefined();
  });
});

describe('Discord-Routen', () => {
  async function setup() {
    const b = fakeBridge();
    const plugin = registerDiscord(fakeEngine({ running: true }).engine, db, { createBridge: b.create, tickMs: 0 });
    const app = await buildApp(testDeps({ config: testConfig({ dataRoot: dir }), db, plugins: [plugin] }));
    const cookie = await setupAndLogin(app);
    return { app, cookie };
  }

  it('verlangt eine Anmeldung', async () => {
    const { app } = await setup();
    expect((await app.inject({ method: 'GET', url: '/api/discord' })).statusCode).toBe(401);
    await app.close();
  });

  it('speichert Einstellungen und Token, gibt den Token aber nie heraus', async () => {
    const { app, cookie } = await setup();
    let res = await app.inject({ method: 'PUT', url: '/api/discord', headers: { cookie }, payload: { enabled: true, ...IDS } });
    expect(res.json()).toMatchObject({ enabled: true, ...IDS, hasToken: false, state: 'incomplete' });
    res = await app.inject({ method: 'PUT', url: '/api/discord/token', headers: { cookie }, payload: { token: TOKEN } });
    expect(res.json()).toMatchObject({ hasToken: true, state: 'connected' });
    const get = await app.inject({ method: 'GET', url: '/api/discord', headers: { cookie } });
    expect(get.body).not.toContain(TOKEN);
    expect(get.body).not.toContain('CCCC');
    res = await app.inject({ method: 'DELETE', url: '/api/discord/token', headers: { cookie } });
    expect(res.json()).toMatchObject({ hasToken: false, state: 'incomplete' });
    await app.close();
  });

  it('weist falsche IDs und Tokens ab', async () => {
    const { app, cookie } = await setup();
    expect((await app.inject({ method: 'PUT', url: '/api/discord', headers: { cookie }, payload: { guildId: 'abc' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: '/api/discord', headers: { cookie }, payload: { foo: 1 } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: '/api/discord/token', headers: { cookie }, payload: { token: 'kurz' } })).statusCode).toBe(400);
    await app.close();
  });

  describe('Slash-Befehle', () => {
    const ALEX = 'a69f5d23-4bd0-4db8-a416-d50d6f82baa2';
    const setup = async (extra: Record<string, unknown> = {}) => {
      fs.writeFileSync(path.join(dir, 'mc', 'usercache.json'), JSON.stringify([{ name: 'Steve', uuid: STEVE }, { name: 'Alex', uuid: ALEX }]));
      fs.mkdirSync(path.join(dir, 'mc', 'world', 'stats'), { recursive: true });
      const stat = (ticks: number, deaths: number) => JSON.stringify({ stats: { 'minecraft:custom': { 'minecraft:play_time': ticks, 'minecraft:deaths': deaths } } });
      fs.writeFileSync(path.join(dir, 'mc', 'world', 'stats', `${STEVE}.json`), stat(20 * 3725, 3));
      fs.writeFileSync(path.join(dir, 'mc', 'world', 'stats', `${ALEX}.json`), stat(20 * 60, 9));
      const config = createDiscordConfig(db);
      config.update({ enabled: true, ...IDS, ...extra });
      config.setToken(TOKEN);
      const e = fakeEngine({ running: true });
      const b = fakeBridge();
      const svc = createDiscordService({ engine: e.engine, config, createBridge: b.create });
      await svc.restart();
      const ask = (name: string, options: Record<string, string> = {}) => b.hooks().onCommand!({ name, options });
      return { b, e, svc, ask };
    };

    it('zeigt Spielzeit und Statistik, auch bei anderer Groß-/Kleinschreibung', async () => {
      const { ask } = await setup();
      const pt = await ask('spielzeit', { spieler: 'steve' });
      expect(pt.title).toContain('1 h 2 min');
      expect(pt.author?.name).toBe('Steve');
      expect(pt.author?.icon_url).toBe(`https://mc-heads.net/avatar/${STEVE.replace(/-/g, '')}/64`);
      const st = await ask('stats', { spieler: 'Steve' });
      expect(st.fields?.find((f) => f.name.includes('Tode'))?.value).toBe('3');
      expect(st.description).toContain('online');
    });

    it('sagt freundlich Bescheid bei unbekannten oder kaputten Namen', async () => {
      const { ask, e } = await setup();
      expect((await ask('stats', { spieler: 'Niemand' })).description).toContain('war noch nie');
      expect((await ask('stats', { spieler: '../x' })).description).toContain('kein Minecraft-Name');
      expect((await ask('stats', {})).description).toContain('kein Minecraft-Name');
      expect(e.execs.every((c) => c === 'list uuids')).toBe(true);
    });

    it('macht Bestenlisten und zeigt, wer online ist', async () => {
      const { ask } = await setup();
      const top = await ask('top', { was: 'tode' });
      expect(top.description?.split('\n')[0]).toContain('Alex');
      expect((await ask('top', { was: 'quatsch' })).title).toContain('Spielzeit');
      const on = await ask('online');
      expect(on.title).toContain('1 / 20');
      expect(on.description).toContain('Steve');
    });

    it('zeigt die Adresse und schickt Info-Karten nur für eingetragene Kanäle', async () => {
      const { ask, b, svc } = await setup({ address: 'mc.example.org:25565', cards: { befehle: '444444444444444444' } });
      expect((await ask('adresse')).description).toContain('mc.example.org:25565');
      expect((await ask('version')).description).toContain('26.3');
      expect((await ask('hilfe')).description).toContain('/stats');
      const keys = b.cards.at(-1)!.map((c) => c.key);
      expect(keys).toEqual(['status', 'chat', 'befehle']);
      expect(b.cards.at(-1)![2]!.channelId).toBe('444444444444444444');
      expect(svc.state().warnings).toEqual(['Hinweis']);
    });

    it('/start startet einen gestoppten Server, nur wenn erlaubt', async () => {
      const config = createDiscordConfig(db);
      config.update({ enabled: true, ...IDS });
      config.setToken(TOKEN);
      const state = { running: false };
      const e = fakeEngine(state);
      const starts: string[] = [];
      (e.engine as unknown as { start: (id: string) => Promise<void> }).start = async (id) => { starts.push(id); state.running = true; };
      const lines: string[] = [];
      let userStarts = 0;
      const b = fakeBridge();
      const svc = createDiscordService({ engine: e.engine, config, createBridge: b.create, log: (l) => lines.push(l), onUserStart: () => userStarts++ });
      await svc.restart();
      const ask = () => b.hooks().onCommand!({ name: 'start', options: {}, user: 'jonas' });
      expect((await ask()).title).toContain('Server startet');
      expect(starts).toEqual(['minecraft']);
      expect(userStarts).toBe(1);
      expect(lines.some((l) => l.includes('gestartet von jonas'))).toBe(true);
      // Läuft schon: kein zweiter Start.
      expect((await ask()).description).toContain('läuft schon');
      expect(starts).toHaveLength(1);
      // Ausgeschaltet: der Bot sagt das, nichts startet.
      state.running = false;
      config.update({ allowStart: false });
      expect((await ask()).description).toContain('ausgeschaltet');
      expect(starts).toHaveLength(1);
      expect(config.get().allowStart).toBe(false);
    });

    it('schlägt bekannte Namen beim Tippen vor', async () => {
      const { b } = await setup();
      expect(await b.hooks().onAutocomplete!('a')).toEqual(['Alex']);
    });

    it('lehnt eine Adresse mit Leerzeichen oder Link ab', () => {
      const config = createDiscordConfig(db);
      expect(() => config.update({ address: 'https://evil.example' })).toThrow();
      expect(() => config.update({ address: 'a b' })).toThrow();
      expect(config.update({ address: ' mc.example.org ' }).address).toBe('mc.example.org');
    });
  });

  describe('Info-Karten in jedem Kanal', () => {
    it('erkennt Kanalnamen in Zierschrift', () => {
      const fancy = [
        { id: '600000000000000001', name: '👋𝗪𝗜𝗟𝗟𝗞𝗢𝗠𝗠𝗘𝗡' },
        { id: '600000000000000002', name: '📜𝗥𝗘𝗚𝗘𝗟𝗡' },
        { id: '600000000000000003', name: '📢𝗨𝗣𝗗𝗔𝗧𝗘𝗦' },
        { id: '600000000000000004', name: '🌐𝗦𝗘𝗥𝗩𝗘𝗥𝗔𝗗𝗥𝗘𝗦𝗦𝗘' },
        { id: '600000000000000005', name: '🤖𝗕𝗘𝗙𝗘𝗛𝗟𝗘' },
        { id: '600000000000000006', name: '📸𝗦𝗖𝗥𝗘𝗘𝗡𝗦𝗛𝗢𝗧𝗦' },
      ];
      expect(resolveCardChannels({}, fancy, [])).toEqual({
        willkommen: '600000000000000001', regeln: '600000000000000002', updates: '600000000000000003',
        adresse: '600000000000000004', befehle: '600000000000000005', screenshots: '600000000000000006', bestenliste: null,
        systemstatus: null, livewerte: null, meldungen: null, protokoll: null,
      });
    });

    const CH = [
      { id: '500000000000000009', name: 'new-seeds' },
      { id: '500000000000000001', name: '👋willkommen' },
      { id: '500000000000000002', name: '📜regeln' },
      { id: '500000000000000003', name: '📢updates' },
      { id: '500000000000000004', name: '🌐serveradresse' },
      { id: IDS.statusChannelId, name: '📡mc-status' },
      { id: IDS.chatChannelId, name: '💬minecraft-chat' },
      { id: '500000000000000007', name: '🤖befehle' },
      { id: '500000000000000008', name: 'tipps' },
    ];
    it('findet die Kanäle am Namen und schickt in jeden eine Karte', async () => {
      const config = createDiscordConfig(db);
      config.update({ enabled: true, ...IDS, serverName: 'Jonas Craft', address: 'mc.example.org' });
      config.setToken(TOKEN);
      const b = fakeBridge();
      b.setChannels(CH);
      const svc = createDiscordService({ engine: fakeEngine({ running: true }).engine, config, createBridge: b.create });
      await svc.restart();
      const cards = b.cards.at(-1)!;
      expect(cards.map((c) => `${c.key}:${c.channelId}`)).toEqual([
        'willkommen:500000000000000001', 'regeln:500000000000000002', `status:${IDS.statusChannelId}`, `chat:${IDS.chatChannelId}`,
        'befehle:500000000000000007', 'adresse:500000000000000004', 'updates:500000000000000003',
      ]);
      const welcome = JSON.stringify(cards[0]!.embed);
      expect(welcome).toContain('Jonas Craft');
      expect(welcome).toContain('<#500000000000000002>');
      expect(welcome).toContain('mc.example.org');
      expect(JSON.stringify(cards[1]!.embed)).toContain('Griefing');
      expect(cards.every((c) => c.embed.footer?.text === `Mainframe · Info · ${c.key}`)).toBe(true);
      expect(svc.state().cardChannels.befehle).toBe('500000000000000007');
      expect(svc.state().channels).toHaveLength(9);
    });

    it('nimmt feste Kanäle, „off“ und eigene Regeln', async () => {
      const config = createDiscordConfig(db);
      config.update({ enabled: true, ...IDS, cards: { updates: 'off', befehle: '500000000000000008' }, rules: ['Nur Holz abbauen', '', 'Keine TNT'].join(String.fromCharCode(10)) });
      config.setToken(TOKEN);
      const b = fakeBridge();
      b.setChannels(CH);
      const svc = createDiscordService({ engine: fakeEngine({ running: true }).engine, config, createBridge: b.create });
      await svc.restart();
      const cards = b.cards.at(-1)!;
      expect(cards.some((c) => c.key === 'updates')).toBe(false);
      expect(cards.find((c) => c.key === 'befehle')?.channelId).toBe('500000000000000008');
      const rules = cards.find((c) => c.key === 'regeln')!.embed.description!;
      expect(rules).toContain('**1.** Nur Holz abbauen');
      expect(rules).toContain('**2.** Keine TNT');
      expect(rules).not.toContain('Griefing');
      // Leer heißt: wieder automatisch.
      expect(config.update({ cards: { befehle: '' } }).cards).toEqual({ updates: 'off' });
    });

    it('übernimmt die alten Felder für Befehle- und Adress-Kanal', () => {
      db.setSetting('discord_settings', JSON.stringify({ enabled: true, ...IDS, commandsChannelId: '500000000000000007', addressChannelId: '500000000000000004' }));
      const config = createDiscordConfig(db);
      expect(config.get().cards).toEqual({ befehle: '500000000000000007', adresse: '500000000000000004' });
      expect(config.get().enabled).toBe(true);
    });

    it('lehnt kaputte Regeln und Karten-Werte ab', () => {
      const config = createDiscordConfig(db);
      expect(() => config.update({ rules: 'x'.repeat(1501) })).toThrow();
      expect(() => config.update({ rules: 'a' + String.fromCharCode(7) + 'b' })).toThrow();
      expect(() => config.update({ cards: { willkommen: 'abc' } })).toThrow();
      expect(() => config.update({ cards: { quatsch: 'off' } })).toThrow();
    });
  });
});
