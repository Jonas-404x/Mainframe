/** Breite und Zentrieren der Server-Beschreibung (MOTD), so wie Minecraft sie in der Serverliste zeichnet. */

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
      else if (/[0-9a-f]/.test(code) || code === 'r') bold = false;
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
