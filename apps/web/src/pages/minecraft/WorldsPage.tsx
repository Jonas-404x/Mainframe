import { Globe2, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { MinecraftWorlds } from '@mainframe/shared';
import { api, errorText } from '../../api/client.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { size } from '../../format.ts';
import { useMinecraft } from './context.ts';

export function WorldsPage() {
  const [worlds, setWorlds] = useState<MinecraftWorlds | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [done, setDone] = useState<string | null>(null);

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
            <span className="mc-world-name">{worlds.current.name}</span>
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
          <h2 id="mc-old-title">Alte Welten</h2>
          <p className="hint">Mainframe löscht keine Welt. Alte Welten liegen als Ordner im Serverordner. Zurückholen kommt später.</p>
        </div>
        {worlds && worlds.old.length === 0 && <p className="hint">Noch keine.</p>}
        {worlds && worlds.old.length > 0 && (
          <ul className="mc-mods">
            {worlds.old.map((w) => (
              <li key={w.name}>
                <span className="mc-mod-name mono">{w.name}</span>
                <span className="secondary small mc-num">{size(w.size)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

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
