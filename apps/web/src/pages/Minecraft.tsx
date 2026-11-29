import {
  Archive, Blocks, CalendarClock, FolderOpen, Gauge, Globe2, MessageCircle, Radio, Palette, Pickaxe, Play, RotateCw,
  Server, SlidersHorizontal, Square, SquareTerminal, Users, type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useState, type ComponentType } from 'react';
import { Navigate, NavLink, useLocation } from 'react-router';
import type { InstalledApp, MinecraftInfo, MinecraftStatus } from '@mainframe/shared';
import { api, errorText, post } from '../api/client.ts';
import { useApps } from '../api/useApps.ts';
import { SetupCard } from '../components/minecraft/SetupCard.tsx';
import { StatusBadge } from './Apps.tsx';
import { MinecraftContext, type MinecraftCtx } from './minecraft/context.ts';
import { AppearancePage } from './minecraft/AppearancePage.tsx';
import { ConsolePage } from './minecraft/ConsolePage.tsx';
import { ModsPage } from './minecraft/ModsPage.tsx';
import { OverviewPage } from './minecraft/OverviewPage.tsx';
import { PropertiesPage } from './minecraft/PropertiesPage.tsx';
import { SoftwarePage } from './minecraft/SoftwarePage.tsx';
import { WorldsPage } from './minecraft/WorldsPage.tsx';
import { DiscordPage } from './minecraft/DiscordPage.tsx';
import { InternetPage } from './minecraft/InternetPage.tsx';
import { PlayersPage } from './minecraft/PlayersPage.tsx';
import '../components/minecraft/minecraft.css';

interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  page?: ComponentType;
}

/** Seitenleiste im Minecraft-Tab (Entwurf A). Ohne page = „Kommt bald“. */
export const MC_NAV: { group: string; items: NavItem[] }[] = [
  { group: 'Server', items: [
    { path: '', label: 'Übersicht', icon: Gauge, page: OverviewPage },
    { path: 'konsole', label: 'Konsole', icon: SquareTerminal, page: ConsolePage },
    { path: 'spieler', label: 'Spieler', icon: Users, page: PlayersPage },
  ] },
  { group: 'Welt', items: [
    { path: 'welten', label: 'Welten', icon: Globe2, page: WorldsPage },
    { path: 'backups', label: 'Backups', icon: Archive },
    { path: 'zeitplaene', label: 'Zeitpläne', icon: CalendarClock },
  ] },
  { group: 'Inhalte', items: [
    { path: 'mods', label: 'Mods', icon: Blocks, page: ModsPage },
    { path: 'dateien', label: 'Dateien', icon: FolderOpen },
  ] },
  { group: 'Einstellungen', items: [
    { path: 'aussehen', label: 'Aussehen', icon: Palette, page: AppearancePage },
    { path: 'eigenschaften', label: 'Eigenschaften', icon: SlidersHorizontal, page: PropertiesPage },
    { path: 'software', label: 'Software', icon: Server, page: SoftwarePage },
    { path: 'internet', label: 'Internet', icon: Radio, page: InternetPage },
    { path: 'discord', label: 'Discord', icon: MessageCircle, page: DiscordPage },
  ] },
];

const ALL = MC_NAV.flatMap((g) => g.items);

/** Minecraft-Tab: ohne Server das Einrichten, sonst das Panel mit eigener Leiste. */
export function Minecraft() {
  const { apps, reload } = useApps();
  const app = apps?.find((a) => a.id === 'minecraft');
  if (apps === null) return <section className="page" />;
  if (!app) {
    return (
      <section className="page">
        <div className="detail-head">
          <span className="settings-item-icon" aria-hidden="true">
            <Pickaxe size={18} />
          </span>
          <h1>Minecraft</h1>
        </div>
        <SetupCard onDone={() => void reload()} />
      </section>
    );
  }
  return <Panel app={app} reload={reload} />;
}

