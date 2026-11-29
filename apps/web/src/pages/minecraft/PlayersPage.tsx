import { ArrowRightLeft, Ban, CloudLightning, Crown, Feather, Ghost, ShieldCheck, Skull, UserX, Volume2 } from 'lucide-react';
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import type { MinecraftPlayer, MinecraftPlayerAction, MinecraftPlayers, MinecraftPlayerStats } from '@mainframe/shared';
import { api, ApiErrorException, errorText } from '../../api/client.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { Select } from '../../components/Select.tsx';
import { count, dateTime, uptime } from '../../format.ts';
import { useMinecraft } from './context.ts';

/** Kopf aus dem Skin (Gesicht + Hut-Ebene). Ohne Skin bleibt der Anfangsbuchstabe sichtbar. */
export function PlayerHead({ name, uuid, size = 32 }: { name: string; uuid: string; size?: number }) {
  const url = `url(/api/minecraft/skins/${uuid})`;
  return (
    <span className="mc-player-head" style={{ '--s': `${size}px` } as CSSProperties} aria-hidden="true">
      {name.slice(0, 1).toUpperCase()}
      <span className="mc-player-skin" style={{ backgroundImage: `${url}, ${url}` }} />
    </span>
  );
}

function Badges({ p }: { p: MinecraftPlayer }) {
  return (
    <span className="mc-badges">
      {p.online && <span className="mc-badge" data-tone="online">Online</span>}
      {p.op && <span className="mc-badge">OP</span>}
      {p.whitelisted && <span className="mc-badge">Whitelist</span>}
      {p.banned && <span className="mc-badge" data-tone="bad">Gebannt</span>}
    </span>
  );
}

