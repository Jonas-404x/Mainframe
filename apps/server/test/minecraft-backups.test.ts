import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { backupDir, backupName, listBackups, parseBackupName, removeBackup, rotateBackups, worldFolders, writeBackupZip } from '../src/minecraft/backups.ts';
import { extractWorld } from '../src/minecraft/world-zip.ts';
import { dayKey, isDue, nextRun, readSchedules, saveSchedules, markRun } from '../src/minecraft/schedules.ts';
import { backupDays, readBackupLog, recordBackupRun } from '../src/minecraft/backup-log.ts';

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-backup-')); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const put = (rel: string, data: string | Buffer = 'x') => {
  const f = path.join(root, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, data);
};

describe('Backup-Namen', () => {
  it('ohne Doppelpunkt und wieder lesbar', () => {
    const at = new Date(2026, 10, 30, 4, 5, 6);
    const name = backupName('world', 'auto', at);
    expect(name).toBe('world_2026-11-30_04-05-06_auto.zip');
    expect(name).not.toContain(':');
    expect(parseBackupName(name)).toEqual({ world: 'world', at, kind: 'auto' });
    expect(backupName('Meine Welt!', 'manuell', at)).toBe('Meine-Welt-_2026-11-30_04-05-06_manuell.zip');
    expect(parseBackupName('urlaub.zip')).toBeNull();
    expect(parseBackupName('world_2026-11-30_04-05-06_auto.zip.partial')).toBeNull();
  });
});

describe('Backups schreiben und lesen', () => {
  it('packt die Welt mit Nether-Ordner, ohne session.lock, und lässt sich wiederherstellen', async () => {
    put('data/world/level.dat', 'LEVEL');
    put('data/world/session.lock', 'lock');
    put('data/world/region/r.0.0.mca', Buffer.alloc(5000, 1));
    put('data/world/dimensions/minecraft/the_nether/region/r.0.0.mca', 'n');
    put('data/world_nether/level.dat', 'N');
    put('data/other/level.dat', 'nicht dabei');
    fs.mkdirSync(path.join(root, 'out'));
    const base = path.join(root, 'data');
    const folders = await worldFolders(base, 'world');
    expect(folders).toEqual(['world', 'world_nether']);
    const name = backupName('world', 'manuell');
    const size = await writeBackupZip(base, folders, path.join(root, 'out'), name);
    expect(size).toBeGreaterThan(0);
    expect(fs.readdirSync(path.join(root, 'out'))).toEqual([name]);
    const list = await listBackups(path.join(root, 'out'));
    expect(list).toMatchObject([{ name, world: 'world', kind: 'manuell', bytes: size }]);
    // Wiederherstellen über den geprüften Entpacker.
    const dest = path.join(root, 'restored');
    await extractWorld(path.join(root, 'out', name), dest);
    expect(fs.readFileSync(path.join(dest, 'level.dat'), 'utf8')).toBe('LEVEL');
    expect(fs.statSync(path.join(dest, 'region', 'r.0.0.mca')).size).toBe(5000);
    expect(fs.existsSync(path.join(dest, 'dimensions', 'minecraft', 'the_nether', 'region', 'r.0.0.mca'))).toBe(true);
    expect(fs.existsSync(path.join(dest, 'session.lock'))).toBe(false);
  });

  it('räumt nur alte automatische Backups weg, nie manuelle oder fremde Dateien', async () => {
    const dir = path.join(root, 'b');
    fs.mkdirSync(dir);
    for (let d = 1; d <= 5; d++) fs.writeFileSync(path.join(dir, backupName('world', 'auto', new Date(2026, 10, d, 4))), 'z');
    fs.writeFileSync(path.join(dir, backupName('world', 'manuell', new Date(2026, 9, 1))), 'z');
    fs.writeFileSync(path.join(dir, 'Urlaubsfotos.zip'), 'z');
    fs.mkdirSync(path.join(dir, backupName('world', 'auto', new Date(2026, 8, 1))));
    const gone = await rotateBackups(dir, 2);
    expect(gone).toEqual([3, 2, 1].map((d) => backupName('world', 'auto', new Date(2026, 10, d, 4))));
    const left = fs.readdirSync(dir).sort();
    expect(left).toContain('Urlaubsfotos.zip');
    expect(left).toContain(backupName('world', 'manuell', new Date(2026, 9, 1)));
    expect(left).toContain(backupName('world', 'auto', new Date(2026, 8, 1)));
    expect(left).toHaveLength(5);
  });

  it('löscht nur Dateien mit dem Mainframe-Muster', async () => {
    const dir = path.join(root, 'b');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'wichtig.txt'), 'x');
    await expect(removeBackup(dir, 'wichtig.txt')).rejects.toThrow('kein Backup');
    await expect(removeBackup(dir, '../wichtig.txt')).rejects.toThrow('kein Backup');
    await expect(removeBackup(dir, backupName('world', 'auto'))).rejects.toThrow('gibt es nicht');
    expect(fs.existsSync(path.join(dir, 'wichtig.txt'))).toBe(true);
  });

  it('schreibt nichts, wenn die Festplatte nicht eingebunden ist', async () => {
    const place = { dir: path.join(root, 'mnt', 'Mainframe', 'Minecraft-Backups'), mount: path.join(root, 'mnt'), isMounted: async () => false };
    await expect(backupDir(place, true)).rejects.toThrow('nicht eingebunden');
    expect(fs.existsSync(place.dir)).toBe(false);
    fs.mkdirSync(place.mount);
    const ok = await backupDir({ ...place, isMounted: async () => true }, true);
    expect(ok).toBe(fs.realpathSync(place.dir));
  });
});

