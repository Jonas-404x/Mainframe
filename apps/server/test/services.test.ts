import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { InstalledApp, ServiceStatus } from '@mainframe/shared';
import { buildApp } from '../src/app.ts';
import type { AppEngine } from '../src/apps/engine.ts';
import { openDb } from '../src/db.ts';
import { checkUrl, createChecker, type Target } from '../src/services/checker.ts';
import { createServiceStore } from '../src/services/store.ts';
import { createEventLog } from '../src/system/events.ts';
import { setupAndLogin, testDeps } from './helpers.ts';

const servers: http.Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

async function serve(handler: http.RequestListener): Promise<number> {
  const s = http.createServer(handler);
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  return (s.address() as AddressInfo).port;
}

describe('checkUrl', () => {
  it('meldet eine antwortende Webseite als erreichbar, einen Serverfehler nicht', async () => {
    const ok = await serve((_q, r) => r.end('hallo'));
    const bad = await serve((_q, r) => {
      r.statusCode = 500;
      r.end();
    });
    const a = await checkUrl(`http://127.0.0.1:${ok}/`);
    expect(a.ok).toBe(true);
    expect(a.ms).toBeGreaterThanOrEqual(0);
    expect((await checkUrl(`http://127.0.0.1:${bad}/`)).ok).toBe(false);
  });

  it('zählt eine Anmeldeseite als funktionierend, eine fehlende Seite nicht', async () => {
    const status = (code: number) =>
      serve((_q, r) => {
        r.statusCode = code;
        if (code === 302) r.setHeader('location', '/login');
        r.end();
      });
    for (const code of [200, 204, 302, 401, 403]) {
      const r = await checkUrl(`http://127.0.0.1:${await status(code)}/`);
      expect(r, String(code)).toMatchObject({ ok: true, reason: null });
    }
    for (const code of [404, 500, 502]) {
      const r = await checkUrl(`http://127.0.0.1:${await status(code)}/`);
      expect(r, String(code)).toEqual({ ok: false, ms: null, reason: `Antwortet mit Fehler ${code}` });
    }
  });

  it('sagt, warum etwas nicht erreichbar ist', async () => {
    const closed = await serve(() => {});
    servers.pop()!.close();
    await new Promise((r) => setTimeout(r, 50));
    expect((await checkUrl(`http://127.0.0.1:${closed}/`)).reason).toBe('Verbindung abgelehnt');
    expect((await checkUrl(`tcp://127.0.0.1:${closed}`, 500)).reason).toBe('Verbindung abgelehnt');
    expect((await checkUrl('file:///etc/passwd')).reason).toBe('Nicht erreichbar');
    expect((await checkUrl('http://gibt-es-nicht.invalid/', 2000)).reason).toBe('Nicht erreichbar');
  });

  // Router, NAS und Co. nutzen oft ein selbst ausgestelltes Zertifikat. Für die Erreichbarkeit zählt das nicht.
  const hasOpenssl = (() => {
    try {
      execFileSync('openssl', ['version'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();
  it.skipIf(!hasOpenssl)('meldet eine https-Seite mit selbst ausgestelltem Zertifikat als erreichbar', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mf-cert-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
    const s = https.createServer({ key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) }, (_q, r) => r.end('ok'));
    servers.push(s as unknown as http.Server);
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
    const port = (s.address() as AddressInfo).port;
    expect((await checkUrl(`https://127.0.0.1:${port}/`)).ok).toBe(true);
  });

  it('wertet einen Dienst, der nicht antwortet, nach der Zeitgrenze als nicht erreichbar', async () => {
    const hang = await serve(() => {});
    const t = Date.now();
    expect(await checkUrl(`http://127.0.0.1:${hang}/`, 200)).toEqual({ ok: false, ms: null, reason: 'Zeitüberschreitung' });
    expect(Date.now() - t).toBeLessThan(2000);
  });

  it('prüft tcp://host:port und lehnt andere Schemata ab', async () => {
    const port = await serve((_q, r) => r.end());
    expect((await checkUrl(`tcp://127.0.0.1:${port}`)).ok).toBe(true);
    const closed = await serve(() => {});
    servers.pop()!.close();
    await new Promise((r) => setTimeout(r, 50));
    expect((await checkUrl(`tcp://127.0.0.1:${closed}`, 500)).ok).toBe(false);
    expect((await checkUrl('file:///etc/passwd')).ok).toBe(false);
  });
});

describe('createChecker', () => {
  it('speichert Ergebnisse und schreibt nur bei einem Wechsel ins Protokoll', async () => {
    const store = createServiceStore(openDb(':memory:'));
    const events = createEventLog();
    let up = false;
    let t = 1000;
    const targets: Target[] = [{ id: 'link:r', name: 'Router', url: 'http://router', kind: 'link' }];
    const checker = createChecker({ store, events, targets: async () => targets, check: async () => ({ ok: up, ms: up ? 5 : null, reason: up ? null : 'Zeitüberschreitung' }), now: () => t });
    await checker.runOnce();
    t = 2000;
    await checker.runOnce();
    up = true;
    t = 3000;
    await checker.runOnce();
    expect(store.summary('link:r', 0)).toEqual({ total: 3, ok: 1 });
    expect(events.list().map((e) => `${e.level} ${e.text}`)).toEqual(['info Wieder erreichbar: Router', 'warn Nicht erreichbar: Router']);
  });

  it('prüft einen gestörten Container nicht per Netz und merkt sich den Grund', async () => {
    const store = createServiceStore(openDb(':memory:'));
    const events = createEventLog();
    let calls = 0;
    const checker = createChecker({
      store,
      events,
      targets: async () => [{ id: 'app:x', name: 'X', url: 'http://x', kind: 'app', blocked: 'Container meldet „ungesund“' }],
      check: async () => {
        calls++;
        return { ok: true, ms: 1, reason: null };
      },
    });
    await checker.runOnce();
    expect(calls).toBe(0);
    expect(store.last('app:x')).toMatchObject({ ok: false });
    expect(checker.reason('app:x')).toBe('Container meldet „ungesund“');
    expect(events.list().map((e) => e.text)).toEqual(['Nicht erreichbar: X']);
  });

  it('startet keine zweite Prüfung, solange die erste noch läuft', async () => {
    const store = createServiceStore(openDb(':memory:'));
    let calls = 0;
    let finish: () => void = () => {};
    const checker = createChecker({
      store,
      targets: async () => [{ id: 'link:x', name: 'X', url: 'http://x', kind: 'link' }],
      check: () => {
        calls++;
        return new Promise((r) => (finish = () => r({ ok: true, ms: 1, reason: null })));
      },
    });
    const a = checker.runOnce();
    const b = checker.runOnce();
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toBe(1);
    finish();
    await Promise.all([a, b]);
  });
});

function engineWith(apps: InstalledApp[]): AppEngine {
  return {
    hooks: new Map(),
    catalog: () => [],
    list: async () => apps,
    install: async () => apps[0]!,
    start: async () => {},
    stop: async () => {},
    restart: async () => {},
    remove: async () => {},
    followLogs: async () => () => {},
    values: async () => ({}),
    dockerStatus: async () => ({ ok: true, message: null }),
    usage: async () => [],
    inspect: async () => ({ containers: [], logs: [] }),
    reconfigure: async () => { throw new Error('nicht im Test'); },
    exec: async () => '',
    appDataDir: (id: string) => id,
    withStopped: async <T>(_id: string, fn: () => Promise<T>) => ({ result: await fn(), wasRunning: false }),
  };
}

describe('/api/services', () => {
  it('prüft Links auf erlaubte Adressen und verwaltet sie', async () => {
    const app = await buildApp(testDeps({ checkIntervalMs: 0 }));
    const cookie = await setupAndLogin(app);
    for (const url of ['javascript:alert(1)', 'file:///c:/', 'ftp://x', 'tcp://ohne-port', 'kein link']) {
      const r = await app.inject({ method: 'POST', url: '/api/services/links', headers: { cookie }, payload: { name: 'X', url } });
      expect(r.statusCode, url).toBe(400);
    }
    expect((await app.inject({ method: 'POST', url: '/api/services/links', headers: { cookie }, payload: { name: '', url: 'http://a' } })).statusCode).toBe(400);
    const created = await app.inject({ method: 'POST', url: '/api/services/links', headers: { cookie }, payload: { name: ' Router ', url: 'http://192.168.1.1' } });
    expect(created.statusCode).toBe(201);
    const link = created.json();
    expect(link).toMatchObject({ name: 'Router', url: 'http://192.168.1.1' });
    expect((await app.inject({ method: 'PATCH', url: `/api/services/links/${link.id}`, headers: { cookie }, payload: { name: 'Fritzbox' } })).statusCode).toBe(204);
    const list = (await app.inject({ method: 'GET', url: '/api/services', headers: { cookie } })).json() as ServiceStatus[];
    expect(list).toEqual([{ id: `link:${link.id}`, name: 'Fritzbox', url: 'http://192.168.1.1', kind: 'link', up: null, ms: null, reason: null, stopped: false, uptime24h: null, uptime7d: null, bars: Array(48).fill(null) }]);
    expect((await app.inject({ method: 'DELETE', url: `/api/services/links/${link.id}`, headers: { cookie } })).statusCode).toBe(204);
    expect((await app.inject({ method: 'DELETE', url: `/api/services/links/${link.id}`, headers: { cookie } })).statusCode).toBe(404);
    await app.close();
  });

  it('prüft nach einer neuen Adresse sofort und vergisst den Verlauf der alten', async () => {
    const dead = await serve(() => {});
    servers.pop()!.close();
    const live = await serve((_req, res) => res.end('ok'));
    const app = await buildApp(testDeps({ checkIntervalMs: 0 }));
    const cookie = await setupAndLogin(app);
    const get = async () => ((await app.inject({ method: 'GET', url: '/api/services', headers: { cookie } })).json() as ServiceStatus[])[0]!;
    const link = (await app.inject({ method: 'POST', url: '/api/services/links', headers: { cookie }, payload: { name: 'NAS', url: `http://127.0.0.1:${dead}` } })).json();
    await expect.poll(async () => (await get()).up).toBe(false);
    await app.inject({ method: 'PATCH', url: `/api/services/links/${link.id}`, headers: { cookie }, payload: { url: `http://127.0.0.1:${live}` } });
    await expect.poll(async () => (await get()).up).toBe(true);
    expect((await get()).uptime24h).toBe(100);
    await app.close();
  });

  it('listet installierte Apps mit Verfügbarkeit, gestoppte ohne Prüfung', async () => {
    const apps: InstalledApp[] = [
      { id: 'adguard', name: 'AdGuard Home', state: 'running', error: null, webUiUrl: ':3000/', installedAt: '' },
      { id: 'ntfy', name: 'ntfy', state: 'stopped', error: null, webUiUrl: ':8082/', installedAt: '' },
    ];
    const deps = testDeps({ checkIntervalMs: 0, engine: engineWith(apps) });
    const store = createServiceStore(deps.db);
    const now = Date.now();
    store.addCheck('app:adguard', now - 60_000, true, 10);
    store.addCheck('app:adguard', now - 30_000, false, null);
    const app = await buildApp(deps);
    const cookie = await setupAndLogin(app);
    const list = (await app.inject({ method: 'GET', url: '/api/services', headers: { cookie } })).json() as ServiceStatus[];
    expect(list.map((s) => [s.id, s.url, s.up, s.stopped, s.uptime24h])).toEqual([
      ['app:adguard', 'http://127.0.0.1:3000/', false, false, 50],
      ['app:ntfy', 'http://127.0.0.1:8082/', null, true, null],
    ]);
    apps.splice(0, 1);
    const after = (await app.inject({ method: 'GET', url: '/api/services', headers: { cookie } })).json() as ServiceStatus[];
    expect(after.map((s) => s.id)).toEqual(['app:ntfy']);
    await app.close();
  });

  it('zeigt bei einer gestörten App sofort den Grund', async () => {
    const apps: InstalledApp[] = [
      { id: 'adguard', name: 'AdGuard Home', state: 'running', health: 'unhealthy', error: null, webUiUrl: ':3000/', installedAt: '' },
      { id: 'ntfy', name: 'ntfy', state: 'restarting', error: null, webUiUrl: ':8082/', installedAt: '' },
      { id: 'jelly', name: 'Jellyfin', state: 'error', error: 'kaputt', webUiUrl: ':8096/', installedAt: '' },
    ];
    const app = await buildApp(testDeps({ checkIntervalMs: 0, engine: engineWith(apps) }));
    const cookie = await setupAndLogin(app);
    const list = (await app.inject({ method: 'GET', url: '/api/services', headers: { cookie } })).json() as ServiceStatus[];
    expect(list.map((s) => [s.id, s.up, s.reason])).toEqual([
      ['app:adguard', false, 'Container meldet „ungesund“'],
      ['app:ntfy', false, 'Container startet ständig neu'],
      ['app:jelly', false, 'Container gestoppt'],
    ]);
    await app.close();
  });

  it('zählt eine App, deren Gesundheits-Check noch startet, nicht als funktionierend (Final-Review)', async () => {
    const apps: InstalledApp[] = [{ id: 'adguard', name: 'AdGuard Home', state: 'running', health: 'starting', error: null, webUiUrl: ':3000/', installedAt: '' }];
    const deps = testDeps({ checkIntervalMs: 0, engine: engineWith(apps) });
    createServiceStore(deps.db).addCheck('app:adguard', Date.now() - 10_000, true, 10);
    const app = await buildApp(deps);
    const cookie = await setupAndLogin(app);
    const [s] = (await app.inject({ method: 'GET', url: '/api/services', headers: { cookie } })).json() as ServiceStatus[];
    expect([s!.up, s!.reason]).toEqual([null, null]);
    await app.close();
  });

  it('braucht eine Anmeldung', async () => {
    const app = await buildApp(testDeps({ checkIntervalMs: 0 }));
    expect((await app.inject({ method: 'GET', url: '/api/services' })).statusCode).toBe(401);
    await app.close();
  });
});
