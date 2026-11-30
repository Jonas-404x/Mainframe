import type { Prefs } from './prefs.ts';
import { z } from 'zod';

export interface SystemStats {
  cpu: { model: string; cores: number; loadPercent: number };
  memory: { totalBytes: number; usedBytes: number };
  disks: { mount: string; totalBytes: number; usedBytes: number }[];
  temperatureC: number | null;
  uptimeSeconds: number;
  network: { rxBytesPerSec: number; txBytesPerSec: number };
}

/** Ein Punkt im Verlauf der Live-Werte (memory in Prozent). */
export interface HistoryPoint {
  at: number;
  cpu: number;
  memory: number;
  rx: number;
  tx: number;
  /** °C, null wenn das Gerät keine Temperatur liefert. */
  temp: number | null;
}

/** Mehr Infos für die Detailansicht (Klick auf eine Karte). */
export interface SystemDetails {
  cpu: { model: string; cores: number; physicalCores: number; speedGHz: number; perCore: number[] };
  memory: { totalBytes: number; usedBytes: number; freeBytes: number; cacheBytes: number; swapTotalBytes: number; swapUsedBytes: number };
  network: { iface: string; ip: string; speedMbit: number | null }[];
  temperature: { mainC: number | null; maxC: number | null; coresC: number[] };
}

/** Ein Programm in der Prozess-Liste (gleichnamige Prozesse zusammengefasst). */
export interface ProcessInfo {
  name: string;
  count: number;
  cpuPercent: number;
  memBytes: number;
}

export interface SystemInfo {
  hostname: string;
  platform: string;
  /** true nur auf dem Linux-Server (nicht im Dev-Modus am Windows-PC). */
  isServer: boolean;
  addresses: { iface: string; ip: string }[];
  port: number;
  version: string;
  mainframeUptimeSec: number;
  dataRoot: string;
  node: string;
}

export interface DockerUsageItem {
  count: number;
  bytes: number;
  reclaimableBytes: number;
}

export interface DockerUsage {
  images: DockerUsageItem;
  containers: DockerUsageItem;
  volumes: DockerUsageItem;
  buildCache: DockerUsageItem;
}

export interface MainframeEvent {
  at: number;
  level: 'info' | 'warn' | 'error';
  text: string;
}

const keySchema = z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*$/);

export const catalogFieldSchema = z.object({
  key: keySchema,
  label: z.string().min(1),
  type: z.enum(['string', 'number', 'boolean', 'secret']),
  required: z.boolean(),
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  generate: z.literal('password').optional(),
  /** Wert nie an den Browser zurückgeben (z. B. ein fremder Zugangsschlüssel). */
  hideValue: z.boolean().optional(),
});

export const catalogPortSchema = z.object({
  key: keySchema,
  label: z.string().min(1),
  container: z.number().int().min(1).max(65535),
  protocol: z.enum(['tcp', 'udp']),
  default: z.number().int().min(1).max(65535),
  devDefault: z.number().int().min(1).max(65535).optional(),
});

/** Symbole, die Katalog-Apps benutzen dürfen (die Weboberfläche kennt genau diese). */
export const APP_ICONS = ['shield', 'box', 'pickaxe', 'music', 'bot', 'activity', 'film', 'key', 'bell', 'house', 'globe'] as const;
export type AppIconName = (typeof APP_ICONS)[number];

export const catalogAppSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().min(1),
    description: z.string(),
    icon: z.enum(APP_ICONS),
    fields: z.array(catalogFieldSchema),
    ports: z.array(catalogPortSchema),
    webUi: z.object({ portKey: z.string(), path: z.string() }).optional(),
  })
  .superRefine((app, ctx) => {
    const keys = [...app.fields.map((f) => f.key), ...app.ports.map((p) => p.key)];
    const dup = keys.find((k, i) => keys.indexOf(k) !== i);
    if (dup) ctx.addIssue({ code: 'custom', message: `Schlüssel doppelt: ${dup}` });
    if (app.webUi && !app.ports.some((p) => p.key === app.webUi!.portKey)) {
      ctx.addIssue({ code: 'custom', message: `webUi.portKey unbekannt: ${app.webUi.portKey}` });
    }
  });

export type FieldType = z.infer<typeof catalogFieldSchema>['type'];
export type CatalogField = z.infer<typeof catalogFieldSchema>;
export type CatalogPort = z.infer<typeof catalogPortSchema>;
export type CatalogApp = z.infer<typeof catalogAppSchema>;

