import { Globe2, Play, Sparkles, Upload } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import type { MinecraftWorld, MinecraftWorlds } from '@mainframe/shared';
import { api, errorText, uploadFile } from '../../api/client.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { size } from '../../format.ts';
import { useMinecraft } from './context.ts';

export function WorldsPage() {
  const [worlds, setWorlds] = useState<MinecraftWorlds | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [switching, setSwitching] = useState<MinecraftWorld | null>(null);

  const load = useCallback(() => {
    api<MinecraftWorlds>('/api/minecraft/worlds').then(setWorlds, (e) => setError(errorText(e)));
  }, []);
  useEffect(load, [load]);

  return (
    <div className="stack">
      <section className="card stack" aria-labelledby="mc-world-title">
        <div className="mc-card-head">
          <h2 id="mc-world-title">Aktuelle Welt</h2>
          <button type="button" className="button button-primary" onClick={() => setCreating(true)} disabled={!worlds}>
            <Sparkles aria-hidden="true" size={16} />
            Neue Welt erzeugen
          </button>
        </div>
        {worlds?.current ? (
          <div className="mc-world">
            <Globe2 aria-hidden="true" size={20} />
            <span className="mc-world-name">{worlds.current.label ?? worlds.current.name}</span>
            {worlds.current.label && worlds.current.label !== worlds.current.name && <span className="secondary small mono">{worlds.current.name}</span>}
            <span className="secondary small mc-num">{size(worlds.current.size)}</span>
            {worlds.seed && <span className="secondary small mono">Seed {worlds.seed}</span>}
          </div>
        ) : (
          worlds && <p className="hint">Noch keine Welt. Beim nächsten Start erzeugt der Server eine{worlds.seed ? ` mit dem Seed ${worlds.seed}` : ''}.</p>
        )}
        {done && <p className="small success" role="status">{done}</p>}
        {error && <p className="error" role="alert">{error}</p>}
      </section>

      <section className="card stack" aria-labelledby="mc-old-title">
        <div>
          <h2 id="mc-old-title">Weitere Welten</h2>
          <p className="hint">Mainframe löscht keine Welt. Jede liegt als eigener Ordner im Serverordner und lässt sich wieder spielen.</p>
        </div>
        {worlds && worlds.old.length === 0 && <p className="hint">Noch keine. Lade eine hoch oder erzeuge eine neue.</p>}
        {worlds && worlds.old.length > 0 && (
          <ul className="mc-mods">
            {worlds.old.map((w) => (
              <li key={w.name}>
                <span className="mc-world-entry">
                  <span className="mc-mod-name">{w.label ?? w.name}</span>
                  {w.label && w.label !== w.name && <span className="secondary small mono">{w.name}</span>}
                </span>
                <span className="secondary small mc-num">{size(w.size)}</span>
                <button type="button" className="button" onClick={() => setSwitching(w)} aria-label={`${w.label ?? w.name} spielen`}>
                  <Play aria-hidden="true" size={14} />
                  Spielen
                </button>
              </li>
            ))}
          </ul>
        )}
        <WorldUpload
          onDone={() => {
            setDone(null);
            load();
          }}
        />
      </section>

      {switching && (
        <SwitchWorldDialog
          world={switching}
          onClose={() => setSwitching(null)}
          onDone={() => {
            setDone(`Jetzt läuft ${switching.label ?? switching.name}. Die vorige Welt liegt bei den weiteren Welten.`);
            setSwitching(null);
            load();
          }}
        />
      )}

      {creating && (
        <NewWorldDialog
          onClose={() => setCreating(false)}
          onDone={(archived) => {
            setCreating(false);
            setDone(archived ? `Neue Welt kommt. Die alte liegt jetzt in ${archived}.` : 'Neue Welt kommt beim nächsten Start.');
            load();
          }}
        />
      )}
    </div>
  );
}

