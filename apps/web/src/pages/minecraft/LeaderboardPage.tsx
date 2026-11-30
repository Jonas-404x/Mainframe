import { Crown, TrendingUp } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { MinecraftLeaderboard, MinecraftLeaderboardEntry, MinecraftPlayerStats } from '@mainframe/shared';
import { api, errorText } from '../../api/client.ts';
import { useUrlState } from '../../api/useUrlState.ts';
import { Select } from '../../components/Select.tsx';
import { count, uptime } from '../../format.ts';
import { AdvancementsCard } from './AdvancementsCard.tsx';
import { useMinecraft } from './context.ts';
import { PlayerHead } from './PlayersPage.tsx';

type Key = keyof MinecraftPlayerStats;
type Cat = { key: Key; label: string; record: string; fmt: (v: number) => string; total: (v: number) => string };
const km = (v: number) => `${v.toLocaleString('de-DE', { maximumFractionDigits: 1 })} km`;
const hours = (v: number) => `${Math.round(v / 3600).toLocaleString('de-DE')} Std.`;
const CATS: Cat[] = [
  { key: 'playTimeSeconds', label: 'Spielzeit', record: 'Längste Spielzeit', fmt: uptime, total: hours },
  { key: 'blocksMined', label: 'Abgebaut', record: 'Meiste Blöcke', fmt: count, total: count },
  { key: 'mobKills', label: 'Mobs', record: 'Meiste Mobs', fmt: count, total: count },
  { key: 'distanceKm', label: 'Strecke', record: 'Weiteste Strecke', fmt: km, total: km },
  { key: 'jumps', label: 'Sprünge', record: 'Meiste Sprünge', fmt: count, total: count },
  { key: 'deaths', label: 'Tode', record: 'Meiste Tode', fmt: count, total: count },
  { key: 'playerKills', label: 'PvP', record: 'Meiste PvP-Kills', fmt: count, total: count },
];
// Wer man selbst ist, merkt sich dieses Gerät.
const ME_KEY = 'mainframe.minecraft.me';
const readMe = () => { try { return localStorage.getItem(ME_KEY) ?? ''; } catch { return ''; } };

const rank = (list: MinecraftLeaderboardEntry[], key: Key) =>
  list.filter((p) => p.stats[key] > 0).sort((a, b) => b.stats[key] - a.stats[key] || a.name.localeCompare(b.name, 'de'));

export function LeaderboardPage() {
  const { logEpoch } = useMinecraft();
  const [data, setData] = useState<MinecraftLeaderboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cat, setCat] = useUrlState<Key>('kategorie', 'playTimeSeconds', (v) => CATS.some((c) => c.key === v));
  const [me, setMeState] = useState(readMe);
  const setMe = (v: string) => { setMeState(v); try { localStorage.setItem(ME_KEY, v); } catch { /* egal */ } };

  useEffect(() => {
    api<MinecraftLeaderboard>('/api/minecraft/leaderboard').then(setData, (e) => setError(errorText(e)));
  }, [logEpoch]);

  const c = CATS.find((x) => x.key === cat)!;
  const players = useMemo(() => data?.players ?? [], [data]);
  const ranked = useMemo(() => rank(players, cat), [players, cat]);
  const best = ranked[0]?.stats[cat] ?? 0;
  const mePos = ranked.findIndex((p) => p.uuid === me);

  return (
    <div className="mc-lb-page">
      <section className="card stack mc-lb-main" aria-labelledby="mc-lb-title">
        <h2 id="mc-lb-title" className="sr-only">Bestenliste</h2>
        <div className="mc-ptabs" role="tablist" aria-label="Kategorie">
          {CATS.map((x) => (
            <button key={x.key} type="button" role="tab" className="mc-ptab" aria-selected={cat === x.key} onClick={() => setCat(x.key)}>{x.label}</button>
          ))}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {!data && !error && <p className="hint">Wird geladen …</p>}
        {data && ranked.length === 0 && <p className="hint mc-pempty">Noch keine Werte. Der Server schreibt die Statistik, wenn jemand rausgeht.</p>}
        {ranked.length > 0 && <Podium top={ranked.slice(0, 3)} cat={c} me={me} />}
        {ranked.length > 3 && (
          <ol className="mc-lb" aria-label={`Bestenliste ${c.label}`} start={4}>
            {ranked.slice(3).map((p, i) => <Row key={p.uuid} p={p} pos={i + 4} cat={c} best={best} me={p.uuid === me} />)}
          </ol>
        )}
        {mePos >= 3 && <p className="mc-lb-me-note">Du stehst auf <strong className="mc-num">Platz {mePos + 1}</strong> von {ranked.length}.</p>}
        <div className="mc-lb-foot">
          <p className="hint">Stand beim letzten Speichern des Servers, meist wenn jemand rausgeht.</p>
          {players.length > 0 && (
            <label className="mc-lb-mepick">
              <span className="hint">Du bist</span>
              <Select ariaLabel="Wer du bist" value={me} options={[{ value: '', label: 'Niemand' }, ...players.map((p) => ({ value: p.uuid, label: p.name }))]} onChange={setMe} />
            </label>
          )}
        </div>
      </section>

      {data && players.length > 0 && (
        <aside className="mc-lb-side" aria-label="Rekorde und Summen">
          <Records players={players} onPick={setCat} />
          <Totals players={players} />
          <Risers data={data} cat={c} />
        </aside>
      )}
      {players.length > 1 && <Compare players={players} me={me} />}
      <div className="mc-lb-feed"><AdvancementsCard epoch={logEpoch} /></div>
    </div>
  );
}