export type AppState = 'installing' | 'running' | 'stopped' | 'restarting' | 'error';

export interface InstalledApp {
  id: string;
  name: string;
  state: AppState;
  /** Gesundheit laut Healthcheck der Container; fehlt, wenn die App keinen hat. */
  health?: 'healthy' | 'unhealthy' | 'starting';
  /** Mainframe startet, stoppt oder startet die App gerade neu (Container-Zustand hinkt hinterher). */
  busy?: 'starting' | 'stopping' | 'restarting';
  error: string | null;
  /** Nur ":<port><pfad>" – den Host setzt der Browser davor (siehe apps/web/src/api/webUi.ts). */
  webUiUrl: string | null;
  installedAt: string;
}

/** CPU, RAM und belegter Speicher einer installierten App. */
export interface AppUsage {
  appId: string;
  /** Anteil an der CPU des ganzen Rechners in Prozent. */
  cpuPercent: number;
  memBytes: number;
  /** Container-Schicht + Volumes + App-Ordner; null, solange unbekannt. */
  diskBytes: number | null;
}

/** Ein Eingabefeld einer installierten App mit seinem Wert (z. B. Benutzername und Passwort). */
export interface AppCredential {
  key: string;
  label: string;
  value: string;
  secret: boolean;
}

export type WsMessage =
  | { type: 'stats'; data: SystemStats }
  | { type: 'apps'; data: InstalledApp[] }
  | { type: 'log'; appId: string; line: string }
  | { type: 'prefs'; data: Prefs }
  | { type: 'event'; data: MainframeEvent }
  /** Neue KI-Texte, Vorfälle oder Hinweise: die ganze Statusübersicht noch mal. */
  | { type: 'status'; data: StatusReport }
  /** Etwas Neues in der Aktivität: die Seite holt sich die erste Seite neu. */
  | { type: 'activity' };

/** Bereiche der Aktivität (Filter-Chips). */
export const ACTIVITY_CATEGORIES = ['apps', 'minecraft', 'backups', 'devices', 'internet', 'services', 'logins'] as const;
export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];

/** Was genau passiert ist; bestimmt Symbol und Farbe. */
export type ActivityKind =
  | 'app-started' | 'app-stopped' | 'app-crashed' | 'app-restarted'
  | 'mc-join' | 'mc-leave'
  | 'backup'
  | 'device-new'
  | 'net-down' | 'net-up'
  | 'svc-down' | 'svc-up'
  | 'login-ok' | 'login-failed';

/** Ein Eintrag der Aktivität. */
export interface ActivityEntry {
  /** Eindeutig über alle Quellen, z. B. „svc:link:abc:1700000000000“. */
  id: string;
  at: number;
  category: ActivityCategory;
  kind: ActivityKind;
  /** Kurzer deutscher Satz. */
  text: string;
  /** Seite, auf der es dazu mehr gibt. */
  link: string | null;
}

export interface ActivityPage {
  entries: ActivityEntry[];
  /** Weiterblättern ab hier; null = Ende. */
  next: string | null;
}

export interface ApiError {
  code: string;
  message: string;
}

/** Eigener Link auf der Dienste-Seite (z. B. die Router-Oberfläche). */
export interface ServiceLink {
  id: string;
  name: string;
  /** http(s)://… oder tcp://host:port */
  url: string;
  createdAt: number;
}

/** Ein Dienst mit seinem Prüf-Stand. */
export interface ServiceStatus {
  id: string;
  name: string;
  url: string;
  kind: 'app' | 'link';
  /** null = noch nicht geprüft */
  up: boolean | null;
  ms: number | null;
  /** Warum der Dienst nicht funktioniert, z. B. "Antwortet mit Fehler 404"; null wenn er läuft oder unbekannt */
  reason: string | null;
  /** App ist gestoppt, wird dann nicht geprüft */
  stopped: boolean;
  /** Verfügbarkeit in Prozent, null = keine Prüfungen im Zeitraum */
  uptime24h: number | null;
  uptime7d: number | null;
  /** 48 Abschnitte über 24 Stunden, Anteil erfolgreicher Prüfungen 0 bis 1 */
  bars: (number | null)[];
}

/** Ein Gerät im Heimnetz. */
export interface DeviceInfo {
  mac: string;
  ip: string;
  hostname: string | null;
  vendor: string | null;
  /** Zufällige (private) MAC-Adresse, typisch für Handys und Tablets */
  randomMac: boolean;
  name: string;
  note: string;
  known: boolean;
  firstSeen: number;
  lastSeen: number;
  /** Beim letzten Scan gesehen */
  online: boolean;
}

