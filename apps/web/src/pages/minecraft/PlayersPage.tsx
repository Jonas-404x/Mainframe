import {
  ArrowRightLeft, Ban, ChevronLeft, CloudLightning, Crown, Drumstick, Feather, Ghost, Heart, HeartPulse, Network, Search, Send, ShieldCheck, Skull, UserX, Volume2,
} from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type {
  MinecraftBadges, MinecraftBannedIp, MinecraftChatLine, MinecraftGameMode, MinecraftPlayer, MinecraftPlayerAction, MinecraftPlayers, MinecraftPlayerStats, MinecraftPlayerVitals,
} from '@mainframe/shared';
import { api, ApiErrorException, errorText } from '../../api/client.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { Select } from '../../components/Select.tsx';
import { count, dateTime, uptime } from '../../format.ts';
import { Switch } from '../settings/Row.tsx';
import { BadgeChip, BadgeManager, badgeOf, BadgePicker, type BadgeResult } from './Badges.tsx';
import { useMinecraft } from './context.ts';
import { useUrlState } from '../../api/useUrlState.ts';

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

/** „vor 5 Min.“, „vor 3 Std.“, „vor 2 Tagen“, danach das Datum. */
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return 'noch nie gespeichert';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '–';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'gerade eben';
  if (s < 3600) return `vor ${Math.floor(s / 60)} Min.`;
  if (s < 86400) return `vor ${Math.floor(s / 3600)} Std.`;
  const d = Math.floor(s / 86400);
  if (d < 14) return d === 1 ? 'gestern' : `vor ${d} Tagen`;
  return dateTime(t);
}

function StatusPill({ p }: { p: MinecraftPlayer }) {
  return (
    <span className="mc-pill" data-tone={p.banned ? 'bad' : p.online ? 'ok' : 'idle'}>
      <span className="mc-pill-dot" aria-hidden="true" />
      {p.banned ? 'Gebannt' : p.online ? 'Online' : ago(p.lastSeen)}
    </span>
  );
}

function RoleIcons({ p }: { p: MinecraftPlayer }) {
  if (!p.op && !p.whitelisted) return null;
  return (
    <span className="mc-roles">
      {p.op && <span className="mc-role" title="Operator"><Crown size={14} aria-hidden="true" /><span className="sr-only">Operator</span></span>}
      {p.whitelisted && <span className="mc-role" title="Whitelist"><ShieldCheck size={14} aria-hidden="true" /><span className="sr-only">Whitelist</span></span>}
    </span>
  );
}

type Tab = 'all' | 'online' | 'whitelist' | 'op' | 'banned' | 'ips' | 'badges';
type Sort = 'online' | 'name' | 'seen';

const TABS: { key: Tab; label: string }[] = [
  { key: 'all', label: 'Alle' },
  { key: 'online', label: 'Online' },
  { key: 'whitelist', label: 'Whitelist' },
  { key: 'op', label: 'Operatoren' },
  { key: 'banned', label: 'Gebannt' },
  { key: 'ips', label: 'Gebannte IPs' },
  { key: 'badges', label: 'Badges' },
];

const FILTER: Record<Exclude<Tab, 'ips' | 'badges'>, (p: MinecraftPlayer) => boolean> = {
  all: () => true,
  online: (p) => p.online,
  whitelist: (p) => p.whitelisted,
  op: (p) => p.op,
  banned: (p) => p.banned,
};

const EMPTY_TEXT: Record<Exclude<Tab, 'ips' | 'badges'>, string> = {
  all: 'Noch war niemand auf dem Server. Sobald jemand beitritt, taucht er hier auf.',
  online: 'Gerade spielt niemand.',
  whitelist: 'Niemand steht auf der Whitelist.',
  op: 'Niemand ist Operator.',
  banned: 'Niemand ist gebannt.',
};

const SORTS: { value: Sort; label: string }[] = [
  { value: 'online', label: 'Online zuerst' },
  { value: 'seen', label: 'Zuletzt da' },
  { value: 'name', label: 'Name A–Z' },
];

