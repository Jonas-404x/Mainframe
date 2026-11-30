import { Archive, HardDrive, RotateCcw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { MinecraftBackup, MinecraftBackups, MinecraftWorld } from '@mainframe/shared';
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

  return (
    <div className="stack">
      <section className="card stack" aria-labelledby="mc-backups-title">
        <div className="mc-card-head">
          <h2 id="mc-backups-title">Backups</h2>
          <button type="button" className="button button-primary" onClick={() => void backupNow()} disabled={!data?.diskMounted || busy || starting}>
            <Archive aria-hidden="true" size={16} />
            {busy ? 'Sichert …' : 'Jetzt sichern'}
          </button>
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

        {data && data.backups.length === 0 && data.diskMounted && !busy && (
          <p className="hint">Noch kein Backup. Sichere jetzt oder stell unter Zeitpläne ein tägliches Backup ein.</p>
        )}
        {data && data.backups.length > 0 && (
          <ul className="mc-mods" aria-label="Backups">
            {data.backups.map((b) => (
              <li key={b.name} className="mc-backup-row">
                <span className="mc-backup-when">
                  <span className="mc-num">{dateTime(Date.parse(b.at))}</span>
                  <span className="secondary small">{b.world}</span>
                </span>
                <span className="mc-pill">{b.kind === 'auto' ? 'Automatisch' : 'Von dir'}</span>
                <span className="secondary small mc-num">{size(b.bytes)}</span>
                <button type="button" className="button" onClick={() => setRestore(b)} disabled={busy} aria-label={`Backup vom ${dateTime(Date.parse(b.at))} wiederherstellen`}>
                  <RotateCcw aria-hidden="true" size={14} />
                  Wiederherstellen
                </button>
                <button type="button" className="button icon-button" onClick={() => setRemove(b)} disabled={busy} aria-label={`Backup vom ${dateTime(Date.parse(b.at))} löschen`}>
                  <Trash2 aria-hidden="true" size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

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
    <Dialog title="Backup wiederherstellen?" onClose={busy ? () => {} : onClose}>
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
            Wiederherstellen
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
