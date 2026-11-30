/**
 * Karten und Meldungen über den Heimserver selbst (nicht Minecraft): Systemstatus, Live-Werte,
 * Meldungen (Warnungen und Fehler) und das Protokoll. Reine Funktionen, die Brücke schickt sie.
 */
import type { MainframeEvent, ServiceStatus, SystemStats } from '@mainframe/shared';
import type { Embed } from './commands.ts';

const NL = '\n';
const GREEN = 0x4cc77a;
const YELLOW = 0xe6b03c;
const RED = 0xf06a6a;
const GREY = 0x80848e;

const gb = (b: number) => `${(b / 1e9).toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB`;
const pct = (used: number, total: number) => (total > 0 ? Math.round((used / total) * 100) : 0);

export function durationText(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d} ${d === 1 ? 'Tag' : 'Tagen'}, ${h} Std.`;
  if (h > 0) return `${h} Std., ${m} Min.`;
  return `${m} Min.`;
}

/** Balken aus 10 Kästchen, z. B. ▰▰▰▱▱▱▱▱▱▱ 30 %. */
export function bar(percent: number): string {
  const p = Math.max(0, Math.min(100, Math.round(percent)));
  const full = Math.round(p / 10);
  return `${'▰'.repeat(full)}${'▱'.repeat(10 - full)} ${p} %`;
}

const stamp = (now: number) => new Date(now).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });

/** Systemstatus: läuft der Server, welche Dienste gehen, wie voll sind die Platten. */
export function systemStatusCard(stats: SystemStats | null, services: ServiceStatus[], now = Date.now()): Embed {
  if (!stats) {
    return { color: GREY, title: '🖥️ Mainframe', description: 'Noch keine Werte. Kommt in einer Minute.' };
  }
  const down = services.filter((s) => s.up === false && !s.stopped);
  const color = down.length ? RED : GREEN;
  const list = services.length
    ? services.slice(0, 15).map((s) => `${s.stopped ? '⏸️' : s.up === false ? '🔴' : s.up ? '🟢' : '⚪'} ${s.name}${s.up === false && !s.stopped && s.reason ? ` · ${s.reason}` : ''}`).join(NL)
    : 'Keine Dienste eingetragen.';
  const disks = stats.disks.length
    ? stats.disks.slice(0, 4).map((d) => `\`${d.mount}\` ${gb(d.totalBytes - d.usedBytes)} frei von ${gb(d.totalBytes)}`).join(NL)
    : '–';
  return {
    color,
    title: down.length ? `🖥️ Mainframe · ${down.length === 1 ? '1 Dienst gestört' : `${down.length} Dienste gestört`}` : '🖥️ Mainframe · alles läuft',
    fields: [
      { name: '⏱️ Läuft seit', value: durationText(stats.uptimeSeconds), inline: true },
      { name: '🧠 Prozessor', value: `${stats.cpu.cores} Kerne`, inline: true },
      { name: '🌡️ Temperatur', value: stats.temperatureC === null ? '–' : `${Math.round(stats.temperatureC)} °C`, inline: true },
      { name: '🧩 Dienste', value: list },
      { name: '💾 Speicher', value: disks },
    ],
    description: `Stand ${stamp(now)} Uhr`,
  };
}

const rate = (bps: number) => {
  const mbit = (bps * 8) / 1e6;
  return mbit >= 1 ? `${mbit.toLocaleString('de-DE', { maximumFractionDigits: 1 })} Mbit/s` : `${Math.round((bps * 8) / 1e3)} kbit/s`;
};