function Podium({ top, cat, me }: { top: MinecraftLeaderboardEntry[]; cat: Cat; me: string }) {
  // Platz 2 links, 1 in der Mitte, 3 rechts.
  const slots: [MinecraftLeaderboardEntry | undefined, number][] = [[top[1], 2], [top[0], 1], [top[2], 3]];
  return (
    <ol className="mc-podium" aria-label={`Top 3 ${cat.label}`}>
      {slots.map(([p, pos]) =>
        p ? (
          <li key={p.uuid} className="mc-podium-slot" data-pos={pos} data-me={p.uuid === me || undefined} aria-label={`Platz ${pos}: ${p.name}, ${cat.fmt(p.stats[cat.key])}`}>
            {pos === 1 && <Crown className="mc-podium-crown" aria-hidden="true" size={22} />}
            <PlayerHead name={p.name} uuid={p.uuid} size={pos === 1 ? 64 : 48} />
            <span className="mc-podium-name">{p.name}</span>
            <span className="mc-podium-value mc-num">{cat.fmt(p.stats[cat.key])}</span>
            <span className="mc-podium-step mc-num" aria-hidden="true">{pos}</span>
          </li>
        ) : (
          <li key={`leer-${pos}`} className="mc-podium-slot mc-podium-empty" data-pos={pos} aria-hidden="true"><span className="mc-podium-step" /></li>
        ),
      )}
    </ol>
  );
}

function Row({ p, pos, cat, best, me }: { p: MinecraftLeaderboardEntry; pos: number; cat: Cat; best: number; me: boolean }) {
  return (
    <li className="mc-lb-row" data-me={me || undefined}>
      <span className="mc-lb-rank mc-num">{pos}</span>
      <PlayerHead name={p.name} uuid={p.uuid} size={32} />
      <span className="mc-lb-name">{p.name}{me && <span className="mc-lb-you"> · du</span>}</span>
      <span className="mc-lb-bar" aria-hidden="true"><span style={{ width: `${Math.max(2, (p.stats[cat.key] / best) * 100)}%` }} /></span>
      <span className="mc-lb-value mc-num">{cat.fmt(p.stats[cat.key])}</span>
    </li>
  );
}

