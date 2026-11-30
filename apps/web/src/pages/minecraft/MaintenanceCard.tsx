import { Hammer } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { MinecraftMaintenance } from '@mainframe/shared';
import { api, errorText } from '../../api/client.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { useMinecraft } from './context.ts';

const MAX = 60;

/** Wartungsmodus: nur Admins und Whitelist dürfen rein, die Serverliste zeigt „Wartung“. */
export function MaintenanceCard({ onChange }: { onChange?: () => void }) {
  const { app, busy: serverBusy, act } = useMinecraft();
  const [m, setM] = useState<MinecraftMaintenance | null>(null);
  const [text, setText] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = app.state === 'running';

  useEffect(() => {
    api<MinecraftMaintenance>('/api/minecraft/maintenance').then(
      (r) => { setM(r); setText(r.message); },
      (e) => setError(errorText(e)),
    );
  }, []);

  async function send(on: boolean) {
    setBusy(true);
    setError(null);
    try {
      const r = await api<MinecraftMaintenance>('/api/minecraft/maintenance', { method: 'PUT', body: JSON.stringify({ on, message: text.trim() }) });
      setM(r);
      setText(r.message);
      setAsking(false);
      onChange?.();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  // Ohne Antwort (älterer Server) die Karte einfach weglassen.
  if (!m) return null;
  const tooLong = [...text.trim()].length > MAX;

  return (
    <section className="card stack mc-maint" data-on={m.on || undefined} aria-labelledby="mc-maint-title">
      <div className="mc-maint-head">
        <span className="mc-maint-icon" aria-hidden="true"><Hammer size={18} /></span>
        <div className="mc-maint-text">
          <h2 id="mc-maint-title" className="mc-maint-title">{m.on ? 'Wartung läuft' : 'Wartungsmodus'}</h2>
          <p className="hint">
            {m.on
              ? `Seit ${new Date(m.since!).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr. Nur Admins und Leute auf der Whitelist kommen rein.`
              : 'Nur Admins und Leute auf der Whitelist kommen rein. Alle anderen fliegen raus und sehen deinen Hinweis.'}
          </p>
        </div>
        {m.on ? (
          <button type="button" className="button button-primary" onClick={() => void send(false)} disabled={busy}>Wartung beenden</button>
        ) : (
          <button type="button" className="button" onClick={() => setAsking(true)} disabled={busy}>Wartung starten</button>
        )}
      </div>
      {m.on && m.restartNeeded && running && (
        <p className="hint mc-maint-note">
          Die Beschreibung in der Serverliste wechselt nach einem Neustart.{' '}
          <button type="button" className="button" onClick={() => void act('restart')} disabled={serverBusy}>Jetzt neu starten</button>
        </p>
      )}
      {error && !asking && <p className="error" role="alert">{error}</p>}
      {asking && (
        <Dialog title="Wartung starten?" onClose={busy ? () => {} : () => setAsking(false)}>
          <div className="stack">
            <p className="secondary">
              Wer kein Admin und nicht auf der Whitelist ist, {running ? 'fliegt jetzt raus und ' : ''}kommt nicht mehr rein. Beim Beenden stellt Mainframe alles wieder her.
            </p>
            <label className="field">
              <span>Hinweis für die Spieler</span>
              <input className="input" value={text} maxLength={MAX + 10} onChange={(e) => setText(e.target.value)} disabled={busy} aria-invalid={tooLong || undefined} />
            </label>
            <p className="hint">{[...text.trim()].length} / {MAX} Zeichen. Steht in der Serverliste und beim Rauswurf.</p>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="dialog-actions">
              <button type="button" className="button" onClick={() => setAsking(false)} disabled={busy}>Abbrechen</button>
              <button type="button" className="button button-primary" onClick={() => void send(true)} disabled={busy || tooLong}>Wartung starten</button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}
