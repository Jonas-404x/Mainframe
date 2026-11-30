import type { StatusReport } from '@mainframe/shared';
import type { Mood } from './animations.ts';

/**
 * Wie es Lino geht, folgt dem Status: alles gut = froh, Warnungen = gestresst, ein Problem =
 * traurig, mehrere Probleme oder eine App, die ständig abstürzt = sauer.
 */
export function moodFor(report: StatusReport | null, failed: boolean): Mood {
  if (!report) return failed ? 'traurig' : 'froh';
  if (report.level === 'ok') return 'froh';
  if (report.level === 'warn') return 'gestresst';
  const problems = report.items.filter((i) => i.level === 'problem');
  if (problems.length >= 2 || problems.some((i) => /ständig neu/.test(i.title))) return 'sauer';
  return 'traurig';
}

const HAPPY = ['Alles läuft. Ich hab ein Auge drauf.', 'Server läuft, Laune gut.', 'Hier ist alles ruhig.', 'Läuft wie geschmiert.'];

/** Was in der Sprechblase steht: der KI-Satz, sonst der Status, sonst ein netter Satz. */
export function lineFor(report: StatusReport | null, failed: boolean, pick: number): { text: string; ai: boolean } {
  if (report?.aiSummary) return { text: report.aiSummary, ai: true };
  if (!report) return { text: failed ? 'Ich erreiche den Server gerade nicht …' : 'Ich schau mal nach …', ai: false };
  if (report.level !== 'ok') return { text: report.summary, ai: false };
  return { text: HAPPY[Math.abs(pick) % HAPPY.length]!, ai: false };
}

export const CLICK_LINES = ['Hehe, das kitzelt!', 'Hey! Ich bin Lino.', 'Noch mal! Noch mal!'];
