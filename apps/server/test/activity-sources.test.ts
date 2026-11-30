import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db.ts';
import { createInsightsStore } from '../src/insights/store.ts';
import { createServiceStore } from '../src/services/store.ts';
import { createNetStore } from '../src/internet/store.ts';
import { createDeviceStore } from '../src/network/store.ts';
import { createActivityFeed } from '../src/activity/feed.ts';
import { createJoinStore, joinSource } from '../src/minecraft/joins.ts';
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
    }, 20, 0);
    expect((await names()).get('a')).toBe('Name 1');
    slow = true;
    const t = Date.now();
    expect((await names()).get('a')).toBe('Name 1');
    expect(Date.now() - t).toBeLessThan(150);
    await new Promise((r) => setTimeout(r, 250));
    expect((await names()).get('a')).toBe('Name 2');
  });

  it('fragt die Namen höchstens alle ttlMs neu ab', async () => {
    let calls = 0;
    const names = cachedNames(async () => new Map([['a', String(++calls)]]), 20, 60_000);
    await names();
    await names();
    await names();
    expect(calls).toBe(1);
  });

  it('verliert beim Blättern keine Einträge mit gleicher Zeit', async () => {
    const db = openDb(':memory:');
    const store = createInsightsStore(db);
    // Ein Docker-Neustart: viele Apps im selben Durchgang, also gleiche Zeit.
    for (let i = 0; i < 12; i++) store.addEvent({ at: 500, appId: `a${i}`, kind: 'restart', detail: null });
    store.addEvent({ at: 100, appId: 'alt', kind: 'started', detail: null });
    const joins = createJoinStore(db);
    for (let i = 0; i < 12; i++) joins.add(500, `Steve${i}`, 'join');
    const svc = createServiceStore(db);
    for (let i = 0; i < 12; i++) svc.addCheck(`link:${i}`, 500, false, null);
    const names = new Map(Array.from({ length: 12 }, (_, i) => [`link:${i}`, `Dienst ${i}`] as const));
    const sources = [appSource(db, async () => new Map()), joinSource(joins), serviceSource(db, async () => names)];
    for (const src of sources) {
      const feed = createActivityFeed();
      feed.register(src);
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 20; i++) {
        const page = await feed.page({ cursor, limit: 5, cats: null });
        seen.push(...page.entries.map((e) => e.id));
        cursor = page.next;
        if (!cursor) break;
      }
      const all = (await src.list(Number.MAX_SAFE_INTEGER, 100)).map((e) => e.id);
      expect(new Set(seen).size).toBe(seen.length);
      expect([...seen].sort()).toEqual([...all].sort());
    }
  });
});
