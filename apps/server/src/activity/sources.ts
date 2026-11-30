import type { ActivityEntry, ActivityKind } from '@mainframe/shared';
import { describeDevice } from '../auth/device.ts';
import type { Db } from '../db.ts';
import type { AppEventKind } from '../insights/store.ts';
import type { NetStore } from '../internet/store.ts';
import { outages } from '../internet/watcher.ts';
import { windowOf, withTies, type ActivitySource } from './feed.ts';

/**
 * Quellen der Aktivität. Sie lesen nur aus den Tabellen, die es ohnehin gibt; nichts wird doppelt gespeichert.
 * Jede SQL-Quelle fragt zweimal: alle Einträge genau bei untilAt und höchstens limit davor (siehe ActivitySource).
 */
function sqlWindow<R extends { at: number }>(db: Db, from: string, cols: string, extraWhere = '') {
  const where = extraWhere ? ` AND ${extraWhere}` : '';
  const at = db.sql.prepare(`SELECT ${cols} FROM ${from} WHERE at = ?${where}`);
  const older = db.sql.prepare(`SELECT ${cols} FROM ${from} WHERE at < ?${where} ORDER BY at DESC LIMIT ?`);
  const atRows = (t: number, params: (string | number)[]) => at.all(t, ...params) as R[];
  return (untilAt: number, limit: number, ...params: (string | number)[]): R[] => [
    ...atRows(untilAt, params),
    ...withTies(older.all(untilAt, ...params, limit) as R[], limit, (t) => atRows(t, params)),
  ];
}

/**
 * Namen (Apps, Dienste) für die Sätze. Docker antwortet manchmal langsam: dann nicht warten, sondern den
 * letzten Stand nehmen und im Hintergrund auffrischen. Nur beim allerersten Mal wird gewartet.
 */
export function cachedNames(load: () => Promise<Map<string, string>>, waitMs = 1500, ttlMs = 30_000): () => Promise<Map<string, string>> {
  let last: Map<string, string> | null = null;
  let loadedAt = 0;
  let running: Promise<Map<string, string>> | null = null;
  const refresh = () =>
    (running ??= load()
      .then((m) => {
        loadedAt = Date.now();
        return (last = m);
      })
      .catch(() => last ?? new Map<string, string>())
      .finally(() => {
        running = null;
      }));
  return async () => {
    if (last && Date.now() - loadedAt < ttlMs) return last;
    const fresh = refresh();
    if (!last) return fresh;
    const stale = last;
    return Promise.race([fresh, new Promise<Map<string, string>>((r) => setTimeout(() => r(stale), waitMs).unref?.())]);
  };
}

const APP_TEXT: Record<AppEventKind, [ActivityKind, (name: string, detail: string | null) => string]> = {
  started: ['app-started', (n) => `${n} gestartet`],
  stopped: ['app-stopped', (n) => `${n} gestoppt`],
  crash: ['app-crashed', (n, d) => `${n} ist abgestürzt${d ? ` (Code ${d})` : ''}`],
  restart: ['app-restarted', (n) => `${n} hat sich von selbst neu gestartet`],
};

/** Starts, Stopps, Abstürze und Neustarts aus dem App-Verlauf (14 Tage). */
export function appSource(db: Db, names: () => Promise<Map<string, string>>): ActivitySource {
  type Row = { id: number; at: number; app_id: string; kind: AppEventKind; detail: string | null };
  const rows = sqlWindow<Row>(db, 'app_events', 'rowid AS id, at, app_id, kind, detail');
  return {
    category: 'apps',
    async list(untilAt, limit) {
      const found = rows(untilAt, limit);
      const map = found.length ? await names().catch(() => new Map<string, string>()) : new Map<string, string>();
      return found.flatMap((r) => {
        const t = APP_TEXT[r.kind];
        if (!t) return [];
        const name = map.get(r.app_id) ?? r.app_id;
        return [{ id: `app:${r.id}`, at: Number(r.at), category: 'apps', kind: t[0], text: t[1](name, r.detail), link: '/apps' } satisfies ActivityEntry];
      });
    },
  };
}

/**
 * Wechsel zwischen erreichbar und nicht erreichbar aus den Dienste-Prüfungen (7 Tage). Gleiche Regel wie
 * der Prüfer: eine erste fehlgeschlagene Prüfung zählt, eine erste erfolgreiche nicht. Ziele, die es
 * nicht mehr gibt, fallen schon in der Abfrage weg, damit eine Seite nie zu kurz wird.
 */