export interface SpeedtestResult {
  at: number;
  downMbps: number;
  upMbps: number;
  pingMs: number;
}

export interface Outage {
  from: number;
  /** null = dauert noch an */
  to: number | null;
  minutes: number;
}

export interface InternetStatus {
  /** null = noch keine Probe */
  online: boolean | null;
  lastProbe: number | null;
  outages: Outage[];
  speedtests: SpeedtestResult[];
  running: boolean;
}

/** Ein Punkt der Statusübersicht: problem = rot, warn = gelb, info = grau (zählt nicht). */
export interface StatusItem {
  id: string;
  level: 'problem' | 'warn' | 'info';
  title: string;
  detail: string;
  /** Seite in Mainframe, auf der man es beheben kann */
  to: string | null;
  /** App-ID für die Diagnose oder "system"; null = keine Diagnose */
  diagnose: string | null;
  /** Woher der Eintrag kommt: feste Regel (Standard), Muster, Nacht-Spitze oder vorbeigegangener Vorfall */
  source?: 'rule' | 'pattern' | 'night' | 'incident';
  /** Text von der KI (✦), nur als reiner Text anzeigen; fehlt oder null = feste Texte zeigen */
  ai?: { title: string; detail: string } | null;
  /** Lässt sich wegklicken (POST /api/status/hints/:id/dismiss) */
  dismissible?: boolean;
}

/** Ein wirklich wichtiger Vorfall, den du noch nicht gesehen hast (Pop-up). */
export interface StatusIncident {
  id: number;
  kind: 'docker' | 'disk' | 'temperature' | 'adguard';
  title: string;
  detail: string;
  /** Text von der KI; null = festen Text zeigen. Das Pop-up wartet nie darauf. */
  ai: string | null;
  openedAt: number;
}

/** Einstellungen → KI, wie der Browser sie sieht. Der Schlüssel selbst kommt nie mit. */
export interface AiSettingsView {
  /** Wirksam an (Schalter an und Schlüssel gesetzt) */
  enabled: boolean;
  /** Dein Schalter; null = nie geschaltet (dann an, sobald ein Schlüssel da ist) */
  enabledSetting: boolean | null;
  model: string;
  sendLogs: boolean;
  /** null = ohne Grenze */
  dailyLimit: number | null;
  hasKey: boolean;
  usedToday: number;
  lastOkAt: number | null;
  lastError: string | null;
  lastErrorAt: number | null;
}

export interface StatusReport {
  level: 'ok' | 'warn' | 'problem';
  summary: string;
  items: StatusItem[];
  /** Kopfsatz von der KI, nur wenn etwas ansteht; sonst gilt summary */
  aiSummary?: string | null;
  /** Offene Vorfälle, die du noch nicht gesehen hast */
  incidents?: StatusIncident[];
}

/** Was ein Knopf in der Diagnose tun kann. */
export type DiagnoseAction = { kind: 'restart-app'; appId: string } | { kind: 'link'; to: string; label: string };

/** Ein Prüfschritt der Diagnose. ok: true = gut, false = Problem, null = übersprungen. */
export interface DiagnoseStep {
  id: string;
  label: string;
  ok: boolean | null;
  /** Ein Satz: was geprüft wurde und was dabei herauskam */
  detail: string;
  /** Ein Satz, wie man es behebt; null wenn ok oder übersprungen */
  fix: string | null;
  action: DiagnoseAction | null;
}

export interface DiagnoseReport {
  /** App-ID oder "system" */
  target: string;
  /** true, wenn kein Schritt ein Problem gefunden hat */
  ok: boolean;
  steps: DiagnoseStep[];
}

/** Was der Server-Monitor alle paar Sekunden holt (ohne Geheimnisse). */
export interface KioskSnapshot {
  host: { hostname: string; os: string; ip: string | null; version: string };
  stats: SystemStats | null;
  /** Last pro Kern in Prozent; leer, wenn unbekannt */
  perCore: number[];
  swap: { totalBytes: number; usedBytes: number } | null;
  tempMaxTodayC: number | null;
  internet: { online: boolean | null; ms: number | null };
  services: { up: number; total: number; down: { id: string; name: string; reason: string | null }[] };
  apps: InstalledApp[];
  /** false, wenn Docker nicht rechtzeitig geantwortet hat (apps ist dann leer, aber nicht „keine Apps“) */
  appsKnown: boolean;
  usage: AppUsage[];
  /** Neueste zuerst, höchstens 12 */
  events: MainframeEvent[];
  /** Letzte 10 Minuten, höchstens 60 Punkte */
  history: { cpu: number[]; rx: number[] };
  /** Zuletzt verschickte Statusübersicht (wird nicht pro Abfrage neu gebaut) */
  status: StatusReport | null;
  thresholds: { memory: number; disk: number; temperature: number };
  liveIntervalSec: number;
}

