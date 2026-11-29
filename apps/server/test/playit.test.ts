import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { ComposeRunner } from '../src/apps/compose-runner.ts';
import type { DockerStatus } from '../src/apps/docker-status.ts';
import { createAppEngine } from '../src/apps/engine.ts';
import { createStateStore } from '../src/apps/state-store.ts';
import { loadCatalog } from '../src/catalog/loader.ts';
import { isPlayitKey, registerPlayit, toTunnel } from '../src/minecraft/playit.ts';
import { setupAndLogin, testConfig, testDeps } from './helpers.ts';

const repoRoot = path.resolve(import.meta.dirname, '../../..');
const KEY = 'a'.repeat(64);

class FakeCompose implements ComposeRunner {
  calls: string[] = [];
  async up() { this.calls.push('up'); }
  async down() { this.calls.push('down'); }
  async start() { this.calls.push('start'); }
  async stop() { this.calls.push('stop'); }
  async restart() { this.calls.push('restart'); }
  async exec() { return ''; }
}

const docker: DockerStatus = {
  ping: async () => true,
  containersByApp: async () => new Map([['playit', [{ state: 'running' }]]]),
  followLogs: async () => () => {},
  usage: async () => new Map(),
  df: async () => ({ Containers: [], Volumes: [] }),
  inspect: async () => ({ containers: [], logs: [] }),
};

const tunnel = {
  id: '11111111-2222-4333-8444-555555555555',
  name: 'Minecraft',
  port: { from: 41234, to: 41234 },
  local_ip: '127.0.0.1',
  local_port: 25565,
  tunnel_type: 'minecraft-java',
  assigned_domain: 'wort-zwei.gl.joinmc.link',
  custom_domain: null,
  disabled: null,
};

let dataRoot: string;
const openApps: { close(): Promise<unknown> }[] = [];
beforeEach(() => { dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-playit-')); });
afterEach(async () => {
  await Promise.all(openApps.splice(0).map((a) => a.close().catch(() => {})));
  fs.rmSync(dataRoot, { recursive: true, force: true });
});

async function setup() {
  const seen: { url: string; auth: string | null }[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const auth = new Headers(init?.headers).get('authorization');
    seen.push({ url: String(url), auth });
    if (auth !== `Agent-Key ${KEY}`) return new Response(JSON.stringify({ status: 'error', data: { type: 'auth', message: 'InvalidAgentKey' } }), { status: 401 });
    return new Response(JSON.stringify({ status: 'success', data: { tunnels: [tunnel], pending: [] } }));
  }) as typeof fetch;
  const compose = new FakeCompose();
  const engine = createAppEngine({
    config: testConfig({ dataRoot }),
    catalog: await loadCatalog(path.join(repoRoot, 'catalog')),
    compose,
    docker,
    store: createStateStore(dataRoot),
  });
  const app = await buildApp(testDeps({ config: testConfig({ dataRoot }), engine, plugins: [registerPlayit(engine, { fetchImpl })] }));
  openApps.push(app);
  const cookie = await setupAndLogin(app);
  return { app, cookie, compose, engine, seen };
}

describe('playit.gg', () => {
  it('macht aus Tunneln Adressen für Freunde', () => {
    expect(toTunnel(tunnel, 25565)).toMatchObject({ address: 'wort-zwei.gl.joinmc.link', minecraft: true, pointsHere: true, disabled: false });
    expect(toTunnel({ ...tunnel, tunnel_type: null }, 25565)!.address).toBe('wort-zwei.gl.joinmc.link:41234');
    expect(toTunnel({ ...tunnel, custom_domain: 'mc.example.com' }, 25565)!.address).toBe('mc.example.com');
    expect(toTunnel({ ...tunnel, local_port: 25566 }, 25565)!.pointsHere).toBe(false);
    expect(toTunnel({ ...tunnel, disabled: 'ByUser' }, 25565)!.disabled).toBe(true);
    expect(toTunnel({ ...tunnel, assigned_domain: 'evil; rm -rf' }, 25565)).toBeNull();
    expect(isPlayitKey(KEY)).toBe(true);
    expect(isPlayitKey('kurz')).toBe(false);
    expect(isPlayitKey('a'.repeat(20) + ' x')).toBe(false);
  });

  it('prüft den Schlüssel, startet den Agenten und zeigt die Adresse, ohne den Schlüssel preiszugeben', async () => {
    const { app, cookie, compose, engine, seen } = await setup();
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/playit', headers: { cookie } })).json()).toMatchObject({ installed: false, tunnels: [] });

    const bad = await app.inject({ method: 'PUT', url: '/api/minecraft/playit', headers: { cookie }, payload: { secretKey: 'b'.repeat(64) } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().message ?? bad.body).toContain('kennt diesen Schlüssel nicht');
    expect(compose.calls).toEqual([]);

    const ok = await app.inject({ method: 'PUT', url: '/api/minecraft/playit', headers: { cookie }, payload: { secretKey: KEY } });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).not.toContain(KEY);
    expect(ok.json()).toMatchObject({ installed: true, error: null, tunnels: [{ address: 'wort-zwei.gl.joinmc.link', pointsHere: true }] });
    expect(compose.calls).toContain('up');
    expect(seen.every((s) => s.url === 'https://api.playit.gg/agents/rundata')).toBe(true);
    const yml = fs.readFileSync(path.join(engine.appDataDir('playit'), '..', 'docker-compose.yml'), 'utf8');
    expect(yml).toContain('network_mode: host');
    expect(yml).toContain(KEY);

    const creds = await app.inject({ method: 'GET', url: '/api/apps/playit/credentials', headers: { cookie } });
    expect(creds.statusCode).toBe(200);
    expect(creds.body).not.toContain(KEY);

    const del = await app.inject({ method: 'DELETE', url: '/api/minecraft/playit', headers: { cookie } });
    expect(del.json()).toMatchObject({ installed: false });
  });

  it('lehnt Unsinn ab und braucht eine Anmeldung', async () => {
    const { app, cookie } = await setup();
    expect((await app.inject({ method: 'PUT', url: '/api/minecraft/playit', headers: { cookie }, payload: { secretKey: 'x; rm' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/minecraft/playit' })).statusCode).toBe(401);
  });
});

describe('playit.gg über die Apps-Seite', () => {
  it('prüft den Schlüssel auch beim normalen Installieren und wiederholt ihn nie', async () => {
    const { app, cookie, compose } = await setup();
    const weird = '${SECRET_KEY_12345678}';
    const res = await app.inject({ method: 'POST', url: '/api/apps/playit/install', headers: { cookie }, payload: { values: { secretKey: weird } } });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('SECRET_KEY_12345678');
    expect(compose.calls).not.toContain('up');
  });
});
