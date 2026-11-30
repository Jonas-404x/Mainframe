/** Breite und Zentrieren der Server-Beschreibung (MOTD), so wie Minecraft sie in der Serverliste zeichnet. */

// ---- Zentrieren wie bei GommeHD: Minecraft kann das nicht, also Leerzeichen davor. ----

/** So breit ist die Beschreibung in der Serverliste (Pixel der Spielschrift). */
export const MOTD_WIDTH = 270;
/**
 * Zentriert wird auf etwas weniger Breite: große Server (GommeHD, HugoSMP) stehen alle ein paar
 * Pixel links der echten Mitte, daneben wirkte genau mittig zu weit rechts.
 */
export const MOTD_CENTER_WIDTH = 256;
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

/** Pixelbreite einer Zeile mit §-Codes, so wie Minecraft sie zeichnet. Fett kann aus der Zeile davor weiterlaufen. */
export function motdLineWidth(line: string, startBold = false): number {
  return measure(line, startBold).width;
}

/** Breite und ob am Ende noch fett gilt (Minecraft setzt das am Zeilenumbruch nicht zurück). */
function measure(line: string, startBold: boolean): { width: number; bold: boolean } {
  let bold = startBold;
  let width = 0;
  const chars = [...line];
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] === '§' && i + 1 < chars.length) {
      const code = chars[++i]!.toLowerCase();
      if (code === 'l') bold = true;
      else if (/[0-9a-f]/.test(code) || code === 'r') bold = false;
      continue;
    }
    width += charWidth(chars[i]!, bold);
  }
  return { width, bold };
}

/** Entfernt die Leerzeichen zum Zentrieren (und das §r davor, siehe centerMotd). */
export const stripMotdPadding = (line: string) => line.replace(/^(?:§r)? +/, '');

/**
 * Setzt vor jede Zeile so viele Leerzeichen, dass sie in der Serverliste mittig steht.
 * Die erste Zeile beginnt mit §r: server.properties schluckt sonst die Leerzeichen direkt nach „motd=“.
 * Läuft Fett aus der Zeile davor weiter, sind auch die Leerzeichen fett und damit breiter.
 */
export function centerMotd(motd: string): string {
  let bold = false;
  return motd
    .split('\n')
    .map((raw, i) => {
      const line = stripMotdPadding(raw);
      const carried = bold;
      bold = measure(line, carried).bold;
      if (!line) return line;
      const space = SPACE + (carried ? 1 : 0);
      const pad = Math.max(0, Math.round((MOTD_CENTER_WIDTH - motdLineWidth(line, carried)) / 2 / space));
      if (pad === 0) return line;
      return (i === 0 ? '§r' : '') + ' '.repeat(pad) + line;
    })
    .join('\n');
}

/** Gilt als zentriert, wenn jede nicht leere Zeile mit mindestens zwei Leerzeichen beginnt. */
export function isCentered(motd: string): boolean {
  const lines = motd.split('\n').filter((l) => l.replace(/^§r/, '').trim());
  return lines.length > 0 && lines.every((l) => /^(?:§r)? {2}/.test(l));
}

export const uncenterMotd = (motd: string) => motd.split('\n').map(stripMotdPadding).join('\n');
