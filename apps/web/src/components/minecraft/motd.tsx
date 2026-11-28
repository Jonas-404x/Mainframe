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
  { name: 'Neon', text: '&d&lJONAS &b&lSERVER\n&aOnline &7· &fFabric 26.3' },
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
export function renderMotd(motd: string): ReactNode[] {
  const out: ReactNode[] = [];
  motd.split('\n').slice(0, 2).forEach((line, li) => {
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
      <span key={li} className="mc-motd-line">
        {parts.length ? parts : ' '}
      </span>,
    );
  });
  return out;
}

/** Serverlisten-Eintrag wie im Spiel: Icon, Name, Beschreibung, Spieler. */
export function ServerListPreview({ motd, icon, players }: { motd: string; icon: string | null; players?: string }) {
  return (
    <div className="mc-serverlist" aria-label="Vorschau in der Serverliste">
      {icon ? <img className="mc-serverlist-icon" src={icon} alt="" width={64} height={64} /> : <span className="mc-serverlist-icon mc-serverlist-icon-empty" aria-hidden="true" />}
      <div className="mc-serverlist-text">
        <div className="mc-serverlist-top">
          <span className="mc-serverlist-name">Minecraft-Server</span>
          {players && <span className="mc-serverlist-players">{players}</span>}
        </div>
        <div className="mc-motd">{renderMotd(motd)}</div>
      </div>
    </div>
  );
}
