import { describe, expect, it } from 'vitest';
import type { ActivityPage, WsMessage } from '@mainframe/shared';
import { buildApp } from '../src/app.ts';
import { createWsHub } from '../src/ws/hub.ts';
import { setupAndLogin, testDeps } from './helpers.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function setup() {
  const hub = createWsHub();
  const sent: WsMessage[] = [];
  const broadcast = hub.broadcast.bind(hub);
  hub.broadcast = (msg) => {
    sent.push(msg);
    broadcast(msg);
  };
  const deps = testDeps({ hub, activityDebounceMs: 0 });
  const app = await buildApp(deps);
  await app.ready();
  const cookie = await setupAndLogin(app);
  return { app, db: deps.db, cookie, sent };
}

describe('GET /api/activity', () => {
  it('braucht eine Anmeldung', async () => {
    const app = await buildApp(testDeps());
    const res = await app.inject({ method: 'GET', url: '/api/activity' });
    expect(res.statusCode).toBe(401);
    await app.close();
  });

  it('liefert Einträge, filtert nach Bereich und blättert', async () => {
    const { app, db, cookie } = await setup();
    db.addLoginLog({ at: 5_000, ok: false, username: 'x', ip: '192.0.2.1', userAgent: '' });
    db.sql.prepare('INSERT INTO app_events (at, app_id, kind, detail) VALUES (?, ?, ?, ?)').run(4_000, 'nginx', 'started', null);
    const all = (await app.inject({ method: 'GET', url: '/api/activity', headers: { cookie } })).json<ActivityPage>();
    // Die Anmeldung beim Einrichten zählt mit.
    expect(all.entries.map((e) => e.category)).toEqual(['logins', 'logins', 'apps']);
    const logins = (await app.inject({ method: 'GET', url: '/api/activity?cats=logins,quatsch', headers: { cookie } })).json<ActivityPage>();
    expect(logins.entries.every((e) => e.category === 'logins')).toBe(true);
    expect(logins.entries).toHaveLength(2);
    const first = (await app.inject({ method: 'GET', url: '/api/activity?limit=1', headers: { cookie } })).json<ActivityPage>();
    expect(first.entries).toHaveLength(1);
    const rest = (await app.inject({ method: 'GET', url: `/api/activity?limit=100&cursor=${encodeURIComponent(first.next!)}`, headers: { cookie } })).json<ActivityPage>();
    expect([...first.entries, ...rest.entries].map((e) => e.id)).toEqual(all.entries.map((e) => e.id));
    await app.close();
  });

  it('ignoriert einen kaputten Cursor und ein unsinniges Limit', async () => {
    const { app, cookie } = await setup();
    const res = await app.inject({ method: 'GET', url: '/api/activity?cursor=abc&limit=9999', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json<ActivityPage>().entries.length).toBeGreaterThan(0);
    await app.close();
  });

  it('meldet Neues über den WebSocket', async () => {
    const { app, sent } = await setup();
    sent.length = 0;
    app.events.add('warn', 'Internet weg');
    await sleep(20);
    expect(sent.some((m) => m.type === 'activity')).toBe(true);
    await app.close();
  });

  it('meldet App-Ereignisse aus dem Verlauf, auch ohne Eintrag im Protokoll', async () => {
    const { app, sent } = await setup();
    sent.length = 0;
    app.insights.userAction('nginx', 'start');
    await sleep(20);
    expect(sent.filter((m) => m.type === 'activity')).toHaveLength(1);
    await app.close();
  });

  it('schickt die Meldung nie an den Server-Monitor', () => {
    const hub = createWsHub();
    const got: string[] = [];
    const socket = { readyState: 1, OPEN: 1, on: () => {}, send: (d: string) => got.push(d), close: () => {} };
    hub.add(socket as never, undefined, { kiosk: true });
    hub.broadcast({ type: 'activity' });
    expect(got).toEqual([]);
  });
});