/** Fehlertext jeder App, solange Docker nicht antwortet. */
export const DOCKER_DOWN_MESSAGE = 'Docker läuft gerade nicht oder startet noch. Mainframe prüft das alle paar Sekunden von selbst.';

/** Zustand der Netzwerkfreigabe (Samba). Wird immer vom System gelesen, nicht aus der Datenbank. */
export interface ShareStatus {
  /** false am Windows-PC oder ohne Samba vom Setup-Skript. */
  available: boolean;
  reason?: 'not_server' | 'samba_missing';
  /** Freigabe eingetragen und smbd läuft. */
  enabled: boolean;
  diskMounted: boolean;
  path: string;
  user: string;
  /** z. B. \\192.168.1.23\Mainframe */
  unc: string | null;
  freeBytes: number | null;
  totalBytes: number | null;
}

/** Minecraft-Server (Teil 5): was der Minecraft-Tab anzeigt. */
export interface MinecraftInfo {
  /** "<LAN-IP>:<Port>" im Heimnetz; null, wenn keine Adresse gefunden wurde. */
  address: string | null;
  port: number;
  serverType: 'PAPER' | 'FABRIC';
  version: string;
  memory: string;
  perfMods: boolean;
  /** Spar-Mods, die es für diese Version (noch) nicht gibt. */
  skippedMods: string[];
  /** Ordner für eigene .jar-Dateien: Fabric "mods", Paper "plugins". */
  modDir: 'mods' | 'plugins';
}

export interface MinecraftMod {
  name: string;
  size: number;
}

/** Wake-on-LAN und Strom (Teil 4). wol ist null am Windows-PC oder ohne Netzwerkkarte. */
export interface PowerInfo {
  available: boolean;
  wol: { iface: string; mac: string; broadcast: string; supported: boolean; enabled: boolean } | null;
}

export interface MinecraftStatus {
  online: number | null;
  max: number | null;
  tps: number | null;
  startedAt: string | null;
  /** Eigenschaften oder Icon wurden geändert und wirken erst nach einem Neustart. */
  restartNeeded: boolean;
}

export interface MinecraftWorld {
  name: string;
  size: number;
  /** Name aus level.dat, so heißt die Welt im Spiel. */
  label?: string | null;
}

export interface MinecraftWorlds {
  current: MinecraftWorld | null;
  old: MinecraftWorld[];
  seed: string;
}

export interface MinecraftPlayer {
  name: string;
  uuid: string;
  online: boolean;
  op: boolean;
  whitelisted: boolean;
  banned: boolean;
  /** Letztes Speichern der Spielerdaten (meist beim Verlassen), ISO-Zeit. */
  lastSeen: string | null;
}

export interface MinecraftPlayers {
  /** false: Server aus, „online“ und Aktionen sind dann nicht verfügbar. */
  running: boolean;
  whitelistOn: boolean;
  players: MinecraftPlayer[];
}

/** Badge wie [Admin], im Spiel ein Team mit Präfix. */
export interface MinecraftBadge {
  id: string;
  /** Text in der Klammer, bis 16 Zeichen. */
  label: string;
  /** Farbcode 0–9/a–f wie in der Beschreibung. */
  color: string;
  bold: boolean;
  /** Auch den Spielernamen in der Badge-Farbe zeigen. */
  colorName: boolean;
}

export interface MinecraftBadges {
  badges: MinecraftBadge[];
  /** UUID (klein) → Badge-ID und zuletzt bekannter Name. */
  players: Record<string, { badge: string; name: string }>;
}

export interface MinecraftLeaderboardEntry {
  name: string;
  uuid: string;
  stats: MinecraftPlayerStats;
}

/** Ein Erfolg aus dem Spiel. kind wie im Spiel: task und goal grün, challenge lila. */
export interface MinecraftAdvancement {
  at: number;
  player: string;
  uuid: string;
  title: string;
  kind: 'task' | 'goal' | 'challenge';
}

