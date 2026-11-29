import type { CSSProperties, ReactNode } from 'react';

/** Die 16 Minecraft-Farben (Code, Name, Farbe wie im Spiel). */
export const MOTD_COLORS = [
  ['0', 'Schwarz', '#000000'],
  ['1', 'Dunkelblau', '#0000AA'],
  ['2', 'Dunkelgrün', '#00AA00'],
  ['3', 'Dunkeltürkis', '#00AAAA'],
  ['4', 'Dunkelrot', '#AA0000'],
  ['5', 'Lila', '#AA00AA'],
  ['6', 'Gold', '#FFAA00'],
  ['7', 'Grau', '#AAAAAA'],
  ['8', 'Dunkelgrau', '#555555'],
  ['9', 'Blau', '#5555FF'],
  ['a', 'Grün', '#55FF55'],
  ['b', 'Türkis', '#55FFFF'],
  ['c', 'Rot', '#FF5555'],
  ['d', 'Pink', '#FF55FF'],
  ['e', 'Gelb', '#FFFF55'],
  ['f', 'Weiß', '#FFFFFF'],
] as const;

export const MOTD_FORMATS = [
  ['l', 'Fett'],
  ['o', 'Kursiv'],
  ['n', 'Unterstrichen'],
  ['m', 'Durchgestrichen'],
  ['r', 'Zurücksetzen'],
] as const;

const COLOR = new Map<string, string>(MOTD_COLORS.map(([c, , hex]) => [c, hex]));

/** Fertige Beschreibungen; „&“ steht für den Farbcode. */
export const MOTD_TEMPLATES: { name: string; text: string }[] = [
  { name: 'Gold', text: '&6&l✦ Jonas’ Server ✦\n&eKomm vorbei und bau mit!' },
  { name: 'Neon', text: '&d&lJONAS &b&lSERVER\n&aOnline &7· &fKomm rein!' },
  { name: 'Ruhig', text: '&7Ein ruhiger Ort zum Bauen\n&8Nur für Freunde' },
  { name: 'Abenteuer', text: '&2&l⚔ Abenteuer wartet\n&aÜberleben, bauen, entdecken' },
  { name: 'Wartung', text: '&c&lWartung\n&7Gleich wieder da' },
  { name: 'Klassisch', text: '&fA Minecraft Server' },
];

/** Eingabe zeigt „&“, gespeichert wird „§“ (nur vor einem gültigen Code). */
export const toEditor = (motd: string) => motd.replace(/§/g, '&');
export const fromEditor = (text: string) => text.replace(/&([0-9a-fk-or])/gi, (_, c: string) => `§${c.toLowerCase()}`);

/** Sichtbare Zeichen einer Zeile (ohne Codes). */
export const visibleLength = (line: string) => [...fromEditor(line).replace(/§[\s\S]/g, '')].length;

// ---- Zentrieren wie bei GommeHD: Minecraft kann das nicht, also Leerzeichen davor. ----

/** So breit ist die Beschreibung in der Serverliste (Pixel der Spielschrift). */
export const MOTD_WIDTH = 270;
const SPACE = 4;
// Breite inklusive Abstand danach, wie in der Standardschrift von Minecraft. Alles andere: 6.
const NARROW: Record<string, number> = {
  ' ': 4, '!': 2, "'": 2, ',': 2, '.': 2, ':': 2, ';': 2, '|': 2, i: 2, '`': 3, l: 3,
  I: 4, t: 4, '[': 4, ']': 4, '(': 5, ')': 5, '{': 5, '}': 5, '"': 5, '*': 5, '<': 5, '>': 5, f: 5, k: 5, '@': 7, '~': 7,
};
const charWidth = (ch: string, bold: boolean) => {
  // Zeichen außerhalb von Latin-1 (✦, ⚔ …) kommen aus der Ersatzschrift und sind meist etwas breiter.
  const base = NARROW[ch] ?? ((ch.codePointAt(0) ?? 0) > 0xff ? 8 : 6);
  return base + (bold ? 1 : 0);
};

