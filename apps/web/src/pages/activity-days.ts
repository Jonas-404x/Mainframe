const DAY = 86_400_000;

/** Kalendertag in der Zeitzone, z. B. „2026-11-30“ (zum Gruppieren). */
export function dayKey(ms: number, timeZone?: string): string {
  return new Date(ms).toLocaleDateString('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
}

/** Überschrift eines Tages: „Heute“, „Gestern“, sonst „Montag, 23. November“ (mit Jahr, wenn nicht dieses). */
export function dayLabel(ms: number, now: number, timeZone?: string): string {
  const key = dayKey(ms, timeZone);
  if (key === dayKey(now, timeZone)) return 'Heute';
  if (key === dayKey(now - DAY, timeZone)) return 'Gestern';
  const sameYear = key.slice(0, 4) === dayKey(now, timeZone).slice(0, 4);
  return new Date(ms).toLocaleDateString('de-DE', { timeZone, weekday: 'long', day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** Uhrzeit „14:03“. */
export function clock(ms: number, timeZone?: string): string {
  return new Date(ms).toLocaleTimeString('de-DE', { timeZone, hour: '2-digit', minute: '2-digit' });
}
