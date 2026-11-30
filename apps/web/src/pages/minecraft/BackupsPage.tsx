import { Archive, CalendarClock, HardDrive, RotateCcw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { MinecraftBackup, MinecraftBackupDay, MinecraftBackups, MinecraftWorld } from '@mainframe/shared';
import { api, errorText } from '../../api/client.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { dateTime, size } from '../../format.ts';
import { SwitchWorldDialog } from './WorldsPage.tsx';

/** Große Platten lieber in TB. */
const free = (b: number) => (b >= 1e12 ? `${(b / 1e12).toLocaleString('de-DE', { maximumFractionDigits: 1 })} TB` : size(b));

export function BackupsPage() {
  const [data, setData] = useState<MinecraftBackups | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [restore, setRestore] = useState<MinecraftBackup | null>(null);
  const [remove, setRemove] = useState<MinecraftBackup | null>(null);
  const [play, setPlay] = useState<MinecraftWorld | null>(null);

  const load = useCallback(() => {
    api<MinecraftBackups>('/api/minecraft/backups').then((r) => { setData(r); setError(null); }, (e) => setError(errorText(e)));
  }, []);
  useEffect(load, [load]);
  // Während ein Backup läuft, alle zwei Sekunden nachsehen.
  useEffect(() => {
    if (!data?.busy) return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [data?.busy, load]);

  async function backupNow() {
    setStarting(true);
    setMsg(null);
    setError(null);
    try {
      await api('/api/minecraft/backups', { method: 'POST' });
      setData((d) => (d ? { ...d, busy: true } : d));
      setMsg('Backup läuft. Der Server spielt dabei normal weiter.');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setStarting(false);
    }
  }

  const busy = data?.busy ?? false;
  const latest = data?.backups[0];
  const empty = !!data && data.backups.length === 0 && data.diskMounted && !busy;
  const total = data?.backups.reduce((n, b) => n + b.bytes, 0) ?? 0;
  const canBackup = !!data?.diskMounted && !busy && !starting;
  const days = data?.days ?? [];

  return (
    <div className="stack">
      <section className="card stack" aria-labelledby="mc-backups-title">
        <div className="mc-card-head">
          <h2 id="mc-backups-title">Backups</h2>
          {!empty && (
            <button type="button" className="button button-primary" onClick={() => void backupNow()} disabled={!canBackup}>
              <Archive aria-hidden="true" size={16} />
              {busy ? 'Sichert …' : 'Jetzt sichern'}
            </button>
          )}
        </div>
        {data && (data.diskMounted ? (
          <p className="mc-backup-disk secondary small">
            <HardDrive aria-hidden="true" size={16} />
            <span>USB-Festplatte{data.freeBytes !== null ? `, ${free(data.freeBytes)} frei` : ''}. Auf dem PC unter {data.folder}.</span>
          </p>
        ) : (
          <p className="error" role="alert">Die USB-Festplatte ist gerade nicht eingebunden. Ohne sie macht Mainframe keine Backups.</p>
        ))}
        {busy && <p className="secondary" role="status">Backup läuft …</p>}
        {!busy && msg && latest && <p className="small success" role="status">Gesichert: {dateTime(Date.parse(latest.at))}, {size(latest.bytes)}.</p>}
        {data?.lastError && !busy && <p className="error" role="alert">Letztes Backup ging nicht: {data.lastError}</p>}
        {error && <p className="error" role="alert">{error}</p>}
      </section>

      {empty && (
        <section className="card mc-backup-empty" aria-labelledby="mc-backups-empty">
          <span className="mc-backup-empty-icon" aria-hidden="true"><Archive size={22} /></span>
          <h3 id="mc-backups-empty">Noch kein Backup</h3>
          <div className="mc-backup-empty-actions">
            <button type="button" className="button button-primary" onClick={() => void backupNow()} disabled={!canBackup}>
              <Archive aria-hidden="true" size={16} />
              Jetzt sichern
            </button>
            <Link className="button" to="/minecraft/zeitplaene">
              <CalendarClock aria-hidden="true" size={16} />
              Zeitpläne
            </Link>
          </div>
        </section>
      )}

      {data && (
        <div className="mc-tiles mc-backup-tiles" role="list" aria-label="Überblick">
          <Stat label="Backups" value={String(data.backups.length)} />
          <Stat label="Zusammen" value={data.backups.length > 0 ? size(total) : '–'} />
          <Stat label="Letztes" value={latest ? dateTime(Date.parse(latest.at)) : '–'} />
          <Stat
            label="Nächstes"
            value={data.nextBackupAt ? dateTime(Date.parse(data.nextBackupAt)) : 'Aus'}
            extra={data.nextBackupAt ? undefined : <Link className="small" to="/minecraft/zeitplaene">Zeitplan einstellen</Link>}
          />
        </div>
      )}

      {data?.diskMounted && data.totalBytes != null && data.freeBytes != null && (
        <DiskBar total={data.totalBytes} free={data.freeBytes} backups={total} />
      )}

      {days.length > 0 && <DayStrip days={days} />}

      {data && data.backups.length > 0 && (
        <section className="card stack" aria-labelledby="mc-backups-list">
          <h3 id="mc-backups-list" className="mc-sub">Alle Backups</h3>
          <ul className="mc-mods" aria-label="Backups">
            {data.backups.map((b) => (
              <li key={b.name} className="mc-backup-row">
                <span className="mc-backup-when">
                  <span className="mc-num">{dateTime(Date.parse(b.at))}</span>
                  <span className="secondary small">{b.world}</span>
                </span>
                <span className="mc-pill">{b.kind === 'auto' ? 'Geplant' : 'Von Hand'}</span>
                <span className="secondary small mc-num mc-backup-size">{size(b.bytes)}</span>
                <button type="button" className="button" onClick={() => setRestore(b)} disabled={busy} aria-label={`Backup vom ${dateTime(Date.parse(b.at))} zurückholen`}>
                  <RotateCcw aria-hidden="true" size={14} />
                  Zurückholen
                </button>
                <button type="button" className="button icon-button" onClick={() => setRemove(b)} disabled={busy} aria-label={`Backup vom ${dateTime(Date.parse(b.at))} löschen`}>
                  <Trash2 aria-hidden="true" size={16} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {restore && (
        <RestoreDialog
          backup={restore}
          onClose={() => setRestore(null)}
          onDone={(world) => { setRestore(null); setPlay(world); load(); }}
        />
      )}
      {remove && (
        <DeleteDialog
          backup={remove}
          onClose={() => setRemove(null)}
          onDone={() => { setRemove(null); setMsg(null); load(); }}
        />
      )}
      {play && <SwitchWorldDialog world={play} onClose={() => setPlay(null)} onDone={() => setPlay(null)} />}
    </div>
  );
}

function Stat({ label, value, extra }: { label: string; value: string; extra?: ReactNode }) {
  return (
    <div className="card mc-tile" role="listitem">
      <span className="hint">{label}</span>
      <span className="mc-tile-value mc-num">{value}</span>
      {extra}
    </div>
  );
}

/** Belegung der USB-Festplatte: Backups, alles andere, frei. Nur Zahlen, die Platte selbst bleibt unberührt. */
export function DiskBar({ total, free: freeB, backups }: { total: number; free: number; backups: number }) {
  if (total <= 0) return null;
  const other = Math.max(0, total - freeB - backups);
  const pct = (n: number) => `${Math.min(100, (n / total) * 100)}%`;
  return (
    <section className="card stack" aria-labelledby="mc-disk-title">
      <div className="mc-card-head">
        <h3 id="mc-disk-title" className="mc-sub">USB-Festplatte</h3>
        <span className="secondary small mc-num">{free(total)} insgesamt</span>
      </div>
      <div className="mc-disk-bar" role="img" aria-label={`Backups ${size(backups)}, andere Daten ${free(other)}, frei ${free(freeB)}`}>
        {backups > 0 && <span className="mc-disk-seg" data-part="backups" style={{ width: pct(backups) }} />}
        <span className="mc-disk-seg" data-part="other" style={{ width: pct(other) }} />
      </div>
      <ul className="mc-disk-legend small" aria-hidden="true">
        <li data-part="backups"><span className="mc-disk-key" />Backups <span className="mc-num secondary">{size(backups)}</span></li>
        <li data-part="other"><span className="mc-disk-key" />Andere Daten <span className="mc-num secondary">{free(other)}</span></li>
        <li data-part="free"><span className="mc-disk-key" />Frei <span className="mc-num secondary">{free(freeB)}</span></li>
      </ul>
    </section>
  );
}

const STATE_TEXT: Record<MinecraftBackupDay['state'], string> = { ok: 'gesichert', failed: 'fehlgeschlagen', none: 'kein Backup' };

const dayLabel = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y!, m! - 1, day!).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
};

/** Die letzten Tage als Punkte, ältester links. */
export function DayStrip({ days }: { days: MinecraftBackupDay[] }) {
  const last = days.length - 1;
  return (
    <section className="card stack" aria-labelledby="mc-days-title">
      <h3 id="mc-days-title" className="mc-sub">Letzte {days.length} Tage</h3>
      <ol className="mc-days" aria-label={`Letzte ${days.length} Tage`}>
        {days.map((d, i) => (
          <li key={d.day} className="mc-day" data-state={d.state} title={`${dayLabel(d.day)}: ${STATE_TEXT[d.state]}`} aria-label={`${dayLabel(d.day)}: ${STATE_TEXT[d.state]}`}>
            <span className="mc-day-dot" aria-hidden="true" />
          </li>
        ))}
      </ol>
      <div className="mc-days-ends hint small" aria-hidden="true">
        <span>{days[0] ? dayLabel(days[0].day) : ''}</span>
        <span>{last >= 0 ? 'Heute' : ''}</span>
      </div>
    </section>
  );
}

function RestoreDialog({ backup, onClose, onDone }: { backup: MinecraftBackup; onClose: () => void; onDone: (w: MinecraftWorld) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ name: string; label: string | null }>(`/api/minecraft/backups/${encodeURIComponent(backup.name)}/restore`, { method: 'POST' });
      onDone({ name: r.name, label: r.label, size: backup.bytes } as MinecraftWorld);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }
  return (
    <Dialog title="Backup zurückholen?" onClose={busy ? () => {} : onClose}>
      <div className="stack">
        <p className="secondary">
          Das Backup vom {dateTime(Date.parse(backup.at))} wird als eigene Welt angelegt. Die aktuelle Welt bleibt, wie sie ist.
          Danach kannst du entscheiden, ob du sie spielst.
        </p>
        {busy && <p className="secondary" role="status">Wird entpackt …</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose} disabled={busy}>Abbrechen</button>
          <button type="button" className="button button-primary" onClick={() => void run()} disabled={busy}>
            <RotateCcw aria-hidden="true" size={16} />
            Zurückholen
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function DeleteDialog({ backup, onClose, onDone }: { backup: MinecraftBackup; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/minecraft/backups/${encodeURIComponent(backup.name)}`, { method: 'DELETE' });
      onDone();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }
  return (
    <Dialog title="Backup löschen?" onClose={busy ? () => {} : onClose}>
      <div className="stack">
        <p className="secondary">Das Backup vom {dateTime(Date.parse(backup.at))} ({size(backup.bytes)}) ist danach weg. Die Welten auf dem Server bleiben.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose} disabled={busy}>Abbrechen</button>
          <button type="button" className="button button-destructive" onClick={() => void run()} disabled={busy}>
            <Trash2 aria-hidden="true" size={16} />
            {busy ? '…' : 'Löschen'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