function NewWorldDialog({ onClose, onDone }: { onClose: () => void; onDone: (archived: string | null) => void }) {
  const { app, reload, bumpEpoch } = useMinecraft();
  const [seed, setSeed] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = app.state === 'running' || app.state === 'restarting';

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ archived: string | null; started: boolean }>('/api/minecraft/world/new', { method: 'POST', body: JSON.stringify({ seed: seed.trim() }) });
      if (r.started) bumpEpoch();
      void reload();
      onDone(r.archived);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <Dialog title="Neue Welt erzeugen?" onClose={busy ? () => {} : onClose}>
      <div className="stack">
        <p className="secondary">
          Die aktuelle Welt wird nicht gelöscht, sondern umbenannt und beiseitegelegt.
          {running && ' Der Server stoppt dafür kurz und startet dann mit der neuen Welt.'}
        </p>
        <label className="field">
          <span>Seed (optional)</span>
          <input className="input mono" value={seed} maxLength={64} onChange={(e) => setSeed(e.target.value)} placeholder="leer = zufällig" disabled={busy} />
        </label>
        {busy && <p className="secondary" role="status">{running ? 'Server stoppt und speichert … das kann bis zu einer Minute dauern.' : 'Wird vorbereitet …'}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="button" className="button button-primary" onClick={() => void create()} disabled={busy}>
            Neue Welt erzeugen
          </button>
        </div>
      </div>
    </Dialog>
  );
}

/** Welt als .zip hochladen: mit Fortschritt, danach entpackt der Server sie in einen eigenen Ordner. */
function WorldUpload({ onDone }: { onDone: () => void }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const busy = progress !== null;

  async function upload(file: File | undefined) {
    if (!file || busy) return;
    setError(null);
    setAdded(null);
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setError('Nur .zip-Dateien gehen hier rein. Pack den Weltordner vorher als ZIP.');
      return;
    }
    setProgress(0);
    try {
      const r = await uploadFile<{ name: string; label: string | null }>(`/api/minecraft/worlds/upload?file=${encodeURIComponent(file.name)}`, file, {
        contentType: 'application/zip',
        onProgress: setProgress,
      });
      setAdded(r.label ?? r.name);
      onDone();
    } catch (err) {
      setError(errorText(err));
    }
    setProgress(null);
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void upload(e.dataTransfer?.files?.[0]);
  };

  return (
    <div className="stack">
      <div
        className="mc-drop"
        data-testid="world-drop"
        data-over={over}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        <Upload aria-hidden="true" size={22} />
        <span className="mc-num">
          {progress === null ? 'Welt als .zip hierher ziehen' : progress < 1 ? `Lädt hoch … ${Math.round(progress * 100)} %` : 'Wird entpackt …'}
        </span>
        <button type="button" className="button" onClick={() => input.current?.click()} disabled={busy}>
          Datei auswählen
        </button>
        <input
          ref={input}
          type="file"
          accept=".zip,application/zip"
          hidden
          aria-label="Welt auswählen"
          onChange={(e) => {
            void upload(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
      {progress !== null && (
        <div className="meter" role="progressbar" aria-label="Upload" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
          {progress < 1 ? <div className="meter-fill" style={{ width: `${progress * 100}%` }} /> : <div className="meter-indeterminate" />}
        </div>
      )}
      <p className="hint">Eine Java-Welt aus dem Ordner saves, als ZIP gepackt. Sie kommt dazu, die aktuelle Welt bleibt, wie sie ist.</p>
      {added && <p className="small success" role="status">{added} ist da. Mit „Spielen“ wechselst du zu ihr.</p>}
      {error && <p className="error small" role="alert">{error}</p>}
    </div>
  );
}

export function SwitchWorldDialog({ world, onClose, onDone }: { world: MinecraftWorld; onClose: () => void; onDone: () => void }) {
  const { app, reload, bumpEpoch } = useMinecraft();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = app.state === 'running' || app.state === 'restarting';
  const name = world.label ?? world.name;

  async function play() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ started: boolean }>('/api/minecraft/world/switch', { method: 'POST', body: JSON.stringify({ name: world.name }) });
      if (r.started) bumpEpoch();
      void reload();
      onDone();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <Dialog title={`${name} spielen?`} onClose={busy ? () => {} : onClose}>
      <div className="stack">
        <p className="secondary">
          Die aktuelle Welt bleibt erhalten und lässt sich später wieder spielen.
          {running && ' Der Server stoppt dafür kurz und startet dann mit dieser Welt.'}
        </p>
        {busy && <p className="secondary" role="status">{running ? 'Server stoppt und speichert … das kann bis zu einer Minute dauern.' : 'Wird umgestellt …'}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="button" className="button button-primary" onClick={() => void play()} disabled={busy}>
            Diese Welt spielen
          </button>
        </div>
      </div>
    </Dialog>
  );
}
