import { Activity, Boxes, Ellipsis, FolderOpen, History, LayoutDashboard, Music, Pickaxe, Settings, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { usePrefs } from '../api/prefs.tsx';
import { Dialog } from '../components/Dialog.tsx';

type Item = { to: string; label: string; icon: LucideIcon; also?: string; tab?: boolean };

/** Reihenfolge der Seitenleiste. `tab` steht am Handy direkt in der Leiste, alles andere unter „Mehr“. */
const items: Item[] = [
  { to: '/', label: 'Übersicht', icon: LayoutDashboard, also: '/details', tab: true },
  { to: '/aktivitaet', label: 'Aktivität', icon: History },
  { to: '/dienste', label: 'Dienste', icon: Activity, tab: true },
  { to: '/apps', label: 'Apps', icon: Boxes },
  { to: '/minecraft', label: 'Minecraft', icon: Pickaxe, tab: true },
  { to: '/dateien', label: 'Dateien', icon: FolderOpen, tab: true },
  { to: '/zuno', label: 'Zuno', icon: Music },
  { to: '/settings', label: 'Einstellungen', icon: Settings },
];

/** Mehr als vier plus „Mehr“ passen auf kein schmales Handy; weitere `tab`-Einträge rutschen ins Menü. */
const tabs = new Set(items.filter((i) => i.tab).slice(0, 4));
const extra = items.filter((i) => !tabs.has(i));

/** Seitenleiste ab 768 px, darunter Tab-Leiste unten (nur CSS, ein DOM). */
export function Navigation() {
  const { prefs } = usePrefs();
  const { pathname } = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => setMoreOpen(false), [pathname]);

  const under = (base: string) => pathname === base || pathname.startsWith(`${base}/`);
  const active = ({ to, also }: Item) => (to === '/' ? pathname === '/' : under(to)) || (also !== undefined && under(also));
  const itemClass = (item: Item) => [!tabs.has(item) && 'nav-extra', item.to === '/settings' && 'nav-item-end'].filter(Boolean).join(' ') || undefined;

  return (
    <>
      <nav className="nav" aria-label="Hauptnavigation">
        <div className="nav-brand">
          <img src="/icon-192.png" alt="" width={28} height={28} />
          <span>{prefs?.deviceName ?? 'Mainframe'}</span>
        </div>
        <ul>
          {items.map((item) => (
            <li key={item.to} className={itemClass(item)}>
              <Link to={item.to} className="nav-link" aria-current={active(item) ? 'page' : undefined}>
                <span className="nav-icon">
                  <item.icon aria-hidden="true" size={22} strokeWidth={2} />
                </span>
                <span className="nav-label">{item.label}</span>
              </Link>
            </li>
          ))}
          <li className="nav-more">
            <button type="button" className="nav-link" aria-haspopup="dialog" aria-expanded={moreOpen} aria-current={extra.some(active) ? 'true' : undefined} onClick={() => setMoreOpen(true)}>
              <span className="nav-icon">
                <Ellipsis aria-hidden="true" size={22} strokeWidth={2} />
              </span>
              <span className="nav-label">Mehr</span>
            </button>
          </li>
        </ul>
      </nav>
      {/* Neben statt in der Leiste: deren backdrop-filter würde position: fixed auf die Leiste beziehen. */}
      {moreOpen && (
        <Dialog title="Mehr" sheet onClose={() => setMoreOpen(false)}>
          <ul className="more-list">
            {extra.map((item) => (
              <li key={item.to}>
                <Link to={item.to} className="more-link" aria-current={active(item) ? 'page' : undefined} onClick={() => setMoreOpen(false)}>
                  <item.icon aria-hidden="true" size={22} strokeWidth={2} />
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </>
  );
}
