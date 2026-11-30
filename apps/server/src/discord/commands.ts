import type { ServiceStatus, SystemStats } from '@mainframe/shared';
import { feedIntroCard, liveCard, systemStatusCard } from './mainframe-cards.ts';
/** Slash-Befehle und Info-Karten: was es gibt und wie die Antworten aussehen. Kein Discord-Code, nur Daten. */
import type { MinecraftPlayerStats } from '@mainframe/shared';
import { COLOR_OFFLINE, COLOR_ONLINE, headUrl } from './embeds.ts';
import { CARD_KEYS, type CardKey } from './settings.ts';

export interface Embed {
  color?: number;
  title?: string;
  description?: string;
  author?: { name: string; icon_url?: string };
  fields?: { name: string; value: string; inline?: boolean }[];
  thumbnail?: { url: string };
  footer?: { text: string; icon_url?: string };
}

export interface CommandCall {
  name: string;
  /** Nur Text-Optionen; schon auf Länge gekürzt. */
  options: Record<string, string | undefined>;
  /** Discord-Name dessen, der den Befehl geschickt hat (nur fürs Protokoll). */
  user?: string;
  /** Discord-ID dessen, der den Befehl geschickt hat (für /bescheid). */
  userId?: string;
}

export const COLOR_ERROR = 0xf06a6a;
const NL = '\n';

const STRING = 3;
const playerOption = (required: boolean) => ({
  type: STRING, name: 'spieler', description: 'Minecraft-Name', required, autocomplete: true, max_length: 16,
});

export const TOP_CATEGORIES = [
  { value: 'spielzeit', label: 'Spielzeit' },
  { value: 'tode', label: 'Tode' },
  { value: 'kills', label: 'Mob-Kills' },
  { value: 'abgebaut', label: 'Abgebaute Blöcke' },
  { value: 'distanz', label: 'Strecke' },
  { value: 'spruenge', label: 'Sprünge' },
] as const;
export type TopCategory = (typeof TOP_CATEGORIES)[number]['value'];

/** Was die Befehle in Discord heißen. Wird pro Server angemeldet (sofort sichtbar). */
export const COMMAND_DEFS = [
  { name: 'status', description: 'Läuft der Server gerade?' },
  { name: 'online', description: 'Wer gerade spielt' },
  { name: 'spielzeit', description: 'Wie lange jemand schon gespielt hat', options: [playerOption(true)] },
  { name: 'stats', description: 'Statistik eines Spielers', options: [playerOption(true)] },
  {
    name: 'top', description: 'Bestenliste',
    options: [{ type: STRING, name: 'was', description: 'Wonach sortiert wird', required: false, choices: TOP_CATEGORIES.map((c) => ({ name: c.label, value: c.value })) }],
  },
  { name: 'bescheid', description: 'Schreibt dir, wenn jemand online kommt (nochmal: aus)', options: [playerOption(false)] },
  { name: 'adresse', description: 'So kommst du auf den Server' },
  { name: 'start', description: 'Startet den Minecraft-Server, wenn er aus ist' },
  { name: 'version', description: 'Welche Minecraft-Version der Server hat' },
  { name: 'hilfe', description: 'Alle Befehle auf einen Blick' },
];

/** Kurzbeschreibung je Befehl für /hilfe und die Befehle-Karte. */
const HELP: [string, string][] = [
  ['/status', 'Läuft der Server, wie viele sind drauf?'],
  ['/online', 'Wer gerade spielt'],
  ['/spielzeit <Name>', 'Wie lange jemand schon gespielt hat'],
  ['/stats <Name>', 'Spielzeit, Tode, Kills, Strecke und mehr'],
  ['/top', 'Bestenliste: Spielzeit, Tode, Kills, Blöcke, Strecke, Sprünge'],
  ['/bescheid <Name>', 'Ich schreib dir, wenn jemand online kommt'],
  ['/adresse', 'Adresse und Version zum Beitreten'],
  ['/start', 'Startet den Server, wenn er aus ist'],
  ['/version', 'Minecraft-Version des Servers'],
  ['/hilfe', 'Diese Liste'],
];