function Panel({ app, reload }: { app: InstalledApp; reload: () => Promise<void> }) {
  const { pathname } = useLocation();
  const sub = pathname.replace(/^\/minecraft\/?/, '').split('/')[0];
  const item = ALL.find((i) => i.path === sub);

  const [info, setInfo] = useState<MinecraftInfo | null>(null);
  const [status, setStatus] = useState<MinecraftStatus | null>(null);
  const [iconAt, setIconAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [logEpoch, setLogEpoch] = useState(0);

  const reloadInfo = useCallback(() => {
    api<MinecraftInfo>('/api/minecraft/info').then(setInfo, (e) => setError(errorText(e)));
  }, []);
  const reloadStatus = useCallback(() => {
    api<MinecraftStatus>('/api/minecraft/status').then(setStatus, () => {});
  }, []);
  const reloadIcon = useCallback(() => {
    // HEAD gibt es nicht überall: ein kleines GET reicht, das Icon hat höchstens 256 KB.
    fetch('/api/minecraft/icon', { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => setIconAt(r.ok ? Date.now() : null), () => setIconAt(null));
  }, []);
  useEffect(reloadInfo, [reloadInfo]);
  useEffect(reloadIcon, [reloadIcon]);
  useEffect(() => {
    reloadStatus();
    const t = setInterval(reloadStatus, 10_000);
    return () => clearInterval(t);
  }, [reloadStatus, app.state]);

  const act = useCallback(async (action: 'start' | 'stop' | 'restart') => {
    setBusy(true);
    setError(null);
    try {
      await post(`/api/apps/minecraft/${action}`);
      if (action !== 'stop') setLogEpoch((n) => n + 1);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
      void reload();
      reloadStatus();
    }
  }, [reload, reloadStatus]);

  if (!item || !item.page) return <Navigate to="/minecraft" replace />;
  const Page = item.page;

  const ctx: MinecraftCtx = {
    app, info, status, busy, logEpoch, act, reload, reloadInfo, reloadStatus, reloadIcon,
    icon: iconAt ? `/api/minecraft/icon?v=${iconAt}` : null,
    bumpEpoch: () => setLogEpoch((n) => n + 1),
  };
  const running = app.state === 'running' || app.state === 'restarting';
  const players = status?.online != null && status.max != null ? `${status.online}/${status.max}` : null;

  return (
    <MinecraftContext.Provider value={ctx}>
      <section className="page mc-panel">
        <aside className="mc-side">
          <div className="mc-side-head">
            {ctx.icon ? (
              <img className="mc-side-icon" src={ctx.icon} alt="" width={40} height={40} />
            ) : (
              <span className="mc-side-icon mc-side-icon-empty" aria-hidden="true">
                <Pickaxe size={20} />
              </span>
            )}
            <div className="mc-side-title">
              <strong>Minecraft-Server</strong>
              <span className="mc-side-meta">
                <StatusBadge state={app.state} />
                {players && <span className="secondary small mc-num">{players} online</span>}
              </span>
            </div>
          </div>
          <nav aria-label="Minecraft-Bereiche" className="mc-nav">
            {MC_NAV.map((g) => (
              <div key={g.group} className="mc-nav-group">
                <span className="mc-nav-title">{g.group}</span>
                <ul>
                  {g.items.map((i) =>
                    i.page ? (
                      <li key={i.path}>
                        <NavLink to={i.path ? `/minecraft/${i.path}` : '/minecraft'} end className="mc-nav-item">
                          <i.icon aria-hidden="true" size={17} />
                          {i.label}
                        </NavLink>
                      </li>
                    ) : (
                      <li key={i.path}>
                        <span className="mc-nav-item mc-nav-soon" aria-disabled="true">
                          <i.icon aria-hidden="true" size={17} />
                          {i.label}
                          <span className="mc-soon">Kommt bald</span>
                        </span>
                      </li>
                    ),
                  )}
                </ul>
              </div>
            ))}
          </nav>
        </aside>

        <div className="mc-main">
          <header className="mc-head">
            <h1>{item.label}</h1>
            <div className="toolbar" role="toolbar" aria-label="Server steuern">
              {running ? (
                <button type="button" className="button" disabled={busy} onClick={() => void act('stop')}>
                  <Square aria-hidden="true" size={16} />
                  Stoppen
                </button>
              ) : (
                <button type="button" className="button button-primary" disabled={busy || app.state === 'installing'} onClick={() => void act('start')}>
                  <Play aria-hidden="true" size={16} />
                  Starten
                </button>
              )}
              <button type="button" className="button" disabled={busy || app.state === 'installing'} onClick={() => void act('restart')}>
                <RotateCw aria-hidden="true" size={16} />
                Neu starten
              </button>
            </div>
          </header>
          {status?.restartNeeded && (
            <div className="mc-restart-hint" role="status">
              <span>Deine Änderungen wirken nach einem Neustart.</span>
              <button type="button" className="button" disabled={busy} onClick={() => void act('restart')}>
                <RotateCw aria-hidden="true" size={16} />
                Jetzt neu starten
              </button>
            </div>
          )}
          {(error || app.error) && (
            <p className="error" role="alert">
              {error ?? app.error}
            </p>
          )}
          <div className="mc-page" key={item.path}>
            <Page />
          </div>
        </div>
      </section>
    </MinecraftContext.Provider>
  );
}
