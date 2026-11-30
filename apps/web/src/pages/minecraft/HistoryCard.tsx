import { useEffect, useState } from 'react';
import { defaultPrefs, type MinecraftHistory } from '@mainframe/shared';
import { api } from '../../api/client.ts';
import { usePrefs } from '../../api/prefs.tsx';
import { BigChart } from '../../components/BigChart.tsx';
import { Choice } from '../settings/Row.tsx';

type Metric = 'players' | 'tps' | 'memMb';
type Hours = 6 | 24;

const METRICS: { value: Metric; label: string }[] = [
  { value: 'players', label: 'Spieler' },
  { value: 'tps', label: 'TPS' },
  { value: 'memMb', label: 'RAM' },
];
const RANGES: { value: Hours; label: string }[] = [
  { value: 6, label: '6 Stunden' },
  { value: 24, label: '24 Stunden' },
];

const de1 = (v: number) => v.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const mem = (mb: number) => (mb >= 1024 ? `${de1(mb / 1024)} GB` : `${Math.round(mb)} MB`);

/** Verlauf über den Tag: Spieler, TPS oder RAM. Misst einmal pro Minute, solange der Server läuft. */
export function HistoryCard() {
  const prefs = usePrefs().prefs ?? defaultPrefs;
  const [data, setData] = useState<MinecraftHistory | null>(null);
  const [failed, setFailed] = useState(false);
  const [metric, setMetric] = useState<Metric>('players');
  const [hours, setHours] = useState<Hours>(24);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let live = true;
    const load = () =>
      api<MinecraftHistory>(`/api/minecraft/history?hours=${hours}`).then(
        (r) => { if (live) { setData(r); setFailed(false); setNow(Date.now()); } },
        () => { if (live) setFailed(true); },
      );
    void load();
    const t = setInterval(() => void load(), 60_000);
    return () => { live = false; clearInterval(t); };
  }, [hours]);

  const points = data?.points ?? [];
  const measured = points.filter((p) => p[metric] !== null);
  const label = METRICS.find((m) => m.value === metric)!.label;
  const chart = {
    players: { format: (v: number) => `${Math.round(v)}`, max: Math.max(4, ...measured.map((p) => p.players ?? 0)) + 1, threshold: undefined },
    tps: { format: de1, max: 20, threshold: 15 },
    memMb: { format: mem, max: data?.memLimitMb ?? undefined, threshold: undefined },
  }[metric];

  return (
    <section className="card stack" aria-labelledby="mc-history-title">
      <div className="mc-arow">
        <h2 id="mc-history-title" className="mc-sched-title">Verlauf</h2>
        <Choice label="Zeitraum" value={hours} options={RANGES} onChange={setHours} />
      </div>
      <Choice label="Messwert" value={metric} options={METRICS} onChange={setMetric} />
      {failed && !data && <p className="hint">Der Verlauf lässt sich gerade nicht laden.</p>}
      {data && measured.length < 2 && (
        <p className="hint mc-pempty">Noch zu wenig gemessen. Mainframe schaut einmal pro Minute nach, solange der Server läuft.</p>
      )}
      {measured.length >= 2 && (
        <div className="detail-chart-card">
          <BigChart
            times={points.map((p) => p.at)}
            series={[{ name: label, tone: 'a', values: points.map((p) => p[metric]) }]}
            from={now - hours * 3600_000}
            to={now}
            max={chart.max}
            format={chart.format}
            threshold={chart.threshold}
            label={`${label} der letzten ${hours} Stunden`}
            timeZone={prefs.timeZone}
          />
        </div>
      )}
      {metric === 'tps' && measured.length >= 2 && <p className="hint">20 ist ideal. Unter der gestrichelten Linie kommt der Server nicht hinterher.</p>}
    </section>
  );
}