/** Live-Werte: Auslastung jetzt, gerundet, damit die Karte nicht ständig neu geschrieben wird. */
export function liveCard(stats: SystemStats | null, mc: { players: number | null; tps: number | null } | null, now = Date.now()): Embed {
  if (!stats) return { color: GREY, title: '📈 Live-Werte', description: 'Noch keine Werte. Kommt in einer Minute.' };
  const cpu = Math.round(stats.cpu.loadPercent / 5) * 5;
  const mem = pct(stats.memory.usedBytes, stats.memory.totalBytes);
  const hot = stats.temperatureC !== null && stats.temperatureC >= 80;
  const color = cpu >= 90 || mem >= 90 || hot ? YELLOW : GREEN;
  const fields = [
    { name: '🧠 Prozessor', value: bar(cpu) },
    { name: '🗂️ Arbeitsspeicher', value: `${bar(mem)} · ${gb(stats.memory.usedBytes)} von ${gb(stats.memory.totalBytes)}` },
    { name: '⬇️ Empfangen', value: rate(Math.round(stats.network.rxBytesPerSec / 12_500) * 12_500), inline: true },
    { name: '⬆️ Gesendet', value: rate(Math.round(stats.network.txBytesPerSec / 12_500) * 12_500), inline: true },
    { name: '🌡️ Temperatur', value: stats.temperatureC === null ? '–' : `${Math.round(stats.temperatureC)} °C`, inline: true },
  ];
  if (mc) {
    fields.push({ name: '⛏️ Minecraft-Spieler', value: mc.players === null ? '–' : String(mc.players), inline: true });
    if (mc.tps !== null) fields.push({ name: '⚡ TPS', value: mc.tps.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }), inline: true });
  }
  return { color, title: '📈 Live-Werte', description: `Stand ${stamp(now)} Uhr · jede Minute neu`, fields };
}

export function feedIntroCard(kind: 'meldungen' | 'protokoll'): Embed {
  return kind === 'meldungen'
    ? { color: YELLOW, title: '⚠️ Meldungen', description: ['Hier meldet Mainframe, wenn etwas nicht stimmt: ein Dienst fällt aus, das Internet ist weg, eine Platte wird voll.', 'Alles ruhig heißt: hier steht nichts Neues.'].join(NL) }
    : { color: GREY, title: '📜 Protokoll', description: 'Hier steht, was Mainframe tut: Starts, Anmeldungen, Backups, Änderungen. Gesammelt alle 30 Sekunden.' };
}

const ICON: Record<MainframeEvent['level'], string> = { info: '•', warn: '⚠️', error: '🔴' };
// Zeilenumbrüche raus, Markdown-Zeichen entschärfen (ohne Backslash im Quelltext, der geht beim Kopieren leicht verloren).
const BREAKS = new RegExp(`[${String.fromCharCode(13, 10, 0x2028, 0x2029)}]+`, 'g');
const MARKDOWN = /[`*_~|>]/g;
const clean = (t: string) => t.replace(BREAKS, ' ').replace(MARKDOWN, (c) => String.fromCharCode(92) + c).slice(0, 300);

/** Mehrere Ereignisse in einer Nachricht. Höchstens 15 Zeilen, der Rest als „und N weitere“. */
export function feedEmbed(kind: 'meldungen' | 'protokoll', events: MainframeEvent[]): Embed {
  const shown = events.slice(0, 15);
  const lines = shown.map((e) => `\`${stamp(e.at)}\` ${ICON[e.level]} ${clean(e.text)}`);
  if (events.length > shown.length) lines.push(`… und ${events.length - shown.length} weitere`);
  const worst = events.some((e) => e.level === 'error') ? RED : events.some((e) => e.level === 'warn') ? YELLOW : GREY;
  return { color: kind === 'protokoll' ? GREY : worst, description: lines.join(NL).slice(0, 4000) };
}

/** Was in welchen Kanal gehört. Eigene Discord-Zeilen nie, sonst meldet ein Fehler beim Senden sich selbst. */
export function feedFilter(e: MainframeEvent): { meldungen: boolean; protokoll: boolean } {
  if (/^Discord\b/.test(e.text)) return { meldungen: false, protokoll: false };
  return { meldungen: e.level !== 'info', protokoll: true };
}
