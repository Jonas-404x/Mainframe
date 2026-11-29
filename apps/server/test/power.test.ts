import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { broadcastOf, defaultRouteIface, parseEthtoolWol, type PowerSystem } from '../src/power/wol.ts';
import { setupAndLogin, testDeps } from './helpers.ts';

describe('parseEthtoolWol', () => {
  it('liest Unterstützung und Zustand', () => {
    expect(parseEthtoolWol('\tSupports Wake-on: pumbg\n\tWake-on: d\n')).toEqual({ supported: true, enabled: false });
    expect(parseEthtoolWol('\tSupports Wake-on: pumbg\n\tWake-on: g\n')).toEqual({ supported: true, enabled: true });
    expect(parseEthtoolWol('')).toEqual({ supported: false, enabled: false });
  });
});

describe('defaultRouteIface', () => {
  it('nimmt die Karte der Standard-Route aus /proc/net/route', () => {
    const table = [
      'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask',
      'wlan0\t0001A8C0\t00000000\t0001\t0\t0\t600\t00FFFFFF',
      'eth0\t00000000\t0101A8C0\t0003\t0\t0\t100\t00000000',
      'eth0\t0001A8C0\t00000000\t0001\t0\t0\t100\t00FFFFFF',
    ].join('\n');
    expect(defaultRouteIface(table)).toBe('eth0');
    expect(defaultRouteIface('Iface\tDestination\n')).toBeNull();
  });
});

describe('broadcastOf', () => {
  it('rechnet die Broadcast-Adresse', () => {
    expect(broadcastOf('192.168.1.23', '255.255.255.0')).toBe('192.168.1.255');
    expect(broadcastOf('10.1.2.3', '255.255.0.0')).toBe('10.1.255.255');
  });
});

function fakePower(o: { server?: boolean; ethtool?: string | null } = {}) {
  const runs: string[] = [];
  const power: PowerSystem = {
    isServer: () => o.server ?? true,
    lan: () => ({ iface: 'eth0', ip: '192.168.1.23', netmask: '255.255.255.0', mac: 'aa:bb:cc:dd:ee:ff' }),
    ethtool: async () => (o.ethtool === undefined ? 'Supports Wake-on: pumbg\nWake-on: g\n' : o.ethtool),
    run: async (cmd, args) => {
      runs.push([cmd, ...args].join(' '));
    },
  };
  return { power, runs };
}

async function setup(o: { server?: boolean; ethtool?: string | null } = {}) {
  const f = fakePower(o);
  const app = await buildApp(testDeps({ power: f.power, powerDelayMs: 0 }));
  const cookie = await setupAndLogin(app);
  return { app, cookie, ...f };
}

const tick = () => new Promise((r) => setTimeout(r, 20));

describe('Strom-Routen', () => {
  it('verlangt eine Anmeldung', async () => {
    const { app } = await setup();
    expect((await app.inject({ method: 'GET', url: '/api/system/power' })).statusCode).toBe(401);
  });

  it('zeigt Wake-on-LAN mit MAC und Broadcast', async () => {
    const { app, cookie } = await setup();
    const res = await app.inject({ method: 'GET', url: '/api/system/power', headers: { cookie } });
    expect(res.json()).toEqual({
      available: true,
      wol: { iface: 'eth0', mac: 'aa:bb:cc:dd:ee:ff', broadcast: '192.168.1.255', supported: true, enabled: true },
    });
  });

  it('meldet ohne ethtool keine Unterstützung statt eines Fehlers', async () => {
    const { app, cookie } = await setup({ ethtool: null });
    const res = await app.inject({ method: 'GET', url: '/api/system/power', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json().wol).toMatchObject({ supported: false, enabled: false });
  });

  it('startet mit Passwort neu, erst nach der Antwort', async () => {
    const { app, cookie, runs } = await setup();
    const res = await app.inject({ method: 'POST', url: '/api/system/power', headers: { cookie }, payload: { action: 'reboot', password: 'geheim123' } });
    expect(res.statusCode).toBe(202);
    await tick();
    expect(runs).toEqual(['systemctl reboot']);
    const events = (await app.inject({ method: 'GET', url: '/api/system/events', headers: { cookie } })).body;
    expect(events).toContain('Server wird neu gestartet');
  });

  it('fährt mit Passwort herunter', async () => {
    const { app, cookie, runs } = await setup();
    await app.inject({ method: 'POST', url: '/api/system/power', headers: { cookie }, payload: { action: 'poweroff', password: 'geheim123' } });
    await tick();
    expect(runs).toEqual(['systemctl poweroff']);
  });

  it('tut ohne richtiges Passwort nichts', async () => {
    const { app, cookie, runs } = await setup();
    const res = await app.inject({ method: 'POST', url: '/api/system/power', headers: { cookie }, payload: { action: 'reboot', password: 'falsch' } });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    await tick();
    expect(runs).toEqual([]);
  });

  it('lehnt unbekannte Aktionen ab', async () => {
    const { app, cookie, runs } = await setup();
    const res = await app.inject({ method: 'POST', url: '/api/system/power', headers: { cookie }, payload: { action: 'halt; rm', password: 'geheim123' } });
    expect(res.statusCode).toBe(400);
    await tick();
    expect(runs).toEqual([]);
  });

  it('tut am Windows-PC nichts', async () => {
    const { app, cookie, runs } = await setup({ server: false });
    const info = await app.inject({ method: 'GET', url: '/api/system/power', headers: { cookie } });
    expect(info.json()).toEqual({ available: false, wol: null });
    const res = await app.inject({ method: 'POST', url: '/api/system/power', headers: { cookie }, payload: { action: 'poweroff', password: 'geheim123' } });
    expect(res.statusCode).toBe(409);
    await tick();
    expect(runs).toEqual([]);
  });

  it('bremst nach 5 Versuchen pro Minute', async () => {
    const { app, cookie } = await setup();
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) {
      codes.push((await app.inject({ method: 'POST', url: '/api/system/power', headers: { cookie }, payload: { action: 'reboot', password: 'falsch' } })).statusCode);
    }
    expect(codes[5]).toBe(429);
  });
});