const cut = (text: string, limit: number) => (text.length <= limit ? text : text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '') + '…');
const de = (n: number) => n.toLocaleString('de-DE');

/** 3725 → „1 h 2 min“, 200000 → „2 T 7 h“. */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return h > 0 ? `${d} T ${h} h` : `${d} T`;
  if (h > 0) return m > 0 ? `${h} h ${m} min` : `${h} h`;
  return `${m} min`;
}

export const errorEmbed = (text: string): Embed => ({ color: COLOR_ERROR, description: `⚠️ ${cut(text, 400)}` });

/** Antwort auf /bescheid. Nur der, der fragt, sieht sie. */
export function watchEmbed(r: { kind: 'added' | 'removed' | 'full'; player: string } | { kind: 'list'; players: string[] }): Embed {
  // Unterstriche in Namen sonst als Kursiv gelesen.
  const md = (n: string) => n.replace(/_/g, '\\_');
  switch (r.kind) {
    case 'added':
      return { color: COLOR_ONLINE, description: `🔔 Ich schreib dir, wenn **${md(r.player)}** online kommt. Nochmal \`/bescheid ${r.player}\` schaltet es aus.` };
    case 'removed':
      return { color: COLOR_OFFLINE, description: `🔕 Bei **${md(r.player)}** sag ich dir nicht mehr Bescheid.` };
    case 'full':
      return errorEmbed('Mehr geht nicht. Schalte erst jemanden mit /bescheid <Name> aus.');
    default:
      return r.players.length
        ? { color: COLOR_ONLINE, title: '🔔 Du bekommst Bescheid bei', description: r.players.map((p) => `• ${md(p)}`).join(NL), footer: { text: 'Mit /bescheid <Name> schaltest du jemanden an oder aus.' } }
        : { color: COLOR_OFFLINE, description: 'Noch bei niemandem. Mit `/bescheid <Name>` schreib ich dir, wenn die Person online kommt.' };
  }
}

/** Direktnachricht, wenn ein Spieler online kommt. */
export function joinDmEmbed(player: string, uuid: string | undefined, serverName: string): Embed {
  return {
    color: COLOR_ONLINE,
    author: { name: cut(`${player} ist jetzt online`, 256), icon_url: headUrl(player, uuid) },
    description: cut(`Auf ${serverName.trim() || 'dem Minecraft-Server'}. Mit \`/bescheid ${player}\` im Discord schaltest du das aus.`, 400),
  };
}

export type StartResult = 'disabled' | 'missing' | 'running' | 'busy' | 'started' | 'failed';

/** Antwort auf /start. */
export function startEmbed(r: StartResult): Embed {
  switch (r) {
    case 'disabled':
      return { color: COLOR_OFFLINE, description: '🔒 Starten über Discord hat der Besitzer in Mainframe ausgeschaltet.' };
    case 'missing':
      return errorEmbed('Auf diesem Mainframe ist kein Minecraft-Server eingerichtet.');
    case 'running':
      return { color: COLOR_ONLINE, description: '🟢 Der Server läuft schon. Viel Spaß!' };
    case 'busy':
      return { color: COLOR_OFFLINE, description: '⏳ Der Server startet gerade schon. Gleich geht es los.' };
    case 'started':
      return { color: COLOR_ONLINE, title: '🚀 Server startet', description: 'Das dauert etwa eine Minute. Sobald er läuft, steht es im Status-Kanal.' };
    default:
      return errorEmbed('Der Server ließ sich gerade nicht starten. Versuch es gleich nochmal.');
  }
}

export function helpEmbed(): Embed {
  return {
    color: COLOR_ONLINE,
    title: '🤖 Befehle',
    description: HELP.map(([cmd, what]) => `\`${cmd}\` · ${what}`).join(NL),
    footer: { text: 'Tippe / in einem Kanal und wähl den Befehl aus.' },
  };
}