describe('Zeitpläne', () => {
  it('fällig nach der Uhrzeit, einmal am Tag, nur im Zeitfenster', () => {
    const at = (h: number, m: number) => new Date(2026, 10, 30, h, m);
    expect(isDue(at(3, 59), '04:00', undefined, 120)).toBe(false);
    expect(isDue(at(4, 0), '04:00', undefined, 120)).toBe(true);
    expect(isDue(at(5, 30), '04:00', undefined, 120)).toBe(true);
    expect(isDue(at(6, 1), '04:00', undefined, 120)).toBe(false);
    expect(isDue(at(4, 1), '04:00', dayKey(at(4, 0)), 120)).toBe(false);
    expect(isDue(at(4, 1), '04:00', '2026-11-29', 120)).toBe(true);
    expect(isDue(at(4, 1), '4 Uhr', undefined, 120)).toBe(false);
  });

  it('speichert Zeitpläne, Neustart ist von Haus aus aus', async () => {
    const s = await readSchedules(root);
    expect(s.restart.enabled).toBe(false);
    expect(s.backup.enabled).toBe(false);
    await expect(saveSchedules(root, { backup: { enabled: true, time: '25:00', keep: 7 }, restart: s.restart })).rejects.toThrow();
    await expect(saveSchedules(root, { backup: { enabled: true, time: '03:30', keep: 0 }, restart: s.restart })).rejects.toThrow();
    await saveSchedules(root, { backup: { enabled: true, time: '03:30', keep: 5 }, restart: { enabled: true, time: '05:15' } });
    await markRun(root, 'backup', new Date(2026, 10, 30, 3, 31));
    expect(await readSchedules(root)).toEqual({
      backup: { enabled: true, time: '03:30', keep: 5 }, restart: { enabled: true, time: '05:15' }, lastRun: { backup: '2026-11-30' },
    });
  });
});

describe('Nächstes Backup', () => {
  it('heute, solange es noch kommt oder nachgeholt wird, sonst morgen', () => {
    const at = (h: number, m = 0) => new Date(2026, 10, 30, h, m);
    expect(nextRun(at(3), '04:00', undefined, 120)).toEqual(at(4));
    expect(nextRun(at(5), '04:00', undefined, 120)).toEqual(at(5));
    expect(nextRun(at(5), '04:00', '2026-11-30', 120)).toEqual(new Date(2026, 11, 1, 4, 0));
    expect(nextRun(at(7), '04:00', undefined, 120)).toEqual(new Date(2026, 11, 1, 4, 0));
    expect(nextRun(at(3), 'kaputt', undefined, 120)).toBeNull();
  });
});

describe('Backup-Tagebuch', () => {
  it('merkt sich ok und Fehler pro Tag, ok gewinnt', async () => {
    const day = (d: number, h = 4) => new Date(2026, 10, d, h);
    await recordBackupRun(root, false, day(28));
    await recordBackupRun(root, false, day(29));
    await recordBackupRun(root, true, day(29, 5));
    await recordBackupRun(root, false, day(29, 6));
    expect(await readBackupLog(root)).toEqual({ '2026-11-28': 'failed', '2026-11-29': 'ok' });
  });

  it('räumt Tage älter als 60 Tage weg und übersteht kaputte Dateien', async () => {
    await recordBackupRun(root, true, new Date(2026, 7, 1));
    await recordBackupRun(root, true, new Date(2026, 10, 30));
    expect(Object.keys(await readBackupLog(root))).toEqual(['2026-11-30']);
    fs.writeFileSync(path.join(root, 'mainframe-backup-log.json'), '{kaputt');
    expect(await readBackupLog(root)).toEqual({});
  });

  it('baut 14 Tage, ältester zuerst; Zip-Dateien zählen als ok', () => {
    const now = new Date(2026, 10, 30, 12);
    const days = backupDays({ '2026-11-29': 'failed', '2026-11-20': 'ok' }, [
      { name: 'x', world: 'world', kind: 'auto', at: new Date(2026, 10, 30, 4).toISOString(), bytes: 1 },
    ], now);
    expect(days).toHaveLength(14);
    expect(days[0]!.day).toBe('2026-11-17');
    expect(days.at(-1)).toEqual({ day: '2026-11-30', state: 'ok' });
    expect(days.at(-2)).toEqual({ day: '2026-11-29', state: 'failed' });
    expect(days.find((d) => d.day === '2026-11-20')!.state).toBe('ok');
    expect(days.filter((d) => d.state === 'none')).toHaveLength(11);
  });
});
