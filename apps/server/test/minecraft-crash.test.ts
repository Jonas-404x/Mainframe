import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { explainCrashReport, explainStartLog, listCrashReports, readCapped } from '../src/minecraft/crash.ts';

// Gekürzt nach einem echten Bericht: viel TNT, der Watchdog beendet den Server.
const WATCHDOG = `---- Minecraft Crash Report ----
Time: 2026-11-28 19:12:19
Description: Watching Server

java.lang.Error: Watchdog (Watching Server)
\tat knot//net.minecraft.world.level.ServerExplosion.redirect$bif000$lithium$simplifyRaycast(ServerExplosion.java:1573)
\tat knot//net.minecraft.world.entity.item.PrimedTnt.explode(PrimedTnt.java:149)

-- Performance stats --
Details:
\tLevel stats: minecraft:overworld: players: 1, entities: 21317,21317,908,529,529,2,0 [minecraft:tnt:18546,minecraft:item:2490,minecraft:zombie:28], block_entities: 25 [minecraft:mob_spawner:25]
minecraft:the_end: players: 0, entities: 0,0,0,0,0,0,0 [], block_entities: 0 []

-- System Details --
\tFabric Mods:
\t\tfabric-api: Fabric API 0.166.2+26.3
\t\tlithium: Lithium 0.20.1+mc26.3
\tIs Modded: Definitely
`;

const MIXIN = `---- Minecraft Crash Report ----
Description: Exception in server tick loop

java.lang.NullPointerException: Cannot invoke "Object.hashCode()" because "key" is null
\tat knot//net.minecraft.server.level.ServerLevel.handler$zzc000$coolmod$onTick(ServerLevel.java:99)

\tFabric Mods:
\t\tcoolmod: Cool Mod 1.2.3
`;

describe('Absturzberichte erklären', () => {
  it('erkennt zu viel TNT und nennt dann keinen Mod als schuld', () => {
    const c = explainCrashReport(WATCHDOG);
    expect(c.title).toBe('Zu viel TNT auf einmal');
    expect(c.detail).toContain('18.546 TNT in der Oberwelt');
    expect(c.fix).toContain('/kill @e[type=minecraft:tnt]');
    expect(c.mod).toBeNull();
  });
  it('Watchdog ohne Massen: allgemein, mit verdächtigem Mod', () => {
    const c = explainCrashReport('Description: Watching Server\nSuspected Mods: Sodium (sodium), Version: 0.6.0\n');
    expect(c.title).toBe('Der Server hing zu lange');
    expect(c.mod).toBe('Sodium');
  });
  it('nennt den Mod aus dem Mixin-Namen mit Anzeigenamen', () => {
    const c = explainCrashReport(MIXIN);
    expect(c.title).toBe('Absturz, vermutlich durch Cool Mod');
    expect(c.detail).toContain('NullPointerException');
    expect(c.mod).toBe('Cool Mod');
  });
  it('Suspected Mods geht vor', () => {
    expect(explainCrashReport('Description: Unexpected error\nSuspected Mod: Create (create), Version: 6.0\n').title).toBe('Absturz durch Create');
  });
  it('kein RAM mehr', () => {
    expect(explainCrashReport('Description: x\njava.lang.OutOfMemoryError: Java heap space').title).toContain('Arbeitsspeicher');
  });
  it('Fehler bei einem Wesen mit Position', () => {
    const c = explainCrashReport('Description: Ticking entity\n-- Entity being ticked --\n\tEntity Type: minecraft:villager\n\tEntity\'s Exact location: 10.5, 64.0, -3.2\n');
    expect(c.title).toBe('Fehler bei Dorfbewohner');
    expect(c.detail).toContain('10.5, 64.0, -3.2');
  });
  it('ohne Hinweis bleibt es allgemein und erfindet nichts', () => {
    const c = explainCrashReport('Description: Something odd\n');
    expect(c.title).toBe('Der Server ist abgestürzt');
    expect(c.mod).toBeNull();
  });
});

describe('Startfehler aus dem Log', () => {
  it('fehlende Abhängigkeit', () => {
    const c = explainStartLog("Incompatible mods found!\n\t - Mod 'Mod Menu' (modmenu) 13.0.0 requires any version of 'Fabric API' (fabric-api), which is missing!");
    expect(c).toMatchObject({ title: 'Mod Menu braucht Fabric API', mod: 'Mod Menu' });
  });
  it('falsche Minecraft-Version', () => {
    const c = explainStartLog("\t - Mod 'Sodium' (sodium) 0.6.0 requires version 1.21.4 of 'Minecraft' (minecraft), but only the wrong version is present: 26.3!");
    expect(c?.title).toBe('Sodium passt nicht zu Minecraft 26.3');
  });
  it('EULA, Port, doppelte Mods, Java', () => {
    expect(explainStartLog('You need to agree to the EULA in order to run the server.')?.title).toBe('Die EULA fehlt');
    expect(explainStartLog('**** FAILED TO BIND TO PORT!')?.title).toBe('Der Port ist schon belegt');
    expect(explainStartLog("Duplicate mods found! Mod ID 'lithium' from mod files: a.jar, b.jar")).toMatchObject({ title: 'Ein Mod ist doppelt da', mod: 'lithium' });
    expect(explainStartLog('java.lang.UnsupportedClassVersionError: x has been compiled by a more recent version of the Java Runtime')?.title).toBe('Ein Mod braucht ein neueres Java');
  });
  it('normales Log: nichts', () => {
    expect(explainStartLog('[Server thread/INFO]: Done (3.2s)! For help, type "help"')).toBeNull();
  });
});

describe('Berichte finden', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-crash-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('listet nur Berichte mit dem richtigen Namen, neueste zuerst', async () => {
    const cr = path.join(dir, 'crash-reports');
    fs.mkdirSync(cr);
    fs.writeFileSync(path.join(cr, 'crash-2026-11-28_19.03.00-server.txt'), 'a');
    fs.writeFileSync(path.join(cr, 'crash-2026-11-28_19.12.19-server.txt'), 'b');
    fs.writeFileSync(path.join(cr, 'privat.txt'), 'c');
    fs.utimesSync(path.join(cr, 'crash-2026-11-28_19.03.00-server.txt'), 1, 1);
    expect((await listCrashReports(dir)).map((r) => r.name)).toEqual(['crash-2026-11-28_19.12.19-server.txt', 'crash-2026-11-28_19.03.00-server.txt']);
    expect(await readCapped(path.join(cr, 'privat.txt'))).toBe('c');
    expect(await readCapped(path.join(cr, 'fehlt.txt'))).toBeNull();
  });
});