/** Wartungsmodus: nur Admins und Whitelist kommen rein. */
export interface MinecraftMaintenance {
  on: boolean;
  since: number | null;
  message: string;
  /** Die Beschreibung in der Serverliste wechselt erst nach einem Neustart. */
  restartNeeded: boolean;
}

export interface MinecraftLeaderboard {
  players: MinecraftLeaderboardEntry[];
  /** Stand von vor etwa einer Woche (für die Aufsteiger); null, solange es noch keinen gibt. */
  baseline: { day: string; stats: Record<string, MinecraftPlayerStats> } | null;
}

export interface MinecraftFileEntry {
  name: string;
  /** link: wird angezeigt, aber nicht geöffnet. */
  type: 'dir' | 'file' | 'link';
  size: number | null;
  modified: string;
}

export interface MinecraftBackup {
  /** Dateiname im Backup-Ordner. */
  name: string;
  world: string;
  kind: 'manuell' | 'auto';
  /** Zeitpunkt aus dem Dateinamen, ISO. */
  at: string;
  bytes: number;
}

export interface MinecraftSchedules {
  backup: { enabled: boolean; time: string; keep: number };
  restart: { enabled: boolean; time: string };
}

/** Geplante Chat-Nachricht. everyMin: 15, 30, 60, 120 oder 240. */
export interface MinecraftBroadcast {
  id: string;
  text: string;
  everyMin: number;
  enabled: boolean;
}

/** Ein Messpunkt im Verlauf. null: nicht gemessen (Server aus oder keine Antwort). */
export interface MinecraftHistoryPoint {
  at: number;
  players: number | null;
  tps: number | null;
  memMb: number | null;
}

export interface MinecraftHistory {
  points: MinecraftHistoryPoint[];
  /** RAM, den der Server bekommt (aus den Einstellungen), in MB. */
  memLimitMb: number | null;
}

/** Letzter Absturz, in einfachen Worten erklärt. */
export interface MinecraftCrash {
  /** Name des Absturzberichts oder „log:…“ für einen Fehler beim Starten. */
  id: string;
  at: string;
  title: string;
  detail: string;
  fix: string;
  /** Mod, den der Bericht klar nennt; sonst null. */
  mod: string | null;
  source: 'crash-report' | 'log';
  /** Absturzbericht relativ zum Serverordner (für den Dateibrowser). */
  file: string | null;
  /** Wie viele Absturzberichte in den letzten 24 Stunden. */
  recent: number;
}

export interface MinecraftBackups {
  /** false: Festplatte nicht eingebunden. */
  diskMounted: boolean;
  /** Ordner, wie er auf dem PC im Netzlaufwerk heißt. */
  folder: string;
  freeBytes: number | null;
  backups: MinecraftBackup[];
  busy: boolean;
  schedules: MinecraftSchedules;
  /** Letzter Lauf der Zeitpläne, Tag (YYYY-MM-DD). */
  lastRun: { backup?: string; restart?: string };
  /** Letzter Fehler beim automatischen Backup. */
  lastError: string | null;
  /** Größe der Festplatte. null: unbekannt oder nicht eingebunden. */
  totalBytes: number | null;
  /** Nächstes geplantes Backup, ISO. null: Zeitplan aus. */
  nextBackupAt: string | null;
  /** Die letzten 14 Tage, ältester zuerst. */
  days: MinecraftBackupDay[];
}

/** Ein Tag im Backup-Streifen. */
export interface MinecraftBackupDay {
  /** YYYY-MM-DD in der Zeitzone des Servers. */
  day: string;
  state: 'ok' | 'failed' | 'none';
}

export interface MinecraftPlayerStats {
  playTimeSeconds: number;
  deaths: number;
  mobKills: number;
  playerKills: number;
  jumps: number;
  distanceKm: number;
  blocksMined: number;
}

export type MinecraftPlayerAction =
  | 'op' | 'deop' | 'whitelist-add' | 'whitelist-remove' | 'kick' | 'ban' | 'pardon' | 'ban-ip'
  | 'survival' | 'creative' | 'adventure' | 'spectator' | 'heal' | 'feed' | 'message'
  | 'lightning' | 'creeper' | 'ghast' | 'levitate' | 'tp';

export type MinecraftGameMode = 'survival' | 'creative' | 'adventure' | 'spectator';

