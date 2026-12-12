import { Archive, Download, HardDrive, Library, Music, Play } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { ZunoStatus } from '@mainframe/shared';
import { api } from '../api/client.ts';
import { StatCard, type StatStatus } from '../components/StatCard.tsx';
import { count, size, uptime } from '../format.ts';

const POLL_MS = 30_000;
const DAY = 86_400_000;
const TONE = { ok: 'ok', warn: 'warn', bad: 'problem' } as const;

/** „vor 3 Std.“ für Zeitpunkte in der Vergangenheit. */
export function ago(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 90) return 'gerade eben';
  if (s < 5400) return `vor ${Math.round(s / 60)} Min.`;
  if (s < 2 * 86400) return `vor ${Math.round(s / 3600)} Std.`;
  return `vor ${Math.round(s / 86400)} Tagen`;
}

/** Die Zeile oben: läuft, antwortet nicht, gestoppt. */
export function headline(z: ZunoStatus, now: number): { text: string; tone: 'ok' | 'warn' | 'bad' } {
  if (!z.service.active) return { text: z.service.state === 'failed' ? 'Zuno ist abgestürzt' : 'Zuno ist gestoppt', tone: 'bad' };
  if (!z.health) return { text: 'Zuno läuft, antwortet aber nicht', tone: 'warn' };
  const since = z.service.since ? ` seit ${uptime(Math.round((now - z.service.since) / 1000))}` : '';
  return { text: `Zuno läuft${since}`, tone: 'ok' };
}

/** Seite „Zuno“: der Musikserver auf diesem Gerät, nur zum Anschauen. */
export function Zuno() {
  const [z, setZ] = useState<ZunoStatus | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      setZ(await api<ZunoStatus>('/api/zuno'));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  const now = Date.now();
  if (z && !z.installed) {
    return (
      <section className="page">
        <h1>Zuno</h1>
        <p className="hint">Zuno ist auf diesem Gerät nicht eingerichtet.</p>
      </section>
    );
  }

  const head = z ? headline(z, now) : null;
  const loading = !z && !failed;
  const error = failed && !z ? 'Nicht abrufbar' : null;
  const common = { loading, error };
  const lib = z?.library;
  const disk = z?.disk;
  const usedPct = disk && disk.total > 0 ? ((disk.total - disk.free) / disk.total) * 100 : undefined;
  const diskStatus: StatStatus = disk ? (disk.free < 20e9 ? 'danger' : disk.free < 60e9 ? 'warn' : 'ok') : 'ok';
  const backupOld = z?.backup?.last != null && now - z.backup.last > 2 * DAY;
  const dl = z?.downloads;
  const dlValue = dl && (dl.jobs > 0 ? `${count(dl.queued)} in Warteschlange` : `${count(dl.today)} heute`);
  const dlDetail = dl && [
    dl.jobs > 0 && (dl.etaSeconds != null ? `noch ca. ${uptime(dl.etaSeconds)}` : 'Restzeit wird berechnet'),
    dl.songsPerMinute != null && `${dl.songsPerMinute.toLocaleString('de-DE')} Songs/Min.`,
    `${count(dl.today)} heute geladen`,
  ].filter(Boolean).join(' · ');

  return (
    <section className="page">
      <h1>Zuno</h1>
      <p className={`zuno-head status-${head ? TONE[head.tone] : "unknown"}`} role="status">
        <span className="status-dot" aria-hidden="true" />
        {head ? head.text : failed ? 'Status gerade nicht abrufbar' : 'Wird geprüft …'}
        {z?.health && <span className="hint"> · Version {z.health.version}, antwortet in {z.health.ms} ms</span>}
      </p>
      <div className="grid">
        <StatCard icon={Library} label="Songs" {...common} value={lib && count(lib.songs)}
          detail={lib && `${count(lib.artists)} Künstler, ${count(lib.albums)} Alben, ${size(lib.bytes)}${lib.blocked ? `, ${count(lib.blocked)} gesperrt` : ''}`} />
        <StatCard icon={Play} label="Wiedergaben" {...common} value={z?.plays && `${count(z.plays.today)} heute`}
          detail={z?.plays && `${count(z.plays.week)} in den letzten 7 Tagen`} />
        <StatCard icon={Music} label="Bibliothek" {...common} value={lib && `${count(lib.playlists)} Playlists`}
          detail={lib && `${count(lib.accounts)} ${lib.accounts === 1 ? 'Konto' : 'Konten'}${z?.lastSong ? `, letzter Song ${ago(z.lastSong, now)}` : ''}`} />
        <StatCard icon={HardDrive} label="Musik-Platte" {...common} status={diskStatus} load={usedPct} meter
          value={disk && `${size(disk.free)} frei`} detail={disk ? `von ${size(disk.total)}` : z ? 'Platte nicht eingehängt' : undefined} />
        <StatCard icon={Archive} label="Sicherung" {...common} status={backupOld ? 'warn' : 'ok'}
          value={z?.backup ? (z.backup.last ? ago(z.backup.last, now) : 'noch keine') : z ? 'nicht lesbar' : undefined}
          detail={z?.backup && `${count(z.backup.count)} ${z.backup.count === 1 ? 'Kopie' : 'Kopien'} der Datenbank`} />
        <StatCard icon={Download} label="Downloads" {...common} value={dl && dlValue} detail={dlDetail || undefined} />
      </div>
      {dl && dl.active.length > 0 && (
        <ul className="zuno-jobs" aria-label="Laufende Downloads">
          {dl.active.map((j, i) => (
            <li key={i}>
              <strong>{j.name ?? 'Link'}</strong>
              <span className="hint">
                {j.who} · {j.done} von {j.total} fertig · {j.state === 'queued' ? 'wartet' : j.state === 'resolving' ? 'liest Liste' : 'lädt'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}