export function serviceSource(db: Db, names: () => Promise<Map<string, string>>): ActivitySource {
  type Row = { target: string; at: number; ok: number };
  const from = `(SELECT target, at, ok, LAG(ok) OVER (PARTITION BY target ORDER BY at) AS prev FROM service_checks)
    WHERE ((prev IS NULL AND ok = 0) OR prev <> ok) AND target IN (SELECT value FROM json_each(?))`;
  const at = db.sql.prepare(`SELECT target, at, ok FROM ${from} AND at = ?`);
  const older = db.sql.prepare(`SELECT target, at, ok FROM ${from} AND at < ? ORDER BY at DESC LIMIT ?`);
  return {
    category: 'services',
    async list(untilAt, limit) {
      const map = await names().catch(() => new Map<string, string>());
      const ids = JSON.stringify([...map.keys()]);
      const atRows = (t: number) => at.all(ids, t) as Row[];
      const found = [...atRows(untilAt), ...withTies(older.all(ids, untilAt, limit) as Row[], limit, atRows)];
      return found.map((r) => {
        const up = r.ok === 1;
        return {
          id: `svc:${r.target}:${r.at}`,
          at: Number(r.at),
          category: 'services',
          kind: up ? 'svc-up' : 'svc-down',
          text: `${map.get(r.target) ?? r.target} ${up ? 'wieder erreichbar' : 'nicht erreichbar'}`,
          link: '/dienste',
        } satisfies ActivityEntry;
      });
    },
  };
}

/** Ausfälle des Internets (gleiche Regel wie die Internet-Seite): „weg“ und, wenn vorbei, „wieder da“. */
export function internetSource(store: NetStore, now: () => number = Date.now): ActivitySource {
  return {
    category: 'internet',
    list(untilAt, limit) {
      const items: ActivityEntry[] = [];
      for (const o of outages(store.probes(0), now())) {
        items.push({ id: `net:down:${o.from}`, at: o.from, category: 'internet', kind: 'net-down', text: 'Internet weg', link: '/dienste/internet' });
        if (o.to !== null) {
          items.push({ id: `net:up:${o.to}`, at: o.to, category: 'internet', kind: 'net-up', text: `Internet wieder da (nach ${o.minutes} Min.)`, link: '/dienste/internet' });
        }
      }
      return windowOf(items, untilAt, limit);
    },
  };
}

/** Neue Geräte im Heimnetz. Was der allererste Scan gefunden hat, ist nicht „neu“ (wie beim Scanner). */
export function deviceSource(db: Db): ActivitySource {
  type Row = { mac: string; at: number; ip: string; hostname: string | null; vendor: string | null; name: string };
  const rows = sqlWindow<Row>(
    db,
    '(SELECT mac, first_seen AS at, ip, hostname, vendor, name FROM devices WHERE first_seen > (SELECT MIN(first_seen) FROM devices))',
    'mac, at, ip, hostname, vendor, name',
  );
  return {
    category: 'devices',
    list: (untilAt, limit) =>
      rows(untilAt, limit).map((r) => ({
        id: `dev:${r.mac}`,
        at: Number(r.at),
        category: 'devices',
        kind: 'device-new',
        text: `Neues Gerät im Netzwerk: ${r.name || r.hostname || r.vendor || r.ip}`,
        link: '/dienste/geraete',
      })),
  };
}

/** Anmeldungen und Fehlversuche aus dem Anmelde-Protokoll (die letzten 50). */
export function loginSource(db: Db): ActivitySource {
  type Row = { id: number; at: number; ok: number; username: string; user_agent: string };
  const rows = sqlWindow<Row>(db, 'login_log', 'id, at, ok, username, user_agent');
  return {
    category: 'logins',
    list: (untilAt, limit) =>
      rows(untilAt, limit).map((r) => {
        const ok = r.ok === 1;
        const who = r.username.trim();
        return {
          id: `login:${r.id}`,
          at: Number(r.at),
          category: 'logins',
          kind: ok ? 'login-ok' : 'login-failed',
          text: ok ? `Angemeldet: ${who} (${describeDevice(r.user_agent)})` : `Anmeldung fehlgeschlagen${who ? `: ${who}` : ''}`,
          link: '/settings/account',
        };
      }),
  };
}