/** Gesundheit & Co.: live per RCON, wenn online, sonst aus der Spielerdatei (Stand beim letzten Speichern). */
export interface MinecraftPlayerVitals {
  live: boolean;
  /** 0 bis 20 (halbe Herzen) */
  health: number | null;
  /** 0 bis 20 */
  food: number | null;
  saturation: number | null;
  xpLevel: number | null;
  /** 0 bis 1, Fortschritt zum nächsten Level */
  xpProgress: number | null;
  gameMode: MinecraftGameMode | null;
  dimension: string | null;
}

export interface MinecraftChatLine {
  /** ISO-Zeit, wenn das Datum bekannt ist */
  at: string | null;
  text: string;
}

export interface MinecraftBannedIp {
  ip: string;
  created: string | null;
  reason: string | null;
}

/** Ein Tunnel bei playit.gg, so wie Mainframe ihn zeigt. */
export interface PlayitTunnel {
  id: string;
  name: string | null;
  /** Adresse für Freunde, z. B. „wort.gl.joinmc.link“ oder „host:12345“. */
  address: string;
  minecraft: boolean;
  local: string;
  /** Zeigt auf den Minecraft-Port dieses Servers. */
  pointsHere: boolean;
  disabled: boolean;
}

export interface PlayitInfo {
  installed: boolean;
  state: AppState | null;
  /** Fehler beim Fragen bei playit.gg (Schlüssel ungültig, offline …). */
  error: string | null;
  tunnels: PlayitTunnel[];
  /** Tunnel, die playit.gg noch anlegt. */
  pending: number;
  gamePort: number;
}

export interface DiscordInfo {
  enabled: boolean;
  guildId: string;
  statusChannelId: string;
  chatChannelId: string;
  /** Name in der Statuskarte; leer = „Minecraft-Server“. */
  serverName: string;
  /** Adresse für Freunde; leer = noch keine. Steht in /adresse und der Adress-Karte. */
  address: string;
  /** Kanal je Info-Karte: Kanal-ID, „off“ = keine Karte, fehlt = automatisch nach Kanalname. */
  cards: Partial<Record<DiscordCardKey, string>>;
  /** Regeln, eine pro Zeile; leer = Standardregeln. */
  rules: string;
  /** Darf /start in Discord den Minecraft-Server starten? */
  allowStart: boolean;
  /** Textkanäle, die der Bot sieht; null = nicht verbunden. */
  channels: { id: string; name: string }[] | null;
  /** Wohin jede Info-Karte gerade geht; null = keine. */
  cardChannels: Record<DiscordCardKey, string | null>;
  events: DiscordEvents;
  /** Hinweise der verbundenen Brücke, z. B. fehlende Rechte für eine Info-Karte. */
  warnings: string[];
  /** Der Token selbst verlässt den Server nie. */
  hasToken: boolean;
  /** off = ausgeschaltet, incomplete = es fehlt etwas, error = Verbindung ging nicht. */
  state: 'off' | 'incomplete' | 'starting' | 'connected' | 'error';
  error: string | null;
}

export type DiscordCardKey = 'willkommen' | 'regeln' | 'updates' | 'befehle' | 'adresse' | 'screenshots' | 'bestenliste' | 'systemstatus' | 'livewerte' | 'meldungen' | 'protokoll';

export interface DiscordEvents {
  chat: boolean;
  discordToGame: boolean;
  join: boolean;
  leave: boolean;
  death: boolean;
  advancement: boolean;
  startStop: boolean;
}

/** Eintrag im Dateibrowser (Seite „Dateien“). */
export interface FileEntry {
  name: string;
  /** link: wird angezeigt, aber nie geöffnet. */
  type: 'dir' | 'file' | 'link';
  size: number | null;
  modified: string;
  /** Geschützter Ordner auf der Platte: nur ansehen und herunterladen. */
  readOnly: boolean;
}

export interface TrashItem {
  id: string;
  name: string;
  /** Alter Pfad relativ zum Stammordner. */
  from: string;
  deletedAt: string;
  type: 'dir' | 'file' | 'link';
  size: number | null;
}

export interface FilesUsage {
  mounted: boolean;
  totalBytes: number | null;
  freeBytes: number | null;
  usedBytes: number | null;
  /** Ordner oben auf der Platte, größte zuerst. */
  folders: { name: string; bytes: number; readOnly: boolean }[];
  /** Die Aufteilung wird gerade (neu) berechnet. */
  computing: boolean;
  computedAt: string | null;
}
