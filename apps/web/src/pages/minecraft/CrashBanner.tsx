import { TriangleAlert, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { AppState, MinecraftCrash } from '@mainframe/shared';
import { api } from '../../api/client.ts';

const when = (iso: string) => new Date(iso).toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' });

/** Zeigt den letzten Absturz in einfachen Worten: was passiert ist, wer schuld ist, was hilft. */
export function CrashBanner({ state }: { state: AppState }) {
  const [crash, setCrash] = useState<MinecraftCrash | null>(null);

  useEffect(() => {
    let live = true;
    const load = () => api<{ crash: MinecraftCrash | null }>('/api/minecraft/crash').then((r) => { if (live) setCrash(r.crash); }, () => {});
    void load();
    const t = setInterval(() => void load(), 60_000);
    return () => { live = false; clearInterval(t); };
  }, [state]);

  if (!crash) return null;
  const dismiss = async () => {
    setCrash(null);
    await api('/api/minecraft/crash/dismiss', { method: 'POST', body: JSON.stringify({ id: crash.id }) }).catch(() => {});
  };
  // Ein Startfehler bleibt stehen, bis der Server wieder läuft.
  const canDismiss = crash.source === 'crash-report';
  return (
    <section className="mc-crash" role="alert" aria-labelledby="mc-crash-title">
      <TriangleAlert className="mc-crash-icon" aria-hidden="true" size={20} />
      <div className="mc-crash-body">
        <h2 id="mc-crash-title" className="mc-crash-title">
          {crash.source === 'log' ? 'Der Server startet nicht: ' : 'Absturz: '}{crash.title}
        </h2>
        <p className="mc-crash-text">{crash.detail}</p>
        <p className="mc-crash-text"><strong>Was hilft:</strong> {crash.fix}</p>
        <p className="small secondary">
          {crash.source === 'crash-report' ? `${when(crash.at)}` : 'Gerade eben'}
          {crash.recent > 1 && ` · ${crash.recent}-mal in den letzten 24 Stunden`}
          {crash.file && (
            <>
              {' · '}
              <Link to={`/minecraft/dateien?pfad=${encodeURIComponent('crash-reports')}`}>Absturzbericht ansehen</Link>
            </>
          )}
        </p>
      </div>
      {canDismiss && (
        <button type="button" className="button icon-button mc-crash-close" aria-label="Absturz ausblenden" title="Ausblenden" onClick={() => void dismiss()}>
          <X aria-hidden="true" size={16} />
        </button>
      )}
    </section>
  );
}
