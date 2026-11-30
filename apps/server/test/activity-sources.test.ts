import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db.ts';
import { createInsightsStore } from '../src/insights/store.ts';
import { createServiceStore } from '../src/services/store.ts';
import { createNetStore } from '../src/internet/store.ts';
import { createDeviceStore } from '../src/network/store.ts';
import { appSource, cachedNames, deviceSource, internetSource, loginSource, serviceSource } from '../src/activity/sources.ts';

const ALL = Number.MAX_SAFE_INTEGER;
const MIN = 60_000;

describe('Aktivität: Quellen', () => {
  it('beschreibt App-Ereignisse mit dem Namen der App', async () => {
    const db = openDb(':memory:');
    const store = createInsightsStore(db);
    store.addEvent({ at: 1000, appId: 'nginx', kind: 'crash', detail: '1' });
    store.addEvent({ at: 2000, appId: 'nginx', kind: 'started', detail: null });
    store.addEvent({ at: 3000, appId: 'weg', kind: 'restart', detail: null });
    store.addEvent({ at: 4000, appId: 'nginx', kind: 'stopped', detail: null });
    const src = appSource(db, async () => new Map([['nginx', 'Nginx']]));
    const list = await src.list(ALL, 50);
    expect(list.map((e) => [e.kind, e.text, e.link])).toEqual([
      ['app-stopped', 'Nginx gestoppt', '/apps'],
      ['app-restarted', 'weg hat sich von selbst neu gestartet', '/apps'],
      ['app-started', 'Nginx gestartet', '/apps'],
      ['app-crashed', 'Nginx ist abgestürzt (Code 1)', '/apps'],
    ]);
    expect(new Set(list.map((e) => e.id)).size).toBe(4);
    expect(list.every((e) => e.category === 'apps')).toBe(true);
  });

  it('hält sich an untilAt und limit', async () => {
    const db = openDb(':memory:');
    const store = createInsightsStore(db);
    for (const at of [10, 20, 20, 30, 40]) store.addEvent({ at, appId: 'a', kind: 'started', detail: null });
    const src = appSource(db, async () => new Map());
    // alle bei 20 und höchstens einer davor
    expect((await src.list(20, 1)).map((e) => e.at)).toEqual([20, 20, 10]);
  });

  it('zeigt bei Diensten nur Wechsel, und nur für Ziele, die es noch gibt', async () => {
    const db = openDb(':memory:');
    const store = createServiceStore(db);
    for (const [at, ok] of [[1, true], [2, false], [3, false], [4, true]] as const) store.addCheck('link:a', at * MIN, ok, null);
    store.addCheck('link:weg', 5 * MIN, false, null);
    // Erste Prüfung schlägt fehl: zählt als „nicht erreichbar“ (wie beim Prüfer).
    store.addCheck('app:b', 6 * MIN, false, null);
    const src = serviceSource(db, async () => new Map([['link:a', 'NAS'], ['app:b', 'Jellyfin']]));
    const list = await src.list(ALL, 50);
    expect(list.map((e) => [e.kind, e.text, e.at])).toEqual([
      ['svc-down', 'Jellyfin nicht erreichbar', 6 * MIN],
      ['svc-up', 'NAS wieder erreichbar', 4 * MIN],
      ['svc-down', 'NAS nicht erreichbar', 2 * MIN],
    ]);
    expect(list[0]!.link).toBe('/dienste');
  });

  it('macht aus einem Internet-Ausfall zwei Einträge, aus einem offenen nur einen', async () => {
    const db = openDb(':memory:');
    const store = createNetStore(db);
    const t0 = 1_000 * MIN;
    for (const [i, ok] of [[0, true], [1, false], [2, false], [3, false], [4, true], [5, false], [6, false]] as const) store.addProbe(t0 + i * MIN, ok, null);
    const src = internetSource(store, () => t0 + 6 * MIN);
    const list = await src.list(ALL, 50);
    expect(list.map((e) => [e.kind, e.text, e.at])).toEqual([
      ['net-down', 'Internet weg', t0 + 5 * MIN],
      ['net-up', 'Internet wieder da (nach 3 Min.)', t0 + 4 * MIN],
      ['net-down', 'Internet weg', t0 + 1 * MIN],
    ]);
    expect(list.every((e) => e.link === '/dienste/internet')).toBe(true);
  });

  it('zählt Geräte vom ersten Scan nicht als neu', async () => {
    const db = openDb(':memory:');
    const store = createDeviceStore(db);
    store.upsert({ mac: 'aa:bb:cc:00:00:01', ip: '192.0.2.10', hostname: 'router', vendor: null, seenAt: 100 });
    store.upsert({ mac: 'aa:bb:cc:00:00:02', ip: '192.0.2.11', hostname: null, vendor: 'Acme', seenAt: 100 });
    store.upsert({ mac: 'aa:bb:cc:00:00:03', ip: '192.0.2.12', hostname: null, vendor: null, seenAt: 500 });
    store.upsert({ mac: 'aa:bb:cc:00:00:04', ip: '192.0.2.13', hostname: 'handy', vendor: null, seenAt: 900 });
    store.update('aa:bb:cc:00:00:04', { name: 'Mein Handy' });
    const list = await deviceSource(db).list(ALL, 50);
    expect(list.map((e) => [e.kind, e.text, e.at])).toEqual([
      ['device-new', 'Neues Gerät im Netzwerk: Mein Handy', 900],
      ['device-new', 'Neues Gerät im Netzwerk: 192.0.2.12', 500],
    ]);
    expect(list[0]!.link).toBe('/dienste/geraete');
  });

  it('zeigt Anmeldungen und Fehlversuche', async () => {
    const db = openDb(':memory:');
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Firefox/120.0';
    db.addLoginLog({ at: 100, ok: true, username: 'jonas', ip: '192.0.2.5', userAgent: ua });
    db.addLoginLog({ at: 200, ok: false, username: 'admin', ip: '192.0.2.6', userAgent: ua });
    db.addLoginLog({ at: 300, ok: false, username: '', ip: '192.0.2.6', userAgent: '' });
    const list = await loginSource(db).list(ALL, 50);
    expect(list.map((e) => e.kind)).toEqual(['login-failed', 'login-failed', 'login-ok']);
    expect(list[0]!.text).toBe('Anmeldung fehlgeschlagen');
    expect(list[1]!.text).toBe('Anmeldung fehlgeschlagen: admin');
    expect(list[2]!.text).toMatch(/^Angemeldet: jonas \(.+\)$/);
    expect(list[2]!.link).toBe('/settings/account');
  });

  it('wartet bei langsamen Namen nicht und nimmt den letzten Stand', async () => {
    let calls = 0;
    let slow = false;
    const names = cachedNames(async () => {
      calls++;
      if (slow) await new Promise((r) => setTimeout(r, 200));
      return new Map([['a', `Name ${calls}`]]);
    }, 20);
    expect((await names()).get('a')).toBe('Name 1');
    slow = true;
    const t = Date.now();
    expect((await names()).get('a')).toBe('Name 1');
    expect(Date.now() - t).toBeLessThan(150);
    await new Promise((r) => setTimeout(r, 250));
    expect((await names()).get('a')).toBe('Name 2');
  });
});