export function PlayersPage() {
  const { app, logEpoch } = useMinecraft();
  const [data, setData] = useState<MinecraftPlayers | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const load = useCallback(() => {
    api<MinecraftPlayers>('/api/minecraft/players').then(
      (r) => { setData(r); setError(null); },
      (e) => setError(errorText(e)),
    );
  }, []);
  useEffect(load, [load, app.state, logEpoch]);
  // Wer kommt und geht, sieht man ohne Neuladen.
  useEffect(() => {
    if (app.state !== 'running') return;
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [app.state, load]);

  const players = data?.players ?? [];
  const current = players.find((p) => p.uuid === selected) ?? null;

  return (
    <div className="stack">
      <section className="card stack" aria-labelledby="mc-players-title">
        <div className="mc-card-head">
          <h2 id="mc-players-title">Spieler</h2>
          {data && <span className="secondary small mc-num">{players.filter((p) => p.online).length} online · {players.length} bekannt</span>}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {data && players.length === 0 && <p className="hint">Noch war niemand auf dem Server. Sobald jemand beitritt, taucht er hier auf.</p>}
        {players.length > 0 && (
          <ul className="mc-players" aria-label="Spielerliste">
            {players.map((p) => (
              <li key={p.uuid}>
                <button type="button" className="mc-player-row" aria-pressed={p.uuid === selected} onClick={() => setSelected(p.uuid === selected ? null : p.uuid)}>
                  <PlayerHead name={p.name} uuid={p.uuid} />
                  <span className="mc-player-text">
                    <span className="mc-player-name">{p.name}</span>
                    <Badges p={p} />
                  </span>
                  <span className="secondary small mc-num mc-player-seen">{p.online ? 'jetzt' : p.lastSeen ? dateTime(Date.parse(p.lastSeen)) : '–'}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {current && data && <PlayerDetail key={current.uuid} player={current} data={data} onChanged={load} />}
    </div>
  );
}

const STAT_TILES: { key: keyof MinecraftPlayerStats; label: string; fmt: (v: number) => string }[] = [
  { key: 'playTimeSeconds', label: 'Spielzeit', fmt: (v) => uptime(v) },
  { key: 'deaths', label: 'Tode', fmt: count },
  { key: 'mobKills', label: 'Mobs besiegt', fmt: count },
  { key: 'playerKills', label: 'Spieler besiegt', fmt: count },
  { key: 'distanceKm', label: 'Strecke', fmt: (v) => `${v.toLocaleString('de-DE')} km` },
  { key: 'jumps', label: 'Sprünge', fmt: count },
  { key: 'blocksMined', label: 'Blöcke abgebaut', fmt: count },
];

const DONE: Partial<Record<MinecraftPlayerAction, string>> = {
  op: 'ist jetzt OP.', deop: 'ist kein OP mehr.', 'whitelist-add': 'steht auf der Whitelist.', 'whitelist-remove': 'ist von der Whitelist runter.',
  kick: 'wurde gekickt.', ban: 'wurde gebannt.', pardon: 'ist entbannt.', lightning: 'wurde vom Blitz getroffen.',
  creeper: 'hört einen Creeper.', ghast: 'hört einen Ghast.', levitate: 'schwebt.', tp: 'wurde teleportiert.',
};

function PlayerDetail({ player: p, data, onChanged }: { player: MinecraftPlayer; data: MinecraftPlayers; onChanged: () => void }) {
  const [stats, setStats] = useState<MinecraftPlayerStats | null | 'none'>(null);
  const [busy, setBusy] = useState<MinecraftPlayerAction | null>(null);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [confirm, setConfirm] = useState<'kick' | 'ban' | null>(null);
  const others = data.players.filter((o) => o.online && o.uuid !== p.uuid);
  const [target, setTarget] = useState(others[0]?.name ?? '');

  // Neu laden, wenn der Server die Spielerdaten gespeichert hat (lastSeen) oder jemand kommt/geht.
  useEffect(() => {
    let stale = false;
    api<MinecraftPlayerStats>(`/api/minecraft/players/${p.uuid}/stats`).then(
      (r) => !stale && setStats(r),
      (e) => {
        if (stale) return;
        const missing = e instanceof ApiErrorException && e.status === 404;
        setStats((s) => (missing ? 'none' : s));
        if (!missing) setMsg({ text: errorText(e), ok: false });
      },
    );
    return () => { stale = true; };
  }, [p.uuid, p.lastSeen, p.online]);
  useEffect(() => {
    if (!others.some((o) => o.name === target)) setTarget(others[0]?.name ?? '');
  }, [others, target]);

  async function run(action: MinecraftPlayerAction) {
    setBusy(action);
    setMsg(null);
    try {
      await api(`/api/minecraft/players/${encodeURIComponent(p.name)}/action`, { method: 'POST', body: JSON.stringify(action === 'tp' ? { action, uuid: p.uuid, target } : { action, uuid: p.uuid }) });
      setMsg({ text: `${p.name} ${DONE[action]}`, ok: true });
      onChanged();
    } catch (err) {
      setMsg({ text: errorText(err), ok: false });
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }

  const off = !data.running ? 'Server aus' : null;
  const btn = (action: MinecraftPlayerAction, label: string, icon: ReactNode, opts: { needsOnline?: boolean; destructive?: boolean; onClick?: () => void } = {}) => (
    <button
      type="button"
      className={`button${opts.destructive ? ' button-destructive' : ''}`}
      disabled={busy !== null || !!off || (opts.needsOnline && !p.online)}
      onClick={opts.onClick ?? (() => void run(action))}
    >
      {icon}
      {busy === action ? '…' : label}
    </button>
  );

  return (
    <section className="card stack mc-player-detail" aria-labelledby="mc-player-title">
      <div className="mc-player-top">
        <PlayerHead name={p.name} uuid={p.uuid} size={56} />
        <div className="mc-stack-tight">
          <h2 id="mc-player-title">{p.name}</h2>
          <Badges p={p} />
        </div>
      </div>

      {stats === 'none' && <p className="hint">Noch keine Statistik. Die schreibt der Server beim Speichern, spätestens wenn {p.name} rausgeht.</p>}
      {stats && stats !== 'none' && (
        <div className="mc-tiles" role="list" aria-label="Statistik">
          {STAT_TILES.map((t) => (
            <div key={t.key} className="mc-tile" role="listitem">
              <span className="secondary small">{t.label}</span>
              <span className="mc-tile-value">{t.fmt(stats[t.key])}</span>
            </div>
          ))}
        </div>
      )}

      <div className="stack">
        <h3 className="mc-sub">Verwalten</h3>
        <div className="toolbar mc-wrap">
          {p.op ? btn('deop', 'OP wegnehmen', <Crown aria-hidden="true" size={16} />) : btn('op', 'OP geben', <Crown aria-hidden="true" size={16} />)}
          {p.whitelisted
            ? btn('whitelist-remove', 'Von Whitelist nehmen', <ShieldCheck aria-hidden="true" size={16} />)
            : btn('whitelist-add', 'Auf Whitelist', <ShieldCheck aria-hidden="true" size={16} />)}
          {btn('kick', 'Kicken', <UserX aria-hidden="true" size={16} />, { needsOnline: true, onClick: () => setConfirm('kick') })}
          {p.banned
            ? btn('pardon', 'Entbannen', <Ban aria-hidden="true" size={16} />)
            : btn('ban', 'Bannen', <Ban aria-hidden="true" size={16} />, { destructive: true, onClick: () => setConfirm('ban') })}
        </div>
      </div>

      <div className="stack">
        <h3 className="mc-sub">Streiche</h3>
        {!p.online && <p className="hint">{off ? 'Der Server ist aus.' : `Geht nur, wenn ${p.name} online ist.`}</p>}
        <div className="toolbar mc-wrap">
          {btn('lightning', 'Blitz', <CloudLightning aria-hidden="true" size={16} />, { needsOnline: true })}
          {btn('creeper', 'Creeper-Zischen', <Volume2 aria-hidden="true" size={16} />, { needsOnline: true })}
          {btn('ghast', 'Ghast-Schrei', <Ghost aria-hidden="true" size={16} />, { needsOnline: true })}
          {btn('levitate', 'Schweben', <Feather aria-hidden="true" size={16} />, { needsOnline: true })}
        </div>
        {p.online && others.length > 0 && (
          <div className="toolbar mc-wrap">
            <Select ariaLabel="Teleport-Ziel" value={target} options={others.map((o) => ({ value: o.name, label: o.name }))} onChange={setTarget} disabled={busy !== null} />
            {btn('tp', 'Hinteleportieren', <ArrowRightLeft aria-hidden="true" size={16} />, { needsOnline: true })}
          </div>
        )}
      </div>

      {msg && <p className={msg.ok ? 'small success' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}

      {confirm && (
        <Dialog title={confirm === 'kick' ? `${p.name} kicken?` : `${p.name} bannen?`} onClose={busy ? () => {} : () => setConfirm(null)}>
          <div className="stack">
            <p className="secondary">
              {confirm === 'kick' ? `${p.name} fliegt vom Server, kann aber gleich wieder rein.` : `${p.name} kommt nicht mehr rein, bis du den Bann hier aufhebst.`}
            </p>
            <div className="dialog-actions">
              <button type="button" className="button" onClick={() => setConfirm(null)} disabled={busy !== null}>Abbrechen</button>
              <button type="button" className="button button-destructive" onClick={() => void run(confirm)} disabled={busy !== null}>
                {confirm === 'kick' ? <Skull aria-hidden="true" size={16} /> : <Ban aria-hidden="true" size={16} />}
                {confirm === 'kick' ? 'Kicken' : 'Bannen'}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}
