import { describe, expect, it, vi } from 'vitest';
import type { ActivityCategory, ActivityEntry } from '@mainframe/shared';
import { createActivityFeed, parseCursor, type ActivitySource } from '../src/activity/feed.ts';

const entry = (category: ActivityCategory, at: number, id: string): ActivityEntry => ({ id, at, category, kind: 'app-started', text: id, link: null });

/** Quelle nach der Regel des Feeds: höchstens limit Einträge vor untilAt, dazu alle genau bei untilAt. */
function source(category: ActivityCategory, items: ActivityEntry[]): ActivitySource {
  return {
    category,
    list(untilAt, limit) {
      const sorted = [...items].sort((a, b) => b.at - a.at);
      return [...sorted.filter((e) => e.at === untilAt), ...sorted.filter((e) => e.at < untilAt).slice(0, limit)];
    },
  };
}

describe('Aktivität: Feed', () => {
  it('mischt mehrere Quellen, neueste zuerst', async () => {
    const feed = createActivityFeed();
    feed.register(source('apps', [entry('apps', 10, 'a1'), entry('apps', 30, 'a3')]));
    feed.register(source('logins', [entry('logins', 20, 'l2')]));
    const page = await feed.page({ cursor: null, limit: 50, cats: null });
    expect(page.entries.map((e) => e.id)).toEqual(['a3', 'l2', 'a1']);
    expect(page.next).toBeNull();
  });

  it('filtert nach Bereichen', async () => {
    const feed = createActivityFeed();
    feed.register(source('apps', [entry('apps', 10, 'a1')]));
    feed.register(source('logins', [entry('logins', 20, 'l2')]));
    const page = await feed.page({ cursor: null, limit: 50, cats: ['apps'] });
    expect(page.entries.map((e) => e.id)).toEqual(['a1']);
  });

  it('blättert ohne Lücken und Doppelte, auch bei gleicher Zeit in mehreren Quellen', async () => {
    const feed = createActivityFeed();
    feed.register(source('apps', [entry('apps', 50, 'a:50'), entry('apps', 40, 'a:40'), entry('apps', 40, 'a:40b'), entry('apps', 10, 'a:10')]));
    feed.register(source('logins', [entry('logins', 40, 'l:40'), entry('logins', 20, 'l:20')]));
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 10; i++) {
      const page = await feed.page({ cursor, limit: 2, cats: null });
      seen.push(...page.entries.map((e) => e.id));
      cursor = page.next;
      if (!cursor) break;
    }
    expect(seen).toEqual(['a:50', 'l:40', 'a:40b', 'a:40', 'l:20', 'a:10']);
  });

  it('meldet next erst am Ende als null', async () => {
    const feed = createActivityFeed();
    feed.register(source('apps', [entry('apps', 2, 'b'), entry('apps', 1, 'a')]));
    const first = await feed.page({ cursor: null, limit: 1, cats: null });
    expect(first.next).not.toBeNull();
    const second = await feed.page({ cursor: first.next, limit: 1, cats: null });
    const third = await feed.page({ cursor: second.next, limit: 1, cats: null });
    expect(third.entries).toEqual([]);
    expect(third.next).toBeNull();
  });

  it('überspringt eine Quelle, die einen Fehler wirft', async () => {
    const feed = createActivityFeed();
    feed.register({ category: 'backups', list: () => Promise.reject(new Error('kaputt')) });
    feed.register(source('apps', [entry('apps', 1, 'a')]));
    expect((await feed.page({ cursor: null, limit: 50, cats: null })).entries.map((e) => e.id)).toEqual(['a']);
  });

  it('fasst schnelle Meldungen zu einer zusammen', () => {
    vi.useFakeTimers();
    try {
      const feed = createActivityFeed({ debounceMs: 1000 });
      const cb = vi.fn();
      feed.onChange(cb);
      feed.notify();
      feed.notify();
      feed.notify();
      vi.advanceTimersByTime(999);
      expect(cb).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(cb).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('liest nur gültige Cursor', () => {
    expect(parseCursor('40:a:40b')).toEqual({ at: 40, id: 'a:40b' });
    expect(parseCursor('abc')).toBeNull();
    expect(parseCursor('')).toBeNull();
    expect(parseCursor(undefined)).toBeNull();
    expect(parseCursor('-5:x')).toBeNull();
  });
});