export interface ServerFacts {
  online: boolean;
  version?: string;
  serverType?: string;
  address?: string;
  /** Heimserver selbst, für Systemstatus und Live-Werte. */
  system?: { stats: SystemStats | null; services: ServiceStatus[]; mc: { players: number | null; tps: number | null } | null; now?: number };
  /** Statistik aller Spieler, für die Bestenliste. */
  top?: { name: string; stats: MinecraftPlayerStats }[];
}

const versionText = (f: ServerFacts) => (f.version ? `${f.version} (Java Edition${f.serverType ? ` · ${f.serverType}` : ''})` : 'unbekannt');

export function addressEmbed(f: ServerFacts): Embed {
  const steps = [
    '1. Minecraft (Java Edition) starten',
    '2. **Multiplayer** › **Server hinzufügen**',
    '3. Adresse einfügen und beitreten',
  ].join(NL);
  return {
    color: COLOR_ONLINE,
    title: '🌐 So kommst du auf den Server',
    description: f.address ? `\`\`\`${NL}${f.address}${NL}\`\`\`${NL}${steps}` : 'Die Adresse kommt bald. Frag solange den Besitzer.',
    fields: [
      { name: '🏷️ Version', value: cut(versionText(f), 100), inline: true },
      { name: '📡 Gerade', value: f.online ? '🟢 online' : '⚫ offline', inline: true },
    ],
  };
}

export function versionEmbed(f: ServerFacts): Embed {
  return { color: COLOR_ONLINE, title: '🏷️ Version', description: cut(versionText(f), 200) };
}

export function onlineEmbed(online: boolean, names: string[], max: number): Embed {
  if (!online) return { color: COLOR_OFFLINE, title: '⚫ Server ist offline', description: 'Gerade spielt niemand.' };
  return {
    color: COLOR_ONLINE,
    title: `🎮 ${names.length} / ${max} online`,
    description: names.length ? cut(names.map((n) => `• ${n}`).join(NL), 3000) : 'Gerade spielt niemand.',
  };
}

export interface PlayerView {
  name: string;
  uuid: string;
  online: boolean;
  lastSeen: string | null;
  stats: MinecraftPlayerStats;
}

const seen = (p: PlayerView) => {
  if (p.online) return '🟢 gerade online';
  const at = p.lastSeen ? Date.parse(p.lastSeen) : NaN;
  return Number.isFinite(at) ? `zuletzt da <t:${Math.floor(at / 1000)}:R>` : 'gerade offline';
};

export function playtimeEmbed(p: PlayerView): Embed {
  return {
    color: COLOR_ONLINE,
    author: { name: p.name, icon_url: headUrl(p.name, p.uuid) },
    title: `⏱️ ${formatDuration(p.stats.playTimeSeconds)} gespielt`,
    description: seen(p),
  };
}

export function statsEmbed(p: PlayerView): Embed {
  const s = p.stats;
  return {
    color: COLOR_ONLINE,
    author: { name: `Statistik · ${p.name}`, icon_url: headUrl(p.name, p.uuid) },
    description: seen(p),
    thumbnail: { url: `https://mc-heads.net/body/${p.uuid.replace(/-/g, '')}/120` },
    fields: [
      { name: '⏱️ Spielzeit', value: formatDuration(s.playTimeSeconds), inline: true },
      { name: '💀 Tode', value: de(s.deaths), inline: true },
      { name: '⚔️ Mob-Kills', value: de(s.mobKills), inline: true },
      { name: '🗡️ Spieler-Kills', value: de(s.playerKills), inline: true },
      { name: '⛏️ Abgebaut', value: de(s.blocksMined), inline: true },
      { name: '🧭 Strecke', value: `${de(s.distanceKm)} km`, inline: true },
      { name: '🦘 Sprünge', value: de(s.jumps), inline: true },
    ],
  };
}

