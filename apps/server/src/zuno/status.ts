import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ZunoStatus } from '@mainframe/shared';

/** Woher die Seite „Zuno“ ihre Werte hat. Alles nur lesend: Mainframe ändert an Zuno nichts. */
export interface ZunoSources {
  /** Ausgabe von `systemctl …`, null ohne systemd (z. B. unter Windows). */
  systemctl(args: string[]): Promise<string | null>;
  readFile(file: string): Promise<string | null>;
  health(port: number): Promise<ZunoStatus['health']>;
  statfs(dir: string): Promise<ZunoStatus['disk']>;
  backups(dir: string): Promise<ZunoStatus['backup']>;
  database(file: string, now: number): Pick<ZunoStatus, 'library' | 'plays' | 'lastSong'>;
  downloads(file: string, now: number): ZunoStatus['downloads'];
  now(): number;
}

const EMPTY: ZunoStatus = {
  installed: false,
  service: { active: false, state: 'dead', since: null, memoryBytes: null },
  health: null,
  library: null,
  plays: null,
  lastSong: null,
  disk: null,
  backup: null,
  downloads: null,
};

/** `KEY=wert`-Zeilen (systemctl show, zuno.env); Kommentare und Leerzeilen zählen nicht. */
export function parseKeyValues(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i > 0) out[t.slice(0, i)] = t.slice(i + 1);
  }
  return out;
}

/** Zustand des Dienstes aus `systemctl show zuno --timestamp=unix`. */
export function parseUnit(text: string): ZunoStatus['service'] & { installed: boolean } {
  const v = parseKeyValues(text);
  const active = v.ActiveState === 'active';
  const stamp = /^@(\d+)$/.exec(v.ActiveEnterTimestamp ?? '');
  const memory = Number(v.MemoryCurrent);
  return {
    installed: v.LoadState !== undefined && v.LoadState !== 'not-found',
    active,
    state: v.SubState ?? v.ActiveState ?? 'unknown',
    since: active && stamp ? Number(stamp[1]) * 1000 : null,
    memoryBytes: Number.isFinite(memory) && memory > 0 && memory < 2 ** 60 ? memory : null,
  };
}

export async function collectZuno(src: ZunoSources): Promise<ZunoStatus> {
  const show = await src.systemctl(['show', 'zuno', '--property=LoadState,ActiveState,SubState,MemoryCurrent,ActiveEnterTimestamp', '--timestamp=unix']);
  if (show === null) return EMPTY;
  const { installed, ...service } = parseUnit(show);
  if (!installed) return EMPTY;
  const env = parseKeyValues((await src.readFile('/etc/zuno/zuno.env')) ?? '');
  const data = env.ZUNO_DATA || '/srv/zuno';
  const port = Number(env.ZUNO_PORT) || 8790;
  const [health, disk, backup] = await Promise.all([
    service.active ? src.health(port) : Promise.resolve(null),
    src.statfs(env.ZUNO_MUSIC || '/mnt/hdd/Musik'),
    src.backups(path.posix.join(data, 'backup')),
  ]);
  const dbFile = path.posix.join(data, 'zuno.db');
  let db: Pick<ZunoStatus, 'library' | 'plays' | 'lastSong'> = { library: null, plays: null, lastSong: null };
  try {
    db = src.database(dbFile, src.now());
  } catch {
    // Datenbank fehlt oder ist gerade gesperrt: die Seite zeigt dann nur den Dienst.
  }
  let downloads: ZunoStatus['downloads'] = null;
  try {
    downloads = src.downloads(dbFile, src.now());
  } catch {
    // Keine Download-Tabelle (noch kein Download) oder gesperrt: die Kachel bleibt leer.
  }
  return { installed, service, health, disk, backup, ...db, downloads };
}

const ACTIVE = new Set(['queued', 'resolving', 'running']);

/** Zeitstempel aus C# („…1234567Z“): auf Millisekunden kürzen, dann lesen. */
function stamp(text: string | null | undefined): number {
  return text ? Date.parse(text.replace(/(\.\d{3})\d+/, '$1')) : NaN;
}

