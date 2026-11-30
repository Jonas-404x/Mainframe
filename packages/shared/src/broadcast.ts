/**
 * Aussehen der geplanten Chat-Nachrichten, für den Server (tellraw) und die Vorschau gleich.
 * Goldener Balken vorne, „Titel:“ vor einem Doppelpunkt fett in Gold, Links klickbar und
 * unterstrichen; Discord-Links in Discord-Blau.
 */
export interface BroadcastPart {
  text: string;
  color: string;
  bold?: boolean;
  /** Ziel beim Anklicken (immer https). */
  url?: string;
}

export const BROADCAST_GOLD = '#FFAA00';
export const BROADCAST_TEXT = '#FFFFFF';
export const BROADCAST_LINK = '#55FFFF';
export const BROADCAST_DISCORD = '#7289FF';

// https://… oder eine nackte Domain wie nivo-client.de oder discord.gg/abc.
const LINK = /\b(?:https?:\/\/)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?:\/[^\s]*)?/gi;

function linkParts(text: string): BroadcastPart[] {
  const out: BroadcastPart[] = [];
  let at = 0;
  for (const m of text.matchAll(LINK)) {
    const raw = m[0].replace(/[.,!?;:)]+$/, '');
    const start = m.index!;
    if (start > at) out.push({ text: text.slice(at, start), color: BROADCAST_TEXT });
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const shown = raw.replace(/^https?:\/\//i, '');
    out.push({ text: shown, color: /(^|\.)discord\.(gg|com)\b/i.test(shown) ? BROADCAST_DISCORD : BROADCAST_LINK, url });
    at = start + raw.length;
  }
  if (at < text.length) out.push({ text: text.slice(at), color: BROADCAST_TEXT });
  return out;
}

export function broadcastParts(text: string): BroadcastPart[] {
  const parts: BroadcastPart[] = [{ text: '▍ ', color: BROADCAST_GOLD }];
  // „Join the Discord: …“ oder „Download now! …“ → der Anfang fett in Gold. Nur kurz, und nie mitten in einem Link.
  const m = /^([^:!/]{2,40}[:!])\s+(.+)$/.exec(text);
  if (m) {
    parts.push({ text: `${m[1]} `, color: BROADCAST_GOLD, bold: true });
    parts.push(...linkParts(m[2]!));
  } else {
    parts.push(...linkParts(text));
  }
  return parts;
}
