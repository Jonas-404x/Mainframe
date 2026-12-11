import fs from 'node:fs';
import path from 'node:path';
import { registerAdguardHook, registerAdguardRoutes } from './adguard/routes.ts';
import { buildApp } from './app.ts';
import { createComposeRunner } from './apps/compose-runner.ts';
import { createDockerStatus } from './apps/docker-status.ts';
import { createAppEngine } from './apps/engine.ts';
import { createStateStore } from './apps/state-store.ts';
import { loadCatalog } from './catalog/loader.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db.ts';
import { registerDiscord } from './discord/routes.ts';
import { createKioskStore } from './kiosk/store.ts';
import { registerPlayit } from './minecraft/playit.ts';
import { registerMinecraft } from './minecraft/routes.ts';
import { registerMinecraftJoins } from './minecraft/joins.ts';
import { registerOfflineNotice } from './minecraft/offline-notice.ts';
import { registerZuno } from './zuno/routes.ts';
import { createRealShareSystem } from './share/system.ts';

const config = loadConfig();
fs.mkdirSync(config.dataRoot, { recursive: true });
const db = openDb(path.join(config.dataRoot, 'mainframe.db'));

const engine = createAppEngine({
  config,
  catalog: await loadCatalog(config.catalogDir),
  compose: createComposeRunner(),
  docker: createDockerStatus(),
  store: createStateStore(config.dataRoot),
});

registerAdguardHook(engine);
// Backups landen im Ordner „Mainframe“ auf der USB-Festplatte (auf dem PC unter M:\Mainframe sichtbar).
const minecraftRoutes = registerMinecraft(engine, {
  backup: {
    dir: path.join(config.shareMount, 'Mainframe', 'Minecraft-Backups'),
    mount: config.shareMount,
    isMounted: createRealShareSystem().isMounted,
    label: 'Netzlaufwerk Mainframe › Mainframe › Minecraft-Backups',
  },
});
// Schlüssel für den Server-Monitor: einmal anlegen, dann bleibt er (siehe docs/server-monitor.md).
const kiosk = createKioskStore(db, config.dataRoot, (m) => console.warn(m));
kiosk.ensureKey();
const app = await buildApp({ config, db, engine, kiosk, plugins: [(a) => registerAdguardRoutes(a, engine), minecraftRoutes, registerPlayit(engine), registerDiscord(engine, db), registerOfflineNotice(engine, db), registerMinecraftJoins(engine, db), registerZuno()] });

setInterval(() => db.deleteExpiredSessions(Date.now()), 60 * 60 * 1000).unref();

await app.listen({ port: config.port, host: '0.0.0.0' });
app.events.add('info', 'Mainframe gestartet');
console.log(`Mainframe läuft auf http://localhost:${config.port} (Daten: ${config.dataRoot})`);