/** Download-Warteschlange aus Zuno (Tabelle download_jobs, schreibgeschützt). Nur Zahlen und Playlistnamen, keine Songtitel. */
export function readDownloads(file: string, now: number): ZunoStatus['downloads'] {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = db.prepare('SELECT data FROM download_jobs ORDER BY created DESC LIMIT 200').all() as { data: string }[];
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    let today = 0;
    let queued = 0;
    let rate = 0;
    const active: NonNullable<ZunoStatus['downloads']>['active'] = [];
    for (const { data } of rows) {
      const j = JSON.parse(data) as {
        State: string; Name: string | null; Who: string; Total: number; Started: string | null; Created: string;
        Done: string[]; Skipped: string[]; Failed: string[];
      };
      const handled = j.Done.length + j.Skipped.length;
      if (stamp(j.Created) >= start.getTime()) today += j.Done.length;
      if (!ACTIVE.has(j.State)) continue;
      const left = Math.max(0, j.Total - handled - j.Failed.length);
      queued += left;
      const minutes = (now - stamp(j.Started)) / 60000;
      if (Number.isFinite(minutes) && minutes > 0.05 && handled > 0) rate += handled / minutes;
      active.push({ who: j.Who, name: j.Name, state: j.State, done: handled, total: j.Total });
    }
    return {
      jobs: active.length,
      queued,
      today,
      songsPerMinute: rate > 0 ? Math.round(rate * 10) / 10 : null,
      etaSeconds: rate > 0 && queued > 0 ? Math.round((queued / rate) * 60) : null,
      active: active.slice(0, 10),
    };
  } finally {
    db.close();
  }
}

/** Zahlen aus der Datenbank von Zuno, schreibgeschützt geöffnet. Keine Namen, keine Titel. */
export function readZunoDatabase(file: string, now: number): Pick<ZunoStatus, 'library' | 'plays' | 'lastSong'> {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const one = (sql: string, ...args: number[]) => db.prepare(sql).get(...args) as Record<string, number | null>;
    const t = one(`SELECT count(*) AS songs, coalesce(sum(size), 0) AS bytes, count(DISTINCT lower(artist)) AS artists,
      count(DISTINCT lower(artist) || '/' || lower(album)) AS albums, max(added) AS last FROM tracks WHERE state = 'ok'`);
    const blocked = one(`SELECT count(*) AS n FROM tracks WHERE state = 'blocked'`).n ?? 0;
    const playlists = one('SELECT count(*) AS n FROM playlists').n ?? 0;
    const accounts = one('SELECT count(*) AS n FROM accounts').n ?? 0;
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const today = one('SELECT count(*) AS n FROM plays WHERE started >= ?', Math.floor(start.getTime() / 1000)).n ?? 0;
    const week = one('SELECT count(*) AS n FROM plays WHERE started >= ?', Math.floor(now / 1000) - 7 * 86400).n ?? 0;
    return {
      library: { songs: t.songs ?? 0, bytes: t.bytes ?? 0, artists: t.artists ?? 0, albums: t.albums ?? 0, blocked, playlists, accounts },
      plays: { today, week },
      lastSong: t.last ? t.last * 1000 : null,
    };
  } finally {
    db.close();
  }
}

export const realZunoSources: ZunoSources = {
  systemctl: (args) =>
    new Promise((resolve) => {
      if (process.platform !== 'linux') return resolve(null);
      execFile('systemctl', args, { timeout: 5000 }, (err, stdout) => resolve(err && !stdout ? null : stdout));
    }),
  readFile: (file) => fs.readFile(file, 'utf8').catch(() => null),
  async health(port) {
    const start = performance.now();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) return null;
      const body = (await res.json()) as { version?: unknown };
      return { version: typeof body.version === 'string' ? body.version : '?', ms: Math.round(performance.now() - start) };
    } catch {
      return null;
    }
  },
  async statfs(dir) {
    try {
      const s = await fs.statfs(dir);
      return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
    } catch {
      return null;
    }
  },
  async backups(dir) {
    try {
      const names = (await fs.readdir(dir)).filter((n) => n.endsWith('.db'));
      const times = await Promise.all(names.map(async (n) => (await fs.stat(path.join(dir, n))).mtimeMs));
      return { last: times.length ? Math.max(...times) : null, count: names.length };
    } catch {
      return null;
    }
  },
  database: readZunoDatabase,
  downloads: readDownloads,
  now: () => Date.now(),
};