const seenAt = (p: MinecraftPlayer) => (p.online ? Infinity : p.lastSeen ? Date.parse(p.lastSeen) : 0);
// Neueste zuerst; zwei Online-Spieler sind gleich (Infinity - Infinity wäre NaN).
const bySeen = (a: MinecraftPlayer, b: MinecraftPlayer) => { const x = seenAt(a); const y = seenAt(b); return x === y ? 0 : x < y ? 1 : -1; };

export function PlayersPage() {
  const { app, logEpoch } = useMinecraft();
  const [data, setData] = useState<MinecraftPlayers | null>(null);
  const [ips, setIps] = useState<MinecraftBannedIp[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Spieler und Tab stehen in der Adresse: Zurück schließt den Spieler bzw. geht zum Tab davor.
  const [selectedRaw, setSelectedRaw] = useUrlState<string>('spieler', '', (v) => /^[0-9a-f-]{32,36}$/i.test(v));
  const selected = selectedRaw || null;
  const setSelected = (v: string | null) => setSelectedRaw(v ?? '');
  const [tab, setTab] = useUrlState<Tab>('tab', 'all', (v) => TABS.some((t) => t.key === v));
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('online');
  const [badges, setBadges] = useState<MinecraftBadges | null>(null);

  const load = useCallback(() => {
    api<MinecraftPlayers>('/api/minecraft/players').then(
      (r) => { setData(r); setError(null); },
      (e) => setError(errorText(e)),
    );
    api<MinecraftBannedIp[]>('/api/minecraft/banned-ips').then(setIps, () => {});
    api<MinecraftBadges>('/api/minecraft/badges').then(setBadges, () => {});
  }, []);
  const badgesSaved = (r: BadgeResult) => setBadges({ badges: r.badges, players: r.players });
  useEffect(load, [load, app.state, logEpoch]);
  // Wer kommt und geht, sieht man ohne Neuladen.
  useEffect(() => {
    if (app.state !== 'running') return;
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [app.state, load]);

  const players = data?.players ?? [];
  const current = players.find((p) => p.uuid === selected) ?? null;
  const shown = useMemo(() => {
    if (tab === 'ips' || tab === 'badges') return [];
    const q = query.trim().toLowerCase();
    const list = players.filter((p) => FILTER[tab](p) && (!q || p.name.toLowerCase().includes(q) || p.uuid.includes(q)));
    const byName = (a: MinecraftPlayer, b: MinecraftPlayer) => a.name.localeCompare(b.name, 'de');
    if (sort === 'name') return list.sort(byName);
    if (sort === 'seen') return list.sort((a, b) => bySeen(a, b) || byName(a, b));
    return list.sort((a, b) => Number(b.online) - Number(a.online) || bySeen(a, b) || byName(a, b));
  }, [players, tab, query, sort]);

  if (current && data) {
    return (
      <PlayerDetail
        key={current.uuid} player={current} data={data} badges={badges} onBadges={badgesSaved}
        onManageBadges={() => { setSelected(null); setTab('badges'); }} onChanged={load} onBack={() => setSelected(null)}
      />
    );
  }

  const online = players.filter((p) => p.online).length;
  const banned = players.filter((p) => p.banned).length + ips.length;
  const counts: Partial<Record<Tab, number>> = {
    online, whitelist: players.filter((p) => p.whitelisted).length, op: players.filter((p) => p.op).length,
    banned: players.filter((p) => p.banned).length, ips: ips.length, badges: badges?.badges.length ?? 0,
  };

  return (
    <div className="stack">
      <div className="mc-ptiles" role="list" aria-label="Überblick">
        <Tile label="Online" value={data ? count(online) : '–'} tone={online > 0 ? 'ok' : undefined} />
        <Tile label="Spieler" value={data ? count(players.length) : '–'} />
        <Tile label="Whitelist" value={data ? (data.whitelistOn ? 'An' : 'Aus') : '–'} />
        <Tile label="Gebannt" value={data ? count(banned) : '–'} tone={banned > 0 ? 'bad' : undefined} />
      </div>

      <section className="card stack" aria-label="Spieler">
        <div className="mc-ptabs" role="tablist" aria-label="Filter">
          {TABS.map((t) => (
            <button key={t.key} type="button" role="tab" className="mc-ptab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}>
              {t.label}
              {counts[t.key] ? <span className="mc-ptab-count">{counts[t.key]}</span> : null}
            </button>
          ))}
        </div>

        {tab !== 'ips' && tab !== 'badges' && (
          <div className="mc-pbar">
            <label className="mc-psearch">
              <Search size={16} aria-hidden="true" />
              <span className="sr-only">Suchen</span>
              <input className="input" type="search" placeholder="Name oder UUID suchen" value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <Select ariaLabel="Sortierung" value={sort} options={SORTS} onChange={setSort} />
          </div>
        )}

        {error && <p className="error" role="alert">{error}</p>}

        {tab === 'badges' ? (
          <BadgeManager data={badges} players={players} onSaved={badgesSaved} />
        ) : tab === 'ips' ? (
          <BannedIps ips={ips} running={data?.running ?? false} onChanged={load} />
        ) : data && shown.length === 0 ? (
          <p className="hint mc-pempty">{query.trim() ? `Niemand passt zu „${query.trim()}“.` : EMPTY_TEXT[tab]}</p>
        ) : (
          <ul className="mc-pgrid" aria-label="Spielerliste">
            {shown.map((p) => (
              <li key={p.uuid}>
                <button type="button" className="mc-pcard" onClick={() => setSelected(p.uuid)} aria-label={`${p.name} öffnen`}>
                  <PlayerHead name={p.name} uuid={p.uuid} size={48} />
                  <span className="mc-pcard-text">
                    <span className="mc-pcard-name"><ListBadge data={badges} uuid={p.uuid} /><span className="mc-player-name">{p.name}</span></span>
                    <StatusPill p={p} />
                  </span>
                  <RoleIcons p={p} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: 'ok' | 'bad' }) {
  return (
    <div className="mc-ptile" role="listitem" data-tone={tone}>
      <span className="secondary small">{label}</span>
      <span className="mc-tile-value">{value}</span>
    </div>
  );
}

function BannedIps({ ips, running, onChanged }: { ips: MinecraftBannedIp[]; running: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  async function pardon(ip: string) {
    setBusy(ip);
    setMsg(null);
    try {
      await api('/api/minecraft/banned-ips/pardon', { method: 'POST', body: JSON.stringify({ ip }) });
      setMsg({ text: `${ip} ist entbannt.`, ok: true });
      onChanged();
    } catch (err) {
      setMsg({ text: errorText(err), ok: false });
    } finally {
      setBusy(null);
    }
  }
  if (ips.length === 0) return <p className="hint mc-pempty">Keine IP ist gebannt. Eine IP bannst du bei einem Spieler, der gerade online ist.</p>;
  return (
    <div className="stack">
      <ul className="mc-iplist" aria-label="Gebannte IPs">
        {ips.map((b) => (
          <li key={b.ip} className="mc-iprow">
            <Network size={16} aria-hidden="true" className="secondary" />
            <span className="mc-iptext">
              <span className="mono">{b.ip}</span>
              <span className="secondary small">{[b.reason, b.created && dateTime(Date.parse(b.created))].filter(Boolean).join(' · ') || ' '}</span>
            </span>
            <button type="button" className="button" disabled={!running || busy !== null} onClick={() => void pardon(b.ip)}>
              {busy === b.ip ? '…' : 'Entbannen'}
            </button>
          </li>
        ))}
      </ul>
      {!running && <p className="hint">Entbannen geht, während der Server läuft.</p>}
      {msg && <p className={msg.ok ? 'small success' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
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

const DONE: Record<MinecraftPlayerAction, string> = {
  op: 'ist jetzt Operator.', deop: 'ist kein Operator mehr.', 'whitelist-add': 'steht auf der Whitelist.', 'whitelist-remove': 'ist von der Whitelist runter.',
  kick: 'wurde gekickt.', ban: 'wurde gebannt.', pardon: 'ist entbannt.', 'ban-ip': 'ist per IP gebannt.',
  survival: 'spielt jetzt im Überlebensmodus.', creative: 'spielt jetzt im Kreativmodus.', adventure: 'spielt jetzt im Abenteuermodus.', spectator: 'schaut jetzt zu.',
  heal: 'ist geheilt.', feed: 'ist satt.', message: 'hat die Nachricht bekommen.',
  lightning: 'wurde vom Blitz getroffen.', creeper: 'hört einen Creeper.', ghast: 'hört einen Ghast.', levitate: 'schwebt.', tp: 'wurde teleportiert.',
};

const MODES: { key: MinecraftGameMode; label: string }[] = [
  { key: 'survival', label: 'Überleben' },
  { key: 'creative', label: 'Kreativ' },
  { key: 'adventure', label: 'Abenteuer' },
  { key: 'spectator', label: 'Zuschauer' },
];

const DIMENSIONS: Record<string, string> = { 'minecraft:overworld': 'Oberwelt', 'minecraft:the_nether': 'Nether', 'minecraft:the_end': 'Ende' };

type Confirm = 'kick' | 'ban' | 'ban-ip';
const CONFIRM: Record<Confirm, { title: (n: string) => string; text: (n: string) => string; button: string }> = {
  kick: { title: (n) => `${n} kicken?`, text: (n) => `${n} fliegt vom Server, kann aber gleich wieder rein.`, button: 'Kicken' },
  ban: { title: (n) => `${n} bannen?`, text: (n) => `${n} kommt nicht mehr rein, bis du den Bann hier aufhebst.`, button: 'Bannen' },
  'ban-ip': {
    title: (n) => `IP von ${n} bannen?`,
    text: (n) => `Niemand kommt mehr von der Internetadresse von ${n} rein, auch andere Konten nicht. Aufheben kannst du das unter „Gebannte IPs“.`,
    button: 'IP bannen',
  },
};

function ListBadge({ data, uuid }: { data: MinecraftBadges | null; uuid: string }) {
  const b = badgeOf(data, uuid);
  return b ? <BadgeChip badge={b} /> : null;
}

function PlayerDetail({ player: p, data, badges, onBadges, onManageBadges, onChanged, onBack }: {
  player: MinecraftPlayer; data: MinecraftPlayers; badges: MinecraftBadges | null; onBadges: (r: BadgeResult) => void; onManageBadges: () => void;
  onChanged: () => void; onBack: () => void;
}) {
  const [stats, setStats] = useState<MinecraftPlayerStats | null | 'none'>(null);
  const [vitals, setVitals] = useState<MinecraftPlayerVitals | null | 'none' | { error: string }>(null);
  const [chat, setChat] = useState<MinecraftChatLine[] | null>(null);
  const [busy, setBusy] = useState<MinecraftPlayerAction | null>(null);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [text, setText] = useState('');
  const others = data.players.filter((o) => o.online && o.uuid !== p.uuid);
  const [target, setTarget] = useState(others[0]?.name ?? '');
  const back = useRef<HTMLButtonElement>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => { back.current?.focus(); }, []);

  // Neu laden, wenn der Server die Spielerdaten gespeichert hat (lastSeen) oder jemand kommt/geht.
  useEffect(() => {
    let stale = false;
    const missing = (e: unknown) => e instanceof ApiErrorException && e.status === 404;
    api<MinecraftPlayerStats>(`/api/minecraft/players/${p.uuid}/stats`).then(
      (r) => !stale && setStats(r),
      (e) => !stale && (missing(e) ? setStats('none') : setMsg({ text: errorText(e), ok: false })),
    );
    api<MinecraftPlayerVitals>(`/api/minecraft/players/${p.uuid}/vitals`).then(
      (r) => !stale && setVitals(r),
      (e) => !stale && setVitals(missing(e) ? 'none' : { error: errorText(e) }),
    );
    api<MinecraftChatLine[]>(`/api/minecraft/players/${p.uuid}/chat`).then((r) => !stale && setChat(r), () => !stale && setChat([]));
    return () => { stale = true; };
  }, [p.uuid, p.lastSeen, p.online, tick]);
  // Online: Herzen und Hunger alle 10 Sekunden auffrischen.
  useEffect(() => {
    if (!p.online) return;
    const t = setInterval(() => setTick((n) => n + 1), 10_000);
    return () => clearInterval(t);
  }, [p.online]);
  useEffect(() => {
    if (!others.some((o) => o.name === target)) setTarget(others[0]?.name ?? '');
  }, [others, target]);

  async function run(action: MinecraftPlayerAction) {
    setBusy(action);
    setMsg(null);
    try {
      const extra = action === 'tp' ? { target } : action === 'message' ? { target: text.trim() } : {};
      await api(`/api/minecraft/players/${encodeURIComponent(p.name)}/action`, { method: 'POST', body: JSON.stringify({ action, uuid: p.uuid, ...extra }) });
      setMsg({ text: `${p.name} ${DONE[action]}`, ok: true });
      if (action === 'message') setText('');
      onChanged();
      setTick((n) => n + 1);
    } catch (err) {
      setMsg({ text: errorText(err), ok: false });
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }

  const off = !data.running;
  const needOnline = off || !p.online;
  const btn = (action: MinecraftPlayerAction, label: string, icon: ReactNode, o: { online?: boolean; tone?: 'danger'; onClick?: () => void; pressed?: boolean } = {}) => (
    <button
      type="button"
      className={`button mc-abtn${o.tone === 'danger' ? ' button-destructive' : ''}`}
      disabled={busy !== null || off || (o.online && !p.online)}
      aria-pressed={o.pressed}
      onClick={o.onClick ?? (() => void run(action))}
    >
      {icon}
      {busy === action ? '…' : label}
    </button>
  );
  const v = vitals && vitals !== 'none' && !('error' in vitals) ? vitals : null;

  return (
    <div className="stack mc-player-detail">
      <div>
        <button ref={back} type="button" className="button mc-back" onClick={onBack}>
          <ChevronLeft size={16} aria-hidden="true" />
          Alle Spieler
        </button>
      </div>

      <section className="card mc-phero" aria-labelledby="mc-player-title">
        <PlayerHead name={p.name} uuid={p.uuid} size={88} />
        <div className="mc-phero-text">
          <h2 id="mc-player-title">{p.name}</h2>
          <div className="mc-phero-badges">
            <StatusPill p={p} />
            {p.op && <span className="mc-pill" data-tone="accent"><Crown size={13} aria-hidden="true" />Operator</span>}
            {p.whitelisted && <span className="mc-pill"><ShieldCheck size={13} aria-hidden="true" />Whitelist</span>}
            <ListBadge data={badges} uuid={p.uuid} />
          </div>
          <span className="mono secondary small mc-uuid">{p.uuid}</span>
        </div>
        {stats && stats !== 'none' && (
          <div className="mc-phero-facts">
            <span className="secondary small">Spielzeit</span>
            <span className="mc-tile-value">{uptime(stats.playTimeSeconds)}</span>
          </div>
        )}
      </section>

      <div className="mc-pcols">
        <div className="stack">
          <section className="card stack" aria-labelledby="mc-vitals-title">
            <div className="mc-card-head">
              <h3 id="mc-vitals-title" className="mc-sub">Zustand</h3>
              {v && <span className="secondary small">{v.live ? 'live' : 'Stand beim letzten Speichern'}</span>}
            </div>
            {vitals === 'none' && <p className="hint">Noch keine Spielerdatei. Die schreibt der Server, sobald {p.name} einmal gespielt hat.</p>}
            {vitals === null && <p className="hint">Wird geladen …</p>}
            {vitals && vitals !== 'none' && 'error' in vitals && <p className="hint">{vitals.error}</p>}
            {v && <Vitals v={v} />}
          </section>

          <section className="card stack" aria-labelledby="mc-stats-title">
            <h3 id="mc-stats-title" className="mc-sub">Statistik</h3>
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
          </section>

          <section className="card stack" aria-labelledby="mc-chat-title">
            <h3 id="mc-chat-title" className="mc-sub">Chat</h3>
            <ChatLog lines={chat} name={p.name} />
          </section>
        </div>

        <section className="card stack mc-pactions" aria-labelledby="mc-actions-title">
          <h3 id="mc-actions-title" className="mc-sub">Aktionen</h3>
          {off ? <p className="hint">Der Server ist aus. Aktionen gehen, während er läuft.</p> : !p.online && <p className="hint">{p.name} ist offline: Rechte und Bann gehen trotzdem, der Rest nur, wenn {p.name} da ist.</p>}

          <div className="mc-agroup">
            <h4 className="mc-agroup-title">Rechte</h4>
            <div className="mc-arow">
              <span><Crown size={16} aria-hidden="true" />Operator</span>
              <Switch label="Operator" checked={p.op} disabled={busy !== null || off} onChange={(on) => void run(on ? 'op' : 'deop')} />
            </div>
            <div className="mc-arow">
              <span><ShieldCheck size={16} aria-hidden="true" />Whitelist</span>
              <Switch label="Whitelist" checked={p.whitelisted} disabled={busy !== null || off} onChange={(on) => void run(on ? 'whitelist-add' : 'whitelist-remove')} />
            </div>
          </div>

          <BadgePicker player={p} data={badges} onSaved={onBadges} onManage={onManageBadges} />

          <div className="mc-agroup">
            <h4 className="mc-agroup-title">Moderation</h4>
            <div className="mc-abtns">
              {btn('kick', 'Kicken', <UserX aria-hidden="true" size={16} />, { online: true, onClick: () => setConfirm('kick') })}
              {p.banned
                ? btn('pardon', 'Entbannen', <Ban aria-hidden="true" size={16} />)
                : btn('ban', 'Bannen', <Ban aria-hidden="true" size={16} />, { tone: 'danger', onClick: () => setConfirm('ban') })}
              {btn('ban-ip', 'IP bannen', <Network aria-hidden="true" size={16} />, { online: true, tone: 'danger', onClick: () => setConfirm('ban-ip') })}
            </div>
          </div>

          <div className="mc-agroup">
            <h4 className="mc-agroup-title">Spielmodus</h4>
            <div className="mc-modes" role="group" aria-label="Spielmodus">
              {MODES.map((m) => <Fragment key={m.key}>{btn(m.key, m.label, null, { online: true, pressed: v?.gameMode === m.key })}</Fragment>)}
            </div>
          </div>

          <div className="mc-agroup">
            <h4 className="mc-agroup-title">Schnellaktionen</h4>
            <div className="mc-abtns">
              {btn('heal', 'Heilen', <HeartPulse aria-hidden="true" size={16} />, { online: true })}
              {btn('feed', 'Füttern', <Drumstick aria-hidden="true" size={16} />, { online: true })}
            </div>
            <form className="mc-amsg" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void run('message'); }}>
              <input className="input" maxLength={256} placeholder={`Nachricht an ${p.name}`} aria-label={`Nachricht an ${p.name}`} value={text} onChange={(e) => setText(e.target.value)} disabled={needOnline || busy !== null} />
              <button type="submit" className="button" disabled={needOnline || busy !== null || !text.trim()} aria-label="Nachricht senden">
                <Send size={16} aria-hidden="true" />
                {busy === 'message' ? '…' : 'Senden'}
              </button>
            </form>
            {p.online && others.length > 0 && (
              <div className="mc-amsg">
                <Select ariaLabel="Teleport-Ziel" value={target} options={others.map((o) => ({ value: o.name, label: o.name }))} onChange={setTarget} disabled={busy !== null} />
                {btn('tp', 'Hinteleportieren', <ArrowRightLeft aria-hidden="true" size={16} />, { online: true })}
              </div>
            )}
          </div>

          <div className="mc-agroup">
            <h4 className="mc-agroup-title">Streiche</h4>
            <div className="mc-abtns">
              {btn('lightning', 'Blitz', <CloudLightning aria-hidden="true" size={16} />, { online: true })}
              {btn('creeper', 'Creeper-Zischen', <Volume2 aria-hidden="true" size={16} />, { online: true })}
              {btn('ghast', 'Ghast-Schrei', <Ghost aria-hidden="true" size={16} />, { online: true })}
              {btn('levitate', 'Schweben', <Feather aria-hidden="true" size={16} />, { online: true })}
            </div>
          </div>

          {msg && <p className={msg.ok ? 'small success' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
        </section>
      </div>

      {confirm && (
        <Dialog title={CONFIRM[confirm].title(p.name)} onClose={busy ? () => {} : () => setConfirm(null)}>
          <div className="stack">
            <p className="secondary">{CONFIRM[confirm].text(p.name)}</p>
            <div className="dialog-actions">
              <button type="button" className="button" onClick={() => setConfirm(null)} disabled={busy !== null}>Abbrechen</button>
              <button type="button" className="button button-destructive" onClick={() => void run(confirm)} disabled={busy !== null}>
                {confirm === 'kick' ? <Skull aria-hidden="true" size={16} /> : <Ban aria-hidden="true" size={16} />}
                {CONFIRM[confirm].button}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}

/** 10 Symbole für 0 bis 20 Punkte, mit halben Symbolen wie im Spiel. */
function Meter({ value, icon, label, tone }: { value: number; icon: 'heart' | 'food'; label: string; tone: 'hp' | 'food' }) {
  const points = Math.max(0, Math.min(20, Math.round(value)));
  const Icon = icon === 'heart' ? Heart : Drumstick;
  return (
    <div className="mc-meter" data-tone={tone} role="img" aria-label={`${label}: ${points / 2} von 10`}>
      {Array.from({ length: 10 }, (_, i) => {
        const fill = points - i * 2;
        return (
          <span key={i} className="mc-meter-cell" data-fill={fill >= 2 ? 'full' : fill === 1 ? 'half' : 'empty'}>
            <Icon size={18} className="mc-meter-empty" aria-hidden="true" />
            <Icon size={18} className="mc-meter-full" aria-hidden="true" />
          </span>
        );
      })}
    </div>
  );
}

function Vitals({ v }: { v: MinecraftPlayerVitals }) {
  const mode = MODES.find((m) => m.key === v.gameMode)?.label;
  return (
    <div className="mc-vitals">
      <div className="mc-vital">
        <span className="secondary small">Gesundheit</span>
        {v.health !== null ? <Meter value={v.health} icon="heart" label="Gesundheit" tone="hp" /> : <span className="hint">unbekannt</span>}
      </div>
      <div className="mc-vital">
        <span className="secondary small">Hunger</span>
        {v.food !== null ? <Meter value={v.food} icon="food" label="Hunger" tone="food" /> : <span className="hint">unbekannt</span>}
      </div>
      <div className="mc-vital">
        <span className="secondary small">Erfahrung</span>
        <div className="mc-xp">
          <span className="mc-xp-level">{v.xpLevel ?? '–'}</span>
          <span className="mc-xp-bar" role="progressbar" aria-label="Fortschritt zum nächsten Level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((v.xpProgress ?? 0) * 100)}>
            <span style={{ width: `${Math.round(Math.max(0, Math.min(1, v.xpProgress ?? 0)) * 100)}%` }} />
          </span>
        </div>
      </div>
      <div className="mc-vital-facts">
        {mode && <span className="mc-pill">{mode}</span>}
        {v.dimension && <span className="mc-pill">{DIMENSIONS[v.dimension] ?? v.dimension.replace(/^minecraft:/, '')}</span>}
      </div>
    </div>
  );
}

function ChatLog({ lines, name }: { lines: MinecraftChatLine[] | null; name: string }) {
  const [q, setQ] = useState('');
  const box = useRef<HTMLOListElement>(null);
  const shown = (lines ?? []).filter((l) => !q.trim() || l.text.toLowerCase().includes(q.trim().toLowerCase()));
  // Neueste unten: beim Laden ans Ende scrollen.
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);
  if (lines === null) return <p className="hint">Wird geladen …</p>;
  if (lines.length === 0) return <p className="hint">In den Server-Logs gibt es von {name} keinen Chat.</p>;
  return (
    <div className="stack">
      <label className="mc-psearch">
        <Search size={16} aria-hidden="true" />
        <span className="sr-only">Chat durchsuchen</span>
        <input className="input" type="search" placeholder="Nachrichten durchsuchen" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <ol ref={box} className="mc-chat" aria-label={`Chat von ${name}`}>
        {shown.map((l, i) => (
          <li key={`${l.at ?? ''}-${i}`}>
            <span className="secondary small mc-num">{l.at ? dateTime(Date.parse(l.at)) : ''}</span>
            <span>{l.text}</span>
          </li>
        ))}
      </ol>
      {shown.length === 0 && <p className="hint">Keine Nachricht passt.</p>}
    </div>
  );
}
