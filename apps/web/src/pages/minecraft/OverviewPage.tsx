import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { DiscordInfo, PlayitInfo } from '@mainframe/shared';
import { api } from '../../api/client.ts';
import { copyText } from '../../api/clipboard.ts';
import { useAppUsage } from '../../api/useAppUsage.ts';
import { size, uptime } from '../../format.ts';
import { ServerListPreview } from '../../components/minecraft/motd.tsx';
import { useMinecraft } from './context.ts';
import { HistoryCard } from './HistoryCard.tsx';
import { MaintenanceCard } from './MaintenanceCard.tsx';

const TYPE_LABEL = { FABRIC: 'Fabric', PAPER: 'Paper' } as const;

/** Wie die Serverliste im Spiel, Adresse zum Kopieren und vier Kacheln. */
export function OverviewPage() {
  const { app, info, status, icon } = useMinecraft();
  const usage = useAppUsage()?.get('minecraft');
  const [motd, setMotd] = useState<string | null>(null);
  const [copied, setCopied] = useState<{ which: 'friends' | 'lan'; ok: boolean } | null>(null);
  const [friends, setFriends] = useState<string | null>(null);
  const running = app.state === 'running';

  const [motdEpoch, setMotdEpoch] = useState(0);
  useEffect(() => {
    api<{ values: Record<string, string> }>('/api/minecraft/properties').then(
      (r) => setMotd(r.values.motd ?? 'A Minecraft Server'),
      () => setMotd('A Minecraft Server'),
    );
  }, [motdEpoch]);

  // Adresse für Freunde: der playit.gg-Tunnel, sonst die im Discord eingetragene.
  useEffect(() => {
    void (async () => {
      const playit = await api<PlayitInfo>('/api/minecraft/playit').catch(() => null);
      const tunnels = playit?.tunnels.filter((t) => t.minecraft && !t.disabled) ?? [];
      const tunnel = tunnels.find((t) => t.pointsHere) ?? tunnels[0];
      if (tunnel) return setFriends(tunnel.address);
      const discord = await api<DiscordInfo>('/api/discord').catch(() => null);
      setFriends(discord?.address || null);
    })();
  }, []);

  async function copy(which: 'friends' | 'lan', address: string) {
    const ok = await copyText(address);
    setCopied({ which, ok });
    setTimeout(() => setCopied(null), ok ? 1600 : 5000);
  }
  const copyButton = (which: 'friends' | 'lan', address: string, label: string) => {
    const done = copied?.which === which && copied.ok;
    return (
      <button type="button" className="button" onClick={() => void copy(which, address)} aria-label={label}>
        {done ? <Check aria-hidden="true" size={16} /> : <Copy aria-hidden="true" size={16} />}
        {done ? 'Kopiert' : 'Kopieren'}
      </button>
    );
  };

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
        {friends && (
          <div className="mc-connect-row">
            <div className="mc-connect-main">
              <span className="hint">Für Freunde</span>
              <span className="mc-address mono">{friends}</span>
            </div>
            {copyButton('friends', friends, 'Adresse für Freunde kopieren')}
          </div>
        )}
        <div className={friends ? 'mc-connect-row mc-connect-lan' : 'mc-connect-row'}>
          <div className="mc-connect-main">
            <span className="hint">Im Heimnetz</span>
            <span className={friends ? 'mono' : 'mc-address mono'}>{info?.address ?? (info ? `Port ${info.port}` : ' ')}</span>
            {info && (
              <span className="secondary small">
                {TYPE_LABEL[info.serverType]} {info.version} · {info.memory.replace('G', ' GB')} RAM
                {!friends && (
                  <>
                    {' · '}
                    <Link to="/minecraft/internet">Adresse für Freunde einrichten</Link>
                  </>
                )}
              </span>
            )}
          </div>
          {info?.address && copyButton('lan', info.address, 'Heimnetz-Adresse kopieren')}
        </div>
        {copied && !copied.ok && (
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
      <MaintenanceCard onChange={() => setMotdEpoch((n) => n + 1)} />
      <HistoryCard />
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