/** Pixelbreite einer Zeile mit §-Codes, so wie Minecraft sie zeichnet. */
export function motdLineWidth(line: string): number {
  let bold = false;
  let w = 0;
  const chars = [...line];
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] === '§' && i + 1 < chars.length) {
      const code = chars[++i]!.toLowerCase();
      if (code === 'l') bold = true;
      else if (COLOR.has(code) || code === 'r') bold = false;
      continue;
    }
    w += charWidth(chars[i]!, bold);
  }
  return w;
}

const stripLead = (line: string) => line.replace(/^ +/, '');

/** Setzt vor jede Zeile so viele Leerzeichen, dass sie in der Serverliste mittig steht. */
export function centerMotd(motd: string): string {
  return motd
    .split('\n')
    .map((raw) => {
      const line = stripLead(raw);
      if (!line) return line;
      const pad = Math.max(0, Math.round((MOTD_WIDTH - motdLineWidth(line)) / 2 / SPACE));
      return ' '.repeat(pad) + line;
    })
    .join('\n');
}

/** Gilt als zentriert, wenn jede nicht leere Zeile mit mindestens zwei Leerzeichen beginnt. */
export function isCentered(motd: string): boolean {
  const lines = motd.split('\n').filter((l) => l.trim());
  return lines.length > 0 && lines.every((l) => l.startsWith('  '));
}

export const uncenterMotd = (motd: string) => motd.split('\n').map(stripLead).join('\n');

interface Style {
  color?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
}

function css(s: Style): CSSProperties {
  const deco = [s.underline && 'underline', s.strike && 'line-through'].filter(Boolean).join(' ');
  return {
    color: s.color,
    fontWeight: s.bold ? 700 : undefined,
    fontStyle: s.italic ? 'italic' : undefined,
    textDecoration: deco || undefined,
  };
}

/** Zeigt eine MOTD mit §-Codes so wie die Serverliste im Spiel (Grau ist der Standard). */
export function renderMotd(motd: string, opts: { center?: boolean } = {}): ReactNode[] {
  const out: ReactNode[] = [];
  motd.split('\n').slice(0, 2).forEach((raw, li) => {
    // Zentriert: die Leerzeichen davor sind nur für Minecraft, die Vorschau zentriert selbst (andere Schrift).
    const line = opts.center ? stripLead(raw) : raw;
    let style: Style = {};
    let buf = '';
    const parts: ReactNode[] = [];
    const flush = () => {
      if (buf) parts.push(<span key={parts.length} style={css(style)}>{buf}</span>);
      buf = '';
    };
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '§' && i + 1 < line.length) {
        flush();
        const code = line[++i].toLowerCase();
        if (COLOR.has(code)) style = { color: COLOR.get(code) };
        else if (code === 'l') style = { ...style, bold: true };
        else if (code === 'o') style = { ...style, italic: true };
        else if (code === 'n') style = { ...style, underline: true };
        else if (code === 'm') style = { ...style, strike: true };
        else if (code === 'r') style = {};
        continue;
      }
      buf += ch;
    }
    flush();
    out.push(
      <span key={li} className={opts.center ? 'mc-motd-line mc-motd-center' : 'mc-motd-line'}>
        {parts.length ? parts : ' '}
      </span>,
    );
  });
  return out;
}

/** Serverlisten-Eintrag wie im Spiel: Icon, Name, Beschreibung, Spieler. */
export function ServerListPreview({ motd, icon, players, center }: { motd: string; icon: string | null; players?: string; center?: boolean }) {
  return (
    <div className="mc-serverlist" aria-label="Vorschau in der Serverliste">
      {icon ? <img className="mc-serverlist-icon" src={icon} alt="" width={64} height={64} /> : <span className="mc-serverlist-icon mc-serverlist-icon-empty" aria-hidden="true" />}
      <div className="mc-serverlist-text">
        <div className="mc-serverlist-top">
          <span className="mc-serverlist-name">Minecraft-Server</span>
          {players && <span className="mc-serverlist-players">{players}</span>}
        </div>
        <div className="mc-motd">{renderMotd(motd, { center: center ?? isCentered(motd) })}</div>
      </div>
    </div>
  );
}
