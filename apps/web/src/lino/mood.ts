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

const OWN: Record<Mood, string[]> = {
  froh: ['Alles läuft. Ich hab ein Auge drauf.', 'Server läuft, Laune gut.', 'Hier ist alles ruhig.', 'Läuft wie geschmiert.'],
  gestresst: ['Puh, gerade ist einiges los.', 'Ich schwitz hier ganz schön.', 'Kurz durchatmen …'],
  traurig: ['Da ist was kaputt …', 'Ich hoffe, das wird wieder.', 'Schau mal oben nach, bitte.'],
  sauer: ['Mir reicht’s!', 'Schon wieder kaputt!', 'Das kann doch nicht wahr sein!'],
};

/**
 * Was in der Sprechblase steht. Auf der Übersicht steht der Status schon oben, dort sagt Lino
 * etwas Eigenes. Sonst: der KI-Satz, sonst der Status, sonst ein netter Satz.
 */
export function lineFor(report: StatusReport | null, failed: boolean, pick: number, onOverview = false): { text: string; ai: boolean } {
  const own = OWN[moodFor(report, failed)];
  const mine = { text: own[Math.abs(pick) % own.length]!, ai: false };
  if (onOverview) return report || failed ? mine : { text: 'Ich schau mal nach …', ai: false };
  if (report?.aiSummary) return { text: report.aiSummary, ai: true };
  if (!report) return { text: failed ? 'Ich erreiche den Server gerade nicht …' : 'Ich schau mal nach …', ai: false };
  if (report.level !== 'ok') return { text: report.summary, ai: false };
  return mine;
}

export const CLICK_LINES = ['Hehe, das kitzelt!', 'Hey! Ich bin Lino.', 'Noch mal! Noch mal!'];
