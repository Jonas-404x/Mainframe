import type { ActivityCategory, ActivityEntry, ActivityPage } from '@mainframe/shared';

/**
 * Eine Quelle der Aktivität liest aus einem vorhandenen Speicher (App-Verlauf, Dienste-Prüfungen …).
 * list() liefert neueste zuerst höchstens `limit` Einträge mit at < untilAt, dazu alle mit at == untilAt
 * (die braucht der Feed, damit beim Blättern über gleiche Zeitpunkte nichts verloren geht).
 */
export interface ActivitySource {
  category: ActivityCategory;
  list(untilAt: number, limit: number): ActivityEntry[] | Promise<ActivityEntry[]>;
}

export interface ActivityFeed {
  register(source: ActivitySource): void;
  page(q: { cursor: string | null; limit: number; cats: ActivityCategory[] | null }): Promise<ActivityPage>;
  /** Etwas Neues ist passiert; meldet sich gebündelt über onChange. */
  notify(): void;
  onChange(cb: () => void): () => void;
}

export const NEWEST = Number.MAX_SAFE_INTEGER;

/** Neueste zuerst, bei gleicher Zeit nach ID (fest, damit der Cursor eindeutig ist). */
const newerFirst = (a: ActivityEntry, b: ActivityEntry) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/** „<at>:<id>“ → Zeitpunkt und ID; alles andere null. */
export function parseCursor(s: unknown): { at: number; id: string } | null {
  if (typeof s !== 'string') return null;
  const m = /^(\d{1,16}):(.{1,300})$/s.exec(s);
  return m ? { at: Number(m[1]), id: m[2]! } : null;
}

/**
 * Schneidet ein SQL-LIMIT mitten durch Einträge mit gleicher Zeit (z. B. viele App-Neustarts in einem
 * Durchgang), holt diese Zeit ganz nach. Sonst sortiert der Feed anders als SQL und verliert beim Blättern welche.
 */
export function withTies<R extends { at: number }>(older: R[], limit: number, atRows: (at: number) => R[]): R[] {
  const last = older.at(-1);
  if (!last || older.length < limit) return older;
  const edge = Number(last.at);
  return [...older.filter((r) => Number(r.at) > edge), ...atRows(edge)];
}

/** Hilfe für Quellen, die ihre Einträge schon im Speicher haben (Ausfälle, Backups). */
export function windowOf(items: ActivityEntry[], untilAt: number, limit: number): ActivityEntry[] {
  const sorted = [...items].sort(newerFirst);
  return [...sorted.filter((e) => e.at === untilAt), ...sorted.filter((e) => e.at < untilAt).slice(0, limit)];
}

export function createActivityFeed(opts: { debounceMs?: number } = {}): ActivityFeed {
  const sources: ActivitySource[] = [];
  const listeners = new Set<() => void>();
  const debounceMs = opts.debounceMs ?? 1000;
  let timer: ReturnType<typeof setTimeout> | null = null;

  return {
    register: (s) => void sources.push(s),
    async page({ cursor, limit, cats }) {
      const c = parseCursor(cursor);
      const untilAt = c?.at ?? NEWEST;
      const wanted = sources.filter((s) => !cats || cats.includes(s.category));
      const lists = await Promise.all(wanted.map(async (s) => {
        try {
          return await s.list(untilAt, limit);
        } catch {
          return [];
        }
      }));
      const before = (e: ActivityEntry) => !c || e.at < c.at || (e.at === c.at && e.id < c.id);
      const entries = lists.flat().filter(before).sort(newerFirst).slice(0, limit);
      const last = entries.at(-1);
      return { entries, next: last && entries.length === limit ? `${last.at}:${last.id}` : null };
    },
    notify() {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        for (const l of listeners) l();
      }, debounceMs);
      timer.unref?.();
    },
    onChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}
