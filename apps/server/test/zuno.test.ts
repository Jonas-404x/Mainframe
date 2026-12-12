import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { collectZuno, parseUnit, readDownloads, readZunoDatabase, type ZunoSources } from '../src/zuno/status.ts';

const RUNNING = 'LoadState=loaded\nActiveState=active\nSubState=running\nMemoryCurrent=104857600\nActiveEnterTimestamp=@1765000000\n';

function sources(over: Partial<ZunoSources> = {}): ZunoSources & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    systemctl: async () => RUNNING,
    readFile: async () => '# Kommentar\nZUNO_DATA=/data/zuno\nZUNO_MUSIC=/disk/Musik\nZUNO_PORT=9000\n',
    health: async (port) => (asked.push(`health ${port}`), { version: '0.1.0', ms: 4 }),
    statfs: async (dir) => (asked.push(`statfs ${dir}`), { free: 100, total: 400 }),
    backups: async (dir) => (asked.push(`backups ${dir}`), { last: 5, count: 2 }),
    database: (file) => (asked.push(`db ${file}`), { library: null, plays: { today: 1, week: 2 }, lastSong: null }),
    downloads: () => null,
    now: () => 0,
    ...over,
  };
}

describe('parseUnit', () => {
  it('liest Zustand, Startzeit und Speicher', () => {
    expect(parseUnit(RUNNING)).toEqual({ installed: true, active: true, state: 'running', since: 1765000000_000, memoryBytes: 104857600 });
  });
  it('erkennt einen fehlenden oder gestoppten Dienst', () => {
    expect(parseUnit('LoadState=not-found\nActiveState=inactive\nSubState=dead\n').installed).toBe(false);
    const stopped = parseUnit('LoadState=loaded\nActiveState=inactive\nSubState=dead\nMemoryCurrent=[not set]\nActiveEnterTimestamp=@1765000000\n');
    expect(stopped).toMatchObject({ installed: true, active: false, since: null, memoryBytes: null });
  });
});

describe('collectZuno', () => {
  it('nimmt Ordner und Port aus zuno.env', async () => {
    const src = sources();
    const z = await collectZuno(src);
    expect(z.installed).toBe(true);
    expect(z.health?.version).toBe('0.1.0');
    expect(src.asked).toEqual(expect.arrayContaining(['health 9000', 'statfs /disk/Musik', 'backups /data/zuno/backup', 'db /data/zuno/zuno.db']));
  });
  it('ohne systemd oder ohne Dienst: nicht eingerichtet', async () => {
    expect((await collectZuno(sources({ systemctl: async () => null }))).installed).toBe(false);
    expect((await collectZuno(sources({ systemctl: async () => 'LoadState=not-found\n' }))).installed).toBe(false);
  });
  it('fragt einen gestoppten Dienst nicht an und übersteht eine gesperrte Datenbank', async () => {
    const src = sources({
      systemctl: async () => 'LoadState=loaded\nActiveState=failed\nSubState=failed\n',
      database: () => {
        throw new Error('database is locked');
      },
    });
    const z = await collectZuno(src);
    expect(z.service).toMatchObject({ active: false, state: 'failed' });
    expect(z.health).toBeNull();
    expect(z.library).toBeNull();
    expect(src.asked.some((a) => a.startsWith('health'))).toBe(false);
  });
});

describe('readDownloads', () => {
  it('zählt laufende Links, Restsongs, Tempo und Restzeit; ältere Links nicht zu „heute“', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zuno-dl-'));
    const file = path.join(dir, 'zuno.db');
    const db = new DatabaseSync(file);
    db.exec('CREATE TABLE download_jobs (id TEXT PRIMARY KEY, url TEXT NOT NULL, created TEXT NOT NULL, data TEXT NOT NULL)');
    const now = Date.parse('2026-12-12T12:00:00Z');
    const job = (id: string, state: string, created: string, started: string | null, total: number, done: string[], failed: string[] = []) =>
      db.prepare('INSERT INTO download_jobs VALUES (?, ?, ?, ?)').run(id, 'u', created,
        JSON.stringify({ Id: id, State: state, Name: 'Mix', Who: 'Jonas', Total: total, Started: started, Created: created,
          Done: done, Skipped: [], Failed: failed, Log: [], Current: null }));
    // läuft: 10 Songs gelistet, 4 fertig in 2 Minuten → 2/min, 6 übrig → 3 Min.
    job('a', 'running', '2026-12-12T11:55:00.1234567Z', '2026-12-12T11:58:00.0000000Z', 10, ['1', '2', '3', '4']);
    // fertig vorgestern: zählt nicht zu „heute“
    job('b', 'done', '2026-12-10T10:00:00.0000000Z', '2026-12-10T10:00:00.0000000Z', 5, ['x', 'y']);
    db.close();

    const r = readDownloads(file, now);
    expect(r).toEqual({
      jobs: 1, queued: 6, today: 4, songsPerMinute: 2, etaSeconds: 180,
      active: [{ who: 'Jonas', name: 'Mix', state: 'running', done: 4, total: 10 }],
    });
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('readZunoDatabase', () => {
  it('zählt Songs, Playlists und Wiedergaben, ohne die Datei zu ändern', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zuno-'));
    const file = path.join(dir, 'zuno.db');
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE accounts (id TEXT);
      CREATE TABLE tracks (id TEXT, artist TEXT, album TEXT, size INTEGER, added INTEGER, state TEXT);
      CREATE TABLE playlists (id TEXT);
      CREATE TABLE plays (started INTEGER);
      INSERT INTO accounts VALUES ('a'), ('b');
      INSERT INTO tracks VALUES ('1','Ann','X',100,1000,'ok'), ('2','ann','x',50,2000,'ok'), ('3','Bob','Y',10,3000,'ok'), ('4','C','Z',5,9000,'blocked');
      INSERT INTO playlists VALUES ('p');`);
    const now = Date.parse('2026-12-12T12:00:00');
    const today = Math.floor(now / 1000) - 3600;
    const lastWeek = Math.floor(now / 1000) - 3 * 86400;
    const old = Math.floor(now / 1000) - 30 * 86400;
    db.prepare('INSERT INTO plays VALUES (?), (?), (?)').run(today, lastWeek, old);
    db.close();
    const before = fs.readFileSync(file);

    const r = readZunoDatabase(file, now);
    expect(r.library).toEqual({ songs: 3, bytes: 160, artists: 2, albums: 2, blocked: 1, playlists: 1, accounts: 2 });
    expect(r.plays).toEqual({ today: 1, week: 2 });
    expect(r.lastSong).toBe(3000_000);
    expect(fs.readFileSync(file).equals(before)).toBe(true);
    expect(fs.readdirSync(dir)).toEqual(['zuno.db']);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