function Records({ players, onPick }: { players: MinecraftLeaderboardEntry[]; onPick: (k: Key) => void }) {
  return (
    <section className="card stack mc-lb-card" aria-labelledby="mc-lb-records">
      <h3 id="mc-lb-records" className="mc-lb-card-title">Rekorde</h3>
      <ul className="mc-lb-records">
        {CATS.map((c) => {
          const top = rank(players, c.key)[0];
          return (
            <li key={c.key}>
              <button type="button" className="mc-lb-record" onClick={() => onPick(c.key)} disabled={!top}>
                <span className="hint">{c.record}</span>
                {top ? (
                  <span className="mc-lb-record-who">
                    <PlayerHead name={top.name} uuid={top.uuid} size={20} />
                    <span className="mc-lb-name">{top.name}</span>
                    <span className="mc-num mc-lb-record-val">{c.fmt(top.stats[c.key])}</span>
                  </span>
                ) : <span className="secondary small">noch keiner</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Totals({ players }: { players: MinecraftLeaderboardEntry[] }) {
  const sum = (k: Key) => players.reduce((a, p) => a + p.stats[k], 0);
  const shown: Key[] = ['playTimeSeconds', 'blocksMined', 'distanceKm', 'mobKills', 'deaths'];
  return (
    <section className="card stack mc-lb-card" aria-labelledby="mc-lb-totals">
      <h3 id="mc-lb-totals" className="mc-lb-card-title">Server gesamt</h3>
      <dl className="mc-lb-totals">
        <div><dt>Spieler</dt><dd className="mc-num">{count(players.length)}</dd></div>
        {shown.map((k) => {
          const c = CATS.find((x) => x.key === k)!;
          return <div key={k}><dt>{c.label}</dt><dd className="mc-num">{c.total(sum(k))}</dd></div>;
        })}
      </dl>
    </section>
  );
}

function Risers({ data, cat }: { data: MinecraftLeaderboard; cat: Cat }) {
  const base = data.baseline;
  const gains = base
    ? data.players
        .map((p) => ({ p, gain: p.stats[cat.key] - (base.stats[p.uuid]?.[cat.key] ?? 0) }))
        .filter((x) => x.gain > 0)
        .sort((a, b) => b.gain - a.gain)
        .slice(0, 3)
    : [];
  const since = base ? new Date(`${base.day}T12:00:00`).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' }) : '';
  return (
    <section className="card stack mc-lb-card" aria-labelledby="mc-lb-risers">
      <h3 id="mc-lb-risers" className="mc-lb-card-title"><TrendingUp aria-hidden="true" size={16} />Aufsteiger · {cat.label}</h3>
      {!base && <p className="hint">Ab morgen steht hier, wer seit heute am meisten aufgeholt hat.</p>}
      {base && gains.length === 0 && <p className="hint">Seit {since} hat sich hier nichts getan.</p>}
      {gains.length > 0 && (
        <>
          <ol className="mc-lb-risers">
            {gains.map(({ p, gain }) => (
              <li key={p.uuid}>
                <PlayerHead name={p.name} uuid={p.uuid} size={20} />
                <span className="mc-lb-name">{p.name}</span>
                <span className="mc-num mc-lb-gain">+{cat.fmt(gain)}</span>
              </li>
            ))}
          </ol>
          <p className="hint">Seit {since}.</p>
        </>
      )}
    </section>
  );
}

function Compare({ players, me }: { players: MinecraftLeaderboardEntry[]; me: string }) {
  const opts = players.map((p) => ({ value: p.uuid, label: p.name }));
  const first = players.find((p) => p.uuid === me)?.uuid ?? players[0]!.uuid;
  const [a, setA] = useState(first);
  const [b, setB] = useState(() => players.find((p) => p.uuid !== first)!.uuid);
  const pa = players.find((p) => p.uuid === a) ?? players[0]!;
  const pb = players.find((p) => p.uuid === b) ?? players[1]!;
  return (
    <section className="card stack mc-lb-compare" aria-labelledby="mc-lb-cmp">
      <h3 id="mc-lb-cmp" className="mc-lb-card-title">Vergleich</h3>
      <div className="mc-cmp-head">
        <div className="mc-cmp-who"><PlayerHead name={pa.name} uuid={pa.uuid} size={40} /><Select ariaLabel="Erster Spieler" value={pa.uuid} options={opts} onChange={setA} /></div>
        <span className="mc-cmp-vs" aria-hidden="true">vs</span>
        <div className="mc-cmp-who mc-cmp-right"><Select ariaLabel="Zweiter Spieler" value={pb.uuid} options={opts} onChange={setB} /><PlayerHead name={pb.name} uuid={pb.uuid} size={40} /></div>
      </div>
      <table className="mc-cmp">
        <caption className="sr-only">{pa.name} und {pb.name} im Vergleich</caption>
        <tbody>
          {CATS.map((c) => {
            const x = pa.stats[c.key];
            const y = pb.stats[c.key];
            return (
              <tr key={c.key}>
                <td className="mc-num" data-win={x > y || undefined}>{c.fmt(x)}</td>
                <th scope="row">
                  {c.label}
                  <span className="mc-cmp-bar" aria-hidden="true"><span style={{ width: `${x + y ? (x / (x + y)) * 100 : 50}%` }} /></span>
                </th>
                <td className="mc-num" data-win={y > x || undefined}>{c.fmt(y)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
