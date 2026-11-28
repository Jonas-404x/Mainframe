import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../api/client.ts';
import { copyText } from '../../api/clipboard.ts';
import { useAppUsage } from '../../api/useAppUsage.ts';
import { size, uptime } from '../../format.ts';
import { ServerListPreview } from '../../components/minecraft/motd.tsx';
import { useMinecraft } from './context.ts';

const TYPE_LABEL = { FABRIC: 'Fabric', PAPER: 'Paper' } as const;

/** Wie die Serverliste im Spiel, Adresse zum Kopieren und vier Kacheln. */
export function OverviewPage() {
  const { app, info, status, icon } = useMinecraft();
  const usage = useAppUsage()?.get('minecraft');
  const [motd, setMotd] = useState<string | null>(null);
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  const running = app.state === 'running';

  useEffect(() => {
    api<{ values: Record<string, string> }>('/api/minecraft/properties').then(
      (r) => setMotd(r.values.motd ?? 'A Minecraft Server'),
      () => setMotd('A Minecraft Server'),
    );
  }, []);

  async function copy() {
    if (!info?.address) return;
    const ok = await copyText(info.address);
    setCopied(ok ? 'ok' : 'failed');
    setTimeout(() => setCopied(null), ok ? 1600 : 5000);
  }

  const started = status?.startedAt ? (Date.now() - Date.parse(status.startedAt)) / 1000 : null;
  const tps = status?.tps ?? null;

  return (
    <div className="stack">
      <section className="card mc-connect" aria-label="Verbinden">
        <ServerListPreview
          motd={motd ?? ''}
          icon={icon}
          players={status?.online != null && status.max != null ? `${status.online}/${status.max}` : undefined}
        />
        <div className="mc-connect-row">
          <div className="mc-connect-main">
            <span className="hint">Im Heimnetz verbinden</span>
            <span className="mc-address mono">{info?.address ?? (info ? `Port ${info.port}` : ' ')}</span>
            {info && (
              <span className="secondary small">
                {TYPE_LABEL[info.serverType]} {info.version} · {info.memory.replace('G', ' GB')} RAM
              </span>
            )}
          </div>
          {info?.address && (
            <button type="button" className="button" onClick={() => void copy()} aria-label="Adresse kopieren">
              {copied === 'ok' ? <Check aria-hidden="true" size={16} /> : <Copy aria-hidden="true" size={16} />}
              {copied === 'ok' ? 'Kopiert' : 'Kopieren'}
            </button>
          )}
        </div>
        {copied === 'failed' && (
          <p className="error small mc-connect-note" role="alert">
            Kopieren ging nicht. Markier die Adresse und kopier sie von Hand.
          </p>
        )}
        {info && info.skippedMods.length > 0 && (
          <p className="hint mc-connect-note">
            Für {info.version} gibt es noch nicht: {info.skippedMods.join(', ')}. Kommt beim nächsten Ändern dazu, sobald es sie gibt.
          </p>
        )}
      </section>

      <div className="mc-tiles">
        <Tile label="Spieler" value={running && status?.online != null ? `${status.online}` : '–'} of={running && status?.max != null ? ` / ${status.max}` : undefined} />
        <Tile
          label="TPS"
          value={running && tps !== null ? tps.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '–'}
          of={running && tps !== null ? ' / 20' : undefined}
          warn={running && tps !== null && tps < 15}
          hint={running && tps !== null && tps < 15 ? 'Der Server kommt nicht hinterher.' : undefined}
        />
        <Tile label="RAM" value={running && usage ? size(usage.memBytes) : '–'} of={running && usage && info ? ` / ${info.memory.replace('G', ' GB')}` : undefined} />
        <Tile label="Läuft seit" value={running && started !== null ? uptime(Math.max(0, started)) : '–'} />
      </div>
      {!running && <p className="hint">Die Kacheln füllen sich, sobald der Server läuft.</p>}
    </div>
  );
}

function Tile({ label, value, of, warn, hint }: { label: string; value: string; of?: string; warn?: boolean; hint?: string }) {
  return (
    <div className="card mc-tile" data-warn={warn || undefined}>
      <span className="hint">{label}</span>
      <span className="mc-tile-value mc-num">
        {value}
        {of && <small className="stat-of">{of}</small>}
      </span>
      {hint && <span className="small mc-warn-text">{hint}</span>}
    </div>
  );
}
