/** Wie die Nachrichten in Discord aussehen: Statuskarte und kurze Ereignis-Zeilen. */

export interface StatusView {
  online: boolean;
  players: number;
  max: number;
  names: string[];
  version?: string;
  serverName?: string;
  /** Beschreibung (MOTD) schon als ANSI-Text für einen ```ansi-Block. */
  motdAnsi?: string;
  serverType?: string;
  /** Unix-Millisekunden; Discord zeigt daraus „vor 2 Stunden“ und zählt selbst weiter. */
  startedAt?: number | null;
  lastOnline?: number | null;
  hasIcon?: boolean;
}

export type EventKind = 'join' | 'leave' | 'death' | 'advancement' | 'start' | 'stop';

// Mainframe-Orange (wie das Profilbild), Graubraun für aus.
export const COLOR_ONLINE = 0xf4873a;
export const COLOR_OFFLINE = 0x5d5651;
const EVENT_COLOR: Record<EventKind, number> = {
  join: 0x4cc77a, leave: 0x80848e, death: 0xf06a6a, advancement: 0xe6b03c, start: COLOR_ONLINE, stop: COLOR_OFFLINE,
};
const EVENT_EMOJI: Partial<Record<EventKind, string>> = { death: '💀 ', advancement: '🏆 ', start: '🟢 ', stop: '⚫ ' };

export const ICON_NAME = 'server-icon.png';

const cut = (text: string, limit: number) => {
  if (text.length <= limit) return text;
  return text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '') + '…';
};
const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ');
const discordTime = (ms: number) => `<t:${Math.floor(ms / 1000)}:R>`;

const ANSI_CODE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const visibleText = (line: string) => line.replace(ANSI_CODE, '');
const visibleLength = (line: string) => [...visibleText(line)].length;
/** Leerzeichen am Zeilenanfang weg, Farbcodes dazwischen bleiben. */
const trimLineStart = (line: string) => {
  let out = '';
  let rest = line;
  for (;;) {
    const m = /^(\x1b\[[0-9;]*m| )/.exec(rest);
    if (!m) return out + rest;
    if (m[0] !== ' ') out += m[0];
    rest = rest.slice(m[0].length);
  }
};

/**
 * Beschreibung (ANSI) für den Monospace-Block in Discord ausrichten.
 * Minecraft zentriert nicht selbst: man setzt Leerzeichen davor, passend zur schmalen Spielschrift.
 * In Discord sind die viel breiter, die Zeilen rutschen nach rechts. Darum: Fängt in Minecraft eine Zeile
 * mit mindestens zwei Leerzeichen an, wird hier neu auf die längste Zeile zentriert. Sonst linksbündig.
 */
export function alignMotd(ansi: string): string {
  const raw = ansi.split('\n').filter((l) => visibleText(l).trim() !== '');
  const centered = raw.some((l) => /^ {2}/.test(visibleText(l)));
  const lines = raw.map((l) => trimLineStart(l).trimEnd());
  if (!centered) return lines.join('\n');
  const width = Math.max(...lines.map(visibleLength));
  return lines.map((l) => ' '.repeat(Math.floor((width - visibleLength(l)) / 2)) + l).join('\n');
}

/**
 * „Läuft seit 25 Minuten“, „seit einer Stunde“, „seit 2 Tagen“. Grob gerundet, damit die Statusnachricht
 * höchstens alle 5 Minuten (später stündlich) neu bearbeitet wird.
 */
export function uptimeText(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 5) return 'kurzem';
  if (min < 60) return `${Math.floor(min / 5) * 5} Minuten`;
  const h = Math.floor(min / 60);
  if (h < 24) return h === 1 ? 'einer Stunde' : `${h} Stunden`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'einem Tag' : `${d} Tagen`;
}

export function statusEmbed(s: StatusView, botAvatar?: string, now = Date.now()) {
  const name = cut(oneLine(s.serverName?.trim() || 'Minecraft-Server'), 200);
  const fields: { name: string; value: string; inline: boolean }[] = [];
  if (s.online) {
    fields.push({ name: '👥 Spieler', value: `${s.players} / ${s.max}`, inline: true });
    if (s.version) fields.push({ name: '🏷️ Version', value: cut(oneLine(s.serverType ? `${s.version} · ${s.serverType}` : s.version), 100), inline: true });
    if (s.startedAt) {
      fields.push({ name: '⏱️ Läuft seit', value: uptimeText(now - s.startedAt), inline: true });
    }
    fields.push({ name: '🎮 Gerade online', value: cut(s.names.length ? s.names.map(oneLine).join(', ') : 'Niemand', 1000), inline: false });
  } else if (s.lastOnline) {
    fields.push({ name: '🕒 Zuletzt online', value: discordTime(s.lastOnline), inline: false });
  }
  const motd = s.motdAnsi ? alignMotd(s.motdAnsi.replace(/`/g, "'")) : '';
  return {
    color: s.online ? COLOR_ONLINE : COLOR_OFFLINE,
    author: { name: `Minecraft · ${name}`, ...(botAvatar ? { icon_url: botAvatar } : {}) },
    title: s.online ? '🟢 Server ist online' : '⚫ Server ist offline',
    ...(motd ? { description: cut('```ansi\n' + motd, 1990) + '\n```' } : {}),
    fields,
    ...(s.hasIcon ? { thumbnail: { url: `attachment://${ICON_NAME}` } } : {}),
    footer: { text: 'Mainframe', ...(botAvatar ? { icon_url: botAvatar } : {}) },
    timestamp: new Date(now).toISOString(),
  };
}

const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

/** Kopf des Spielers als kleines Bild. Discord lädt es selbst, der Browser nie.
 * Mit UUID: über den Namen liefert mc-heads oft nur Steve. */
export const headUrl = (player: string, uuid?: string) =>
  `https://mc-heads.net/avatar/${uuid && UUID.test(uuid) ? uuid.replace(/-/g, '').toLowerCase() : encodeURIComponent(player)}/64`;

export function eventEmbed(e: { kind: EventKind; player?: string; uuid?: string; text: string }, botAvatar?: string) {
  const icon = e.player ? headUrl(e.player, e.uuid) : botAvatar;
  return {
    color: EVENT_COLOR[e.kind],
    author: { name: cut(`${EVENT_EMOJI[e.kind] ?? ''}${oneLine(e.text)}`, 256), ...(icon ? { icon_url: icon } : {}) },
  };
}