const TOP_VALUE: Record<TopCategory, (s: MinecraftPlayerStats) => number> = {
  spielzeit: (s) => s.playTimeSeconds,
  tode: (s) => s.deaths,
  kills: (s) => s.mobKills,
  abgebaut: (s) => s.blocksMined,
  distanz: (s) => s.distanceKm,
  spruenge: (s) => s.jumps,
};
const TOP_FORMAT: Record<TopCategory, (n: number) => string> = {
  spielzeit: formatDuration, tode: de, kills: de, abgebaut: de, distanz: (n) => `${de(n)} km`, spruenge: de,
};
const MEDAL = ['🥇', '🥈', '🥉'];

export const isTopCategory = (v: unknown): v is TopCategory => TOP_CATEGORIES.some((c) => c.value === v);

export function topEmbed(category: TopCategory, players: { name: string; stats: MinecraftPlayerStats }[]): Embed {
  const label = TOP_CATEGORIES.find((c) => c.value === category)!.label;
  const value = TOP_VALUE[category];
  const ranked = players.filter((p) => value(p.stats) > 0).sort((a, b) => value(b.stats) - value(a.stats) || a.name.localeCompare(b.name)).slice(0, 10);
  return {
    color: COLOR_ONLINE,
    title: `🏆 Bestenliste · ${label}`,
    description: ranked.length
      ? ranked.map((p, i) => `${MEDAL[i] ?? `\`${String(i + 1).padStart(2, ' ')}.\``} **${p.name}** · ${TOP_FORMAT[category](value(p.stats))}`).join(NL)
      : 'Noch keine Werte.',
  };
}

/** Info-Karten: je Kanal eine angeheftete Nachricht, die erklärt, wofür er da ist. */
export type InfoKey = 'status' | 'chat' | CardKey;

export interface InfoCard {
  /** Fester Schlüssel; steht in der Fußzeile, daran erkennt die Brücke ihre Karte wieder. */
  key: InfoKey;
  channelId: string;
  embed: Embed;
}

export interface Channel { id: string; name: string }

export const INFO_FOOTER = 'Mainframe · Info';
export const infoFooter = (key: InfoKey) => `${INFO_FOOTER} · ${key}`;

export const DEFAULT_RULES = [
  'Sei freundlich zu allen.',
  'Kein Griefing: mach nichts kaputt, was dir nicht gehört.',
  'Keine Cheats, Hacks oder X-Ray.',
  'Kein Spam, keine Werbung.',
  'Hör auf die Admins.',
];

/** Wofür ein Kanal da ist, in einer Zeile (für die Willkommen-Karte). */
const PURPOSE: Record<InfoKey, string> = {
  regeln: 'Die Regeln, bitte kurz lesen',
  systemstatus: 'Läuft der Heimserver, welche Dienste gehen?',
  livewerte: 'Auslastung des Heimservers, jede Minute neu',
  meldungen: 'Warnungen, wenn etwas nicht stimmt',
  protokoll: 'Was Mainframe gerade tut',
  updates: 'Neuigkeiten zum Server',
  adresse: 'Adresse und wie du beitrittst',
  status: 'Läuft der Server gerade, wer ist online?',
  chat: 'Chat mit allen im Spiel',
  befehle: 'Befehle für den Bot, z. B. /stats',
  willkommen: 'Hier bist du gerade',
  screenshots: 'Zeig deine besten Bilder aus dem Spiel',
  bestenliste: 'Wer am längsten spielt und am meisten abbaut',
};

// Woran der Bot einen Kanal erkennt, wenn keiner fest eingestellt ist. Verglichen wird ohne Emojis und Zeichen.
const KEYWORDS: Record<CardKey, string[]> = {
  willkommen: ['willkommen', 'welcome', 'begruessung', 'begrüßung'],
  regeln: ['regeln', 'regelwerk', 'rules'],
  updates: ['updates', 'update', 'news', 'neuigkeiten', 'ankuendigungen', 'ankündigungen', 'announcements'],
  befehle: ['befehle', 'commands', 'botbefehle', 'botcommands'],
  adresse: ['serveradresse', 'adresse', 'address', 'serverip', 'ip'],
  screenshots: ['screenshots', 'screenshot', 'bilder', 'fotos', 'clips', 'media', 'medien'],
  bestenliste: ['bestenliste', 'leaderboard', 'rangliste', 'ranking', 'highscore', 'highscores', 'top'],
  systemstatus: ['systemstatus', 'system', 'mainframe', 'heimserver'],
  livewerte: ['livewerte', 'live', 'auslastung', 'monitor', 'werte'],
  meldungen: ['meldungen', 'meldung', 'warnungen', 'alerts', 'alarm', 'alarme'],
  protokoll: ['protokoll', 'log', 'logs', 'logbuch'],
};
// Ganze Wörter vergleichen („new-seeds“ ist nicht „news“), dazu der ganze Name ohne Zeichen („server-adresse“ = „serveradresse“).
// NFKC macht aus Zierschrift normale Buchstaben: „𝗪𝗜𝗟𝗟𝗞𝗢𝗠𝗠𝗘𝗡“ wird „WILLKOMMEN“.
export const words = (name: string) => {
  const parts = name.normalize('NFKC').toLowerCase().split(/[^a-z0-9äöüß]+/).filter(Boolean);
  return new Set([...parts, parts.join('')]);
};

/** Kanal je Karte: fest eingestellt, aus (null) oder automatisch nach Name. Status- und Chat-Kanal werden nie automatisch genommen. */
export function resolveCardChannels(
  chosen: Partial<Record<CardKey, string>>,
  channels: Channel[] | null,
  taken: string[],
): Record<CardKey, string | null> {
  const out = {} as Record<CardKey, string | null>;
  for (const key of CARD_KEYS) {
    const v = chosen[key];
    if (v === 'off') { out[key] = null; continue; }
    // Fest eingestellt: gilt, solange der Kanal existiert (ohne Kanalliste nicht prüfbar, dann trotzdem).
    if (v && (!channels || channels.some((c) => c.id === v))) { out[key] = v; continue; }
    const wanted = KEYWORDS[key];
    const hit = channels?.find((c) => !taken.includes(c.id) && wanted.some((w) => words(c.name).has(w)));
    out[key] = hit?.id ?? null;
  }
  return out;
}

export function chatCard(): Embed {
  return {
    color: COLOR_ONLINE,
    title: '💬 Minecraft-Chat',
    description: [
      'Hier landet der Chat vom Server, mit Kopf und Name der Spieler.',
      'Was du hier schreibst, sehen alle im Spiel mit **[Discord]** davor.',
      'Beitritte, Tode und Fortschritte stehen auch hier.',
    ].join(NL),
  };
}

export function statusCard(): Embed {
  return {
    color: COLOR_ONLINE,
    title: '📡 Server-Status',
    description: [
      'Die angeheftete Statuskarte zeigt live, ob der Server läuft, wer online ist und welche Version er hat.',
      'Sie aktualisiert sich von selbst, du musst nichts tun.',
    ].join(NL),
  };
}

export function updatesCard(): Embed {
  return {
    color: COLOR_ONLINE,
    title: '📢 Updates',
    description: [
      'Hier stehen Neuigkeiten zum Server: neue Versionen, Wartung, Events und Änderungen.',
      'Tipp: Benachrichtigungen für diesen Kanal anlassen, dann verpasst du nichts.',
    ].join(NL),
  };
}

export function rulesCard(rules: string): Embed {
  const lines = rules.split(NL).map((l) => l.trim()).filter(Boolean);
  const list = (lines.length ? lines : DEFAULT_RULES).map((l, i) => `**${i + 1}.** ${cut(l, 200)}`);
  return {
    color: COLOR_ONLINE,
    title: '📜 Regeln',
    description: cut([...list, '', 'Wer sich nicht daran hält, kann vom Server fliegen.'].join(NL), 3500),
  };
}

/** Bestenliste als Karte: die Top 5 in drei Kategorien. Ändert sich nur, wenn sich die Werte ändern. */
const CARD_TOP: TopCategory[] = ['spielzeit', 'abgebaut', 'kills'];
export function leaderboardCard(players: { name: string; stats: MinecraftPlayerStats }[]): Embed {
  const fields = CARD_TOP.map((cat) => {
    const value = TOP_VALUE[cat];
    const ranked = players.filter((p) => value(p.stats) > 0).sort((a, b) => value(b.stats) - value(a.stats) || a.name.localeCompare(b.name)).slice(0, 5);
    return {
      name: TOP_CATEGORIES.find((c) => c.value === cat)!.label,
      value: ranked.length ? ranked.map((p, i) => `${MEDAL[i] ?? `${i + 1}.`} ${p.name} · ${TOP_FORMAT[cat](value(p.stats))}`).join(NL) : 'Noch keine Werte.',
      inline: true,
    };
  });
  return {
    color: COLOR_ONLINE,
    title: '🏆 Bestenliste',
    description: 'Wird aktualisiert, sobald jemand den Server verlässt. Mehr mit `/top`.',
    fields,
  };
}

export function screenshotsCard(): Embed {
  return {
    color: COLOR_ONLINE,
    title: '📸 Screenshots',
    description: [
      'Zeig hier deine schönsten Bauten, Funde und lustigsten Momente aus dem Spiel.',
      'In Minecraft machst du mit **F2** einen Screenshot. Die Bilder liegen im Ordner `screenshots` deines Spiels.',
      'Bitte nur eigene Bilder, und schreib kurz dazu, was man sieht.',
    ].join(NL),
  };
}

export function welcomeCard(serverName: string, address: string | undefined, where: Partial<Record<InfoKey, string | null>>): Embed {
  const name = cut(serverName.trim() || 'unserem Minecraft-Server', 100);
  const order: InfoKey[] = ['regeln', 'adresse', 'status', 'chat', 'befehle', 'updates', 'screenshots'];
  const lines = order.flatMap((k) => (where[k] ? [`<#${where[k]}> · ${PURPOSE[k]}`] : []));
  return {
    color: COLOR_ONLINE,
    title: `👋 Willkommen auf ${name}!`,
    description: ['Schön, dass du da bist. Hier findest du alles:', '', ...lines].join(NL),
    ...(address ? { fields: [{ name: '🌐 Adresse', value: `\`${address}\``, inline: false }] } : {}),
  };
}

export interface CardInput {
  statusChannelId: string;
  chatChannelId: string;
  serverName: string;
  rules: string;
  cards: Partial<Record<CardKey, string>>;
}

export function infoCards(s: CardInput, facts: ServerFacts, channels: Channel[] | null): InfoCard[] {
  const where = resolveCardChannels(s.cards, channels, [s.statusChannelId, s.chatChannelId]);
  const all: Record<InfoKey, string | null> = { status: s.statusChannelId || null, chat: s.chatChannelId || null, ...where };
  const cards: InfoCard[] = [];
  const add = (key: InfoKey, embed: Embed) => { const id = all[key]; if (id) cards.push({ key, channelId: id, embed }); };
  add('willkommen', welcomeCard(s.serverName, facts.address, all));
  add('regeln', rulesCard(s.rules));
  add('status', statusCard());
  add('chat', chatCard());
  add('befehle', helpEmbed());
  // Ohne „Gerade online“: die Karte soll sich nicht bei jedem Start und Stopp ändern.
  const a = addressEmbed(facts);
  add('adresse', { ...a, fields: a.fields?.filter((f) => !f.name.includes('Gerade')) });
  add('updates', updatesCard());
  add('screenshots', screenshotsCard());
  add('bestenliste', leaderboardCard(facts.top ?? []));
  const sys = facts.system;
  add('systemstatus', systemStatusCard(sys?.stats ?? null, sys?.services ?? [], sys?.now));
  add('livewerte', liveCard(sys?.stats ?? null, sys?.mc ?? null, sys?.now));
  add('meldungen', feedIntroCard('meldungen'));
  add('protokoll', feedIntroCard('protokoll'));
  return cards.map((c) => ({ ...c, embed: { ...c.embed, footer: { text: infoFooter(c.key) } } }));
}
