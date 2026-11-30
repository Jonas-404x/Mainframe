import {
  Archive,
  CircleCheck,
  CircleX,
  KeyRound,
  LogIn,
  LogOut,
  MonitorSmartphone,
  Play,
  RotateCcw,
  ShieldAlert,
  Square,
  TriangleAlert,
  Wifi,
  WifiOff,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { ActivityCategory, ActivityEntry, ActivityKind, ActivityPage } from '@mainframe/shared';
import { api, errorText } from '../api/client.ts';
import { useLiveIfAvailable } from '../api/live.tsx';
import { usePrefs } from '../api/prefs.tsx';
import { clock, dayKey, dayLabel } from './activity-days.ts';

const LIMIT = 50;

const CHIPS: { cat: ActivityCategory | null; label: string }[] = [
  { cat: null, label: 'Alle' },
  { cat: 'apps', label: 'Apps' },
  { cat: 'minecraft', label: 'Minecraft' },
  { cat: 'backups', label: 'Backups' },
  { cat: 'devices', label: 'Geräte' },
  { cat: 'internet', label: 'Internet' },
  { cat: 'services', label: 'Dienste' },
  { cat: 'logins', label: 'Anmeldungen' },
];

type Tone = 'ok' | 'warn' | 'bad' | 'plain';
const KINDS: Record<ActivityKind, [LucideIcon, Tone]> = {
  'app-started': [Play, 'plain'],
  'app-stopped': [Square, 'plain'],
  'app-crashed': [TriangleAlert, 'bad'],
  'app-restarted': [RotateCcw, 'warn'],
  'mc-join': [LogIn, 'plain'],
  'mc-leave': [LogOut, 'plain'],
  backup: [Archive, 'plain'],
  'device-new': [MonitorSmartphone, 'warn'],
  'net-down': [WifiOff, 'bad'],
  'net-up': [Wifi, 'ok'],
  'svc-down': [CircleX, 'bad'],
  'svc-up': [CircleCheck, 'ok'],
  'login-ok': [KeyRound, 'plain'],
  'login-failed': [ShieldAlert, 'bad'],
};

const url = (cat: ActivityCategory | null, cursor: string | null) =>
  `/api/activity?limit=${LIMIT}${cat ? `&cats=${cat}` : ''}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;

const newerFirst = (a: ActivityEntry, b: ActivityEntry) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/** Neue Einträge der ersten Seite vorne einsortieren, Bekanntes behalten. */
function merge(fresh: ActivityEntry[], old: ActivityEntry[]): ActivityEntry[] {
  const ids = new Set(fresh.map((e) => e.id));
  return [...fresh, ...old.filter((e) => !ids.has(e.id))].sort(newerFirst);
}

function groupByDay(entries: ActivityEntry[], timeZone?: string): { key: string; at: number; items: ActivityEntry[] }[] {
  const out: { key: string; at: number; items: ActivityEntry[] }[] = [];
  for (const e of entries) {
    const key = dayKey(e.at, timeZone);
    const last = out.at(-1);
    if (last?.key === key) last.items.push(e);
    else out.push({ key, at: e.at, items: [e] });
  }
  return out;
}

function Row({ entry, timeZone }: { entry: ActivityEntry; timeZone?: string }) {
  const [Icon, tone] = KINDS[entry.kind] ?? [Play, 'plain'];
  const body = (
    <>
      <span className={`activity-icon activity-${tone}`}>
        <Icon aria-hidden="true" size={18} strokeWidth={2} />
      </span>
      <span className="activity-text">{entry.text}</span>
      <time className="activity-time" dateTime={new Date(entry.at).toISOString()}>
        {clock(entry.at, timeZone)}
      </time>
    </>
  );
  return <li>{entry.link ? <Link to={entry.link} className="activity-row">{body}</Link> : <div className="activity-row">{body}</div>}</li>;
}

/** Zeitleiste: alles, was auf dem Server passiert ist, neueste zuerst, nach Tagen. */
export function Activity() {
  const { prefs } = usePrefs();
  const timeZone = prefs?.timeZone || undefined;
  const [cat, setCat] = useState<ActivityCategory | null>(null);
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Antworten zu einem alten Filter verwerfen.
  const gen = useRef(0);
  const sentinel = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const mine = ++gen.current;
    setEntries(null);
    setNext(null);
    setError(null);
    api<ActivityPage>(url(cat, null))
      .then((p) => {
        if (mine !== gen.current) return;
        setEntries(p.entries);
        setNext(p.next);
      })
      .catch((e) => mine === gen.current && setError(errorText(e)));
  }, [cat]);

  const refresh = useCallback(() => {
    const mine = gen.current;
    api<ActivityPage>(url(cat, null))
      .then((p) => {
        if (mine !== gen.current) return;
        setEntries((old) => (old ? merge(p.entries, old) : p.entries));
      })
      .catch(() => {});
  }, [cat]);
  useLiveIfAvailable('activity', refresh);

  const more = useCallback(() => {
    if (!next || loadingMore) return;
    const mine = gen.current;
    setLoadingMore(true);
    setError(null);
    api<ActivityPage>(url(cat, next))
      .then((p) => {
        if (mine !== gen.current) return;
        setEntries((old) => merge(old ?? [], p.entries));
        setNext(p.next);
      })
      .catch((e) => mine === gen.current && setError(errorText(e)))
      .finally(() => setLoadingMore(false));
  }, [cat, next, loadingMore]);

  // Beim Scrollen ans Ende von selbst nachladen. Nach einem Fehler nur noch über den Knopf, sonst fragt die Seite endlos.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !next || error || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((list) => list.some((i) => i.isIntersecting) && more(), { rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }, [next, more, error]);

  const now = Date.now();
  return (
    <section className="page activity-page">
      <h1>Aktivität</h1>
      <div className="chips" role="group" aria-label="Bereich">
        {CHIPS.map((c) => (
          <button key={c.label} type="button" className="chip" aria-pressed={cat === c.cat} onClick={() => setCat(c.cat)}>
            {c.label}
          </button>
        ))}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {entries === null && !error && (
        <div className="card activity-skeleton" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className="skeleton skeleton-line" />
          ))}
        </div>
      )}
      {entries?.length === 0 && <p className="empty">Noch nichts passiert.</p>}
      {entries && entries.length > 0 && (
        <div className="activity-days">
          {groupByDay(entries, timeZone).map((d) => {
            const label = dayLabel(d.at, now, timeZone);
            return (
              <section key={d.key} className="activity-day">
                <h2>{label}</h2>
                <ul className="card activity-list" aria-label={label}>
                  {d.items.map((e) => (
                    <Row key={e.id} entry={e} timeZone={timeZone} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
      {next && (
        <div ref={sentinel} className="activity-more">
          <button type="button" className="button" disabled={loadingMore} onClick={more}>
            Mehr laden
          </button>
        </div>
      )}
    </section>
  );
}
