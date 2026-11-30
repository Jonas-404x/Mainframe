import { useEffect, useMemo, useState } from 'react';
import type { MinecraftLeaderboardEntry, MinecraftPlayerStats } from '@mainframe/shared';
import { api, errorText } from '../../api/client.ts';
import { count, uptime } from '../../format.ts';
import { useMinecraft } from './context.ts';
import { useUrlState } from '../../api/useUrlState.ts';
import { PlayerHead } from './PlayersPage.tsx';

type Key = keyof MinecraftPlayerStats;
const CATS: { key: Key; label: string; fmt: (v: number) => string }[] = [
  { key: 'playTimeSeconds', label: 'Spielzeit', fmt: uptime },
  { key: 'blocksMined', label: 'Abgebaut', fmt: count },
  { key: 'mobKills', label: 'Mobs', fmt: count },
  { key: 'distanceKm', label: 'Strecke', fmt: (v) => `${v.toLocaleString('de-DE')} km` },
  { key: 'jumps', label: 'Sprünge', fmt: count },
  { key: 'deaths', label: 'Tode', fmt: count },
  { key: 'playerKills', label: 'PvP', fmt: count },
];

export function LeaderboardPage() {
  const { logEpoch } = useMinecraft();
  const [list, setList] = useState<MinecraftLeaderboardEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cat, setCat] = useUrlState<Key>('kategorie', 'playTimeSeconds', (v) => CATS.some((c) => c.key === v));

  useEffect(() => {
    api<MinecraftLeaderboardEntry[]>('/api/minecraft/leaderboard').then(setList, (e) => setError(errorText(e)));
  }, [logEpoch]);

  const c = CATS.find((x) => x.key === cat)!;
  const ranked = useMemo(
    () => (list ?? []).filter((p) => p.stats[cat] > 0).sort((a, b) => b.stats[cat] - a.stats[cat] || a.name.localeCompare(b.name, 'de')),
    [list, cat],
  );
  const best = ranked[0]?.stats[cat] ?? 0;

  return (
    <section className="card stack" aria-labelledby="mc-lb-title">
      <h2 id="mc-lb-title" className="sr-only">Bestenliste</h2>
      <div className="mc-ptabs" role="tablist" aria-label="Kategorie">
        {CATS.map((x) => (
          <button key={x.key} type="button" role="tab" className="mc-ptab" aria-selected={cat === x.key} onClick={() => setCat(x.key)}>{x.label}</button>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {list === null && !error && <p className="hint">Wird geladen …</p>}
      {list && ranked.length === 0 && <p className="hint mc-pempty">Noch keine Werte. Der Server schreibt die Statistik, wenn jemand rausgeht.</p>}
      {ranked.length > 0 && (
        <ol className="mc-lb" aria-label={`Bestenliste ${c.label}`}>
          {ranked.map((p, i) => (
            <li key={p.uuid} className="mc-lb-row" data-rank={i < 3 ? i + 1 : undefined}>
              <span className="mc-lb-rank mc-num">{i + 1}</span>
              <PlayerHead name={p.name} uuid={p.uuid} size={32} />
              <span className="mc-lb-name">{p.name}</span>
              <span className="mc-lb-bar" aria-hidden="true"><span style={{ width: `${Math.max(2, (p.stats[cat] / best) * 100)}%` }} /></span>
              <span className="mc-lb-value mc-num">{c.fmt(p.stats[cat])}</span>
            </li>
          ))}
        </ol>
      )}
      <p className="hint">Stand beim letzten Speichern des Servers, meist wenn jemand rausgeht. Im Discord zeigt die Karte „Bestenliste“ die Top 5.</p>
    </section>
  );
}
