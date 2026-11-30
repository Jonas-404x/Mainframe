import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InstalledApp, MinecraftPlayers } from '@mainframe/shared';
import { MinecraftContext, type MinecraftCtx } from '../src/pages/minecraft/context.ts';
import { ago, PlayersPage } from '../src/pages/minecraft/PlayersPage.tsx';
import { mockApi } from './mock-api.ts';

afterEach(() => vi.unstubAllGlobals());

const STEVE = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
const ALEX = '853c80ef-3c37-49fd-aa49-938b674adae6';
const BOB = '11111111-2222-4333-8444-555555555555';
const players: MinecraftPlayers = {
  running: true,
  whitelistOn: true,
  players: [
    { name: 'Steve', uuid: STEVE, online: true, op: false, whitelisted: true, banned: false, lastSeen: null },
    { name: 'Alex', uuid: ALEX, online: true, op: true, whitelisted: false, banned: false, lastSeen: '2026-11-28T12:00:00.000Z' },
    { name: 'Bob', uuid: BOB, online: false, op: false, whitelisted: false, banned: true, lastSeen: '2026-11-20T12:00:00.000Z' },
  ],
};

function renderPage(data: MinecraftPlayers = players) {
  const app: InstalledApp = { id: 'minecraft', name: 'Minecraft', state: data.running ? 'running' : 'stopped', error: null, webUiUrl: null, installedAt: '' };
  const calls = mockApi({
    'GET /api/minecraft/players': () => ({ json: data }),
    'GET /api/minecraft/banned-ips': () => ({ json: [{ ip: '192.168.1.50', created: '2026-11-28 10:00:00 +0100', reason: 'Spam' }] }),
    'POST /api/minecraft/banned-ips/pardon': () => ({ json: { ok: true } }),
    [`GET /api/minecraft/players/${STEVE}/stats`]: () => ({ json: { playTimeSeconds: 7200, deaths: 3, mobKills: 41, playerKills: 0, jumps: 900, distanceKm: 12.5, blocksMined: 1234 } }),
    [`GET /api/minecraft/players/${STEVE}/vitals`]: () => ({ json: { live: true, health: 15, food: 20, saturation: 5, xpLevel: 7, xpProgress: 0.5, gameMode: 'creative', dimension: 'minecraft:the_nether' } }),
    [`GET /api/minecraft/players/${STEVE}/chat`]: () => ({ json: [{ at: '2026-11-28T10:00:00.000Z', text: 'Hallo zusammen' }, { at: null, text: 'Wer hat Diamanten?' }] }),
    [`GET /api/minecraft/players/${ALEX}/stats`]: () => ({ status: 404, json: { error: { code: 'not_found', message: 'x' } } }),
    [`GET /api/minecraft/players/${ALEX}/vitals`]: () => ({ status: 404, json: { error: { code: 'not_found', message: 'x' } } }),
    [`GET /api/minecraft/players/${ALEX}/chat`]: () => ({ json: [] }),
    [`GET /api/minecraft/players/${BOB}/stats`]: () => ({ status: 404, json: { error: { code: 'not_found', message: 'x' } } }),
    [`GET /api/minecraft/players/${BOB}/vitals`]: () => ({ status: 422, json: { code: 'unreadable', message: 'Die Spielerdatei lässt sich nicht lesen.' } }),
    [`GET /api/minecraft/players/${BOB}/chat`]: () => ({ json: [] }),
    'POST /api/minecraft/players/Steve/action': (b) => ({ json: { output: JSON.stringify(b) } }),
  });
  const ctx = { app, logEpoch: 0 } as unknown as MinecraftCtx;
  render(<MinecraftContext.Provider value={ctx}><PlayersPage /></MinecraftContext.Provider>);
  return calls;
}

const open = async (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(await screen.findByRole('button', { name: `${name} öffnen` }));

describe('Spieler-Übersicht', () => {
  it('zeigt Kacheln, filtert per Tab und sucht', async () => {
    const user = userEvent.setup();
    renderPage();
    const tiles = await screen.findByRole('list', { name: 'Überblick' });
    await waitFor(() => expect(within(tiles).getByText('Online').nextSibling).toHaveTextContent('2'));
    expect(within(tiles).getByText('Gebannt').nextSibling).toHaveTextContent('2');
    const list = screen.getByRole('list', { name: 'Spielerliste' });
    expect(within(list).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Alex öffnen', 'Steve öffnen', 'Bob öffnen']);
    await user.click(screen.getByRole('tab', { name: /Operatoren/ }));
    expect(within(screen.getByRole('list', { name: 'Spielerliste' })).getAllByRole('button')).toHaveLength(1);
    await user.click(screen.getByRole('tab', { name: /Alle/ }));
    await user.type(screen.getByPlaceholderText('Name oder UUID suchen'), 'xyz');
    expect(screen.getByText('Niemand passt zu „xyz“.')).toBeInTheDocument();
  });

  it('entbannt eine IP', async () => {
    const user = userEvent.setup();
    const calls = renderPage();
    await user.click(await screen.findByRole('tab', { name: /Gebannte IPs/ }));
    expect(await screen.findByText('192.168.1.50')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Entbannen' }));
    expect(await screen.findByRole('status')).toHaveTextContent('192.168.1.50 ist entbannt.');
    expect(calls.some((c) => c.path === '/api/minecraft/banned-ips/pardon' && JSON.stringify(c.body) === '{"ip":"192.168.1.50"}')).toBe(true);
  });

  it('sagt „vor … “ statt eines Datums', () => {
    const now = Date.parse('2026-11-29T12:00:00Z');
    expect(ago('2026-11-29T11:55:00Z', now)).toBe('vor 5 Min.');
    expect(ago('2026-11-29T09:00:00Z', now)).toBe('vor 3 Std.');
    expect(ago('2026-11-28T11:00:00Z', now)).toBe('gestern');
    expect(ago(null, now)).toBe('noch nie gespeichert');
  });
});

describe('Spieler-Detail', () => {
  it('zeigt Zustand, Statistik und Chat, zurück zur Übersicht', async () => {
    const user = userEvent.setup();
    renderPage();
    await open(user, 'Steve');
    expect(await screen.findByRole('img', { name: 'Gesundheit: 7.5 von 10' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Hunger: 10 von 10' })).toBeInTheDocument();
    expect(screen.getByText('Nether')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kreativ' })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('12,5 km')).toBeInTheDocument();
    expect(screen.getByText('Hallo zusammen')).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText('Nachrichten durchsuchen'), 'diamant');
    expect(screen.queryByText('Hallo zusammen')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Alle Spieler' }));
    expect(await screen.findByRole('list', { name: 'Spielerliste' })).toBeInTheDocument();
  });

  it('schaltet OP per Schalter, Spielmodus und Nachricht', async () => {
    const user = userEvent.setup();
    const calls = renderPage();
    await open(user, 'Steve');
    await user.click(await screen.findByRole('switch', { name: 'Operator' }));
    await waitFor(() => expect(calls.some((c) => JSON.stringify(c.body ?? null).includes('"action":"op"'))).toBe(true));
    await user.click(screen.getByRole('button', { name: 'Überleben' }));
    await waitFor(() => expect(calls.some((c) => JSON.stringify(c.body ?? null).includes('"action":"survival"'))).toBe(true));
    await user.type(screen.getByRole('textbox', { name: 'Nachricht an Steve' }), 'Essen ist fertig{Enter}');
    await waitFor(() => expect(calls.some((c) => JSON.stringify(c.body ?? null).includes('"target":"Essen ist fertig"'))).toBe(true));
    expect(await screen.findByRole('status')).toHaveTextContent('Steve hat die Nachricht bekommen.');
  });

  it('löst einen Streich aus und teleportiert', async () => {
    const user = userEvent.setup();
    const calls = renderPage();
    await open(user, 'Steve');
    await user.click(await screen.findByRole('button', { name: 'Blitz' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Steve wurde vom Blitz getroffen.');
    await user.click(screen.getByRole('button', { name: 'Hinteleportieren' }));
    await waitFor(() => expect(calls.some((c) => JSON.stringify(c.body ?? null).includes('"target":"Alex"'))).toBe(true));
  });

  it('Bannen und IP-Bann fragen vorher nach', async () => {
    const user = userEvent.setup();
    const calls = renderPage();
    await open(user, 'Steve');
    await user.click(await screen.findByRole('button', { name: 'Bannen' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Steve bannen?');
    await user.click(screen.getByRole('button', { name: 'Abbrechen' }));
    await user.click(screen.getByRole('button', { name: 'IP bannen' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('IP von Steve bannen?');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'IP bannen' }));
    await waitFor(() => expect(calls.some((c) => JSON.stringify(c.body ?? null).includes('"action":"ban-ip"'))).toBe(true));
  });

  it('offline und ohne Daten: Hinweise, Online-Knöpfe aus, Rechte bleiben', async () => {
    const user = userEvent.setup();
    renderPage({ ...players, players: players.players.map((p) => (p.name === 'Alex' ? { ...p, online: false } : p)) });
    await open(user, 'Alex');
    expect(await screen.findByText(/Noch keine Statistik/)).toBeInTheDocument();
    expect(await screen.findByText(/Noch keine Spielerdatei/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Blitz' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Heilen' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Operator' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Bannen' })).toBeEnabled();
  });

  it('kaputte Spielerdatei: Fehler statt ewigem Laden', async () => {
    const user = userEvent.setup();
    renderPage();
    await open(user, 'Bob');
    expect(await screen.findByText('Die Spielerdatei lässt sich nicht lesen.')).toBeInTheDocument();
    expect(screen.queryByText('Wird geladen …')).not.toBeInTheDocument();
  });

  it('Server aus: alles gesperrt', async () => {
    const user = userEvent.setup();
    renderPage({ ...players, running: false, players: players.players.map((p) => ({ ...p, online: false })) });
    await open(user, 'Alex');
    expect(await screen.findByText(/Der Server ist aus/)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Operator' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Bannen' })).toBeDisabled();
  });
});

describe('Badges', () => {
  const ADMIN = { id: 'ab12cd34', label: 'Admin', color: 'c', bold: true, colorName: false };
  function renderBadges(initial: { badges: typeof ADMIN[]; players: Record<string, { badge: string; name: string }> }) {
    let state = initial;
    const app: InstalledApp = { id: 'minecraft', name: 'Minecraft', state: 'running', error: null, webUiUrl: null, installedAt: '' };
    const calls = mockApi({
      'GET /api/minecraft/players': () => ({ json: players }),
      'GET /api/minecraft/banned-ips': () => ({ json: [] }),
      'GET /api/minecraft/badges': () => ({ json: state }),
      'PUT /api/minecraft/badges': (b) => {
        const list = (b as { badges: typeof ADMIN[] }).badges.map((x, i) => ({ colorName: false, bold: false, ...x, id: x.id ?? `new0000${i}` }));
        state = { badges: list, players: state.players };
        return { json: { ...state, applied: true } };
      },
      [`PUT /api/minecraft/players/${STEVE}/badge`]: (b) => {
        const id = (b as { badge: string | null }).badge;
        state = { ...state, players: id ? { [STEVE]: { badge: id, name: 'Steve' } } : {} };
        return { json: { ...state, applied: false } };
      },
      [`GET /api/minecraft/players/${STEVE}/stats`]: () => ({ status: 404, json: {} }),
      [`GET /api/minecraft/players/${STEVE}/vitals`]: () => ({ status: 404, json: {} }),
      [`GET /api/minecraft/players/${STEVE}/chat`]: () => ({ json: [] }),
    });
    const ctx = { app, logEpoch: 0 } as unknown as MinecraftCtx;
    render(<MinecraftContext.Provider value={ctx}><PlayersPage /></MinecraftContext.Provider>);
    return calls;
  }

  it('legt ein Badge an und zeigt die Vorschau wie im Spiel', async () => {
    const user = userEvent.setup();
    const calls = renderBadges({ badges: [], players: {} });
    await user.click(await screen.findByRole('tab', { name: /Badges/ }));
    await user.click(await screen.findByRole('button', { name: 'Neues Badge' }));
    const dialog = screen.getByRole('dialog', { name: 'Neues Badge' });
    await user.type(within(dialog).getByLabelText('Name'), 'Mod"');
    expect(within(dialog).getByRole('alert')).toHaveTextContent('ohne Anführungszeichen');
    expect(within(dialog).getByRole('button', { name: 'Speichern' })).toBeDisabled();
    await user.clear(within(dialog).getByLabelText('Name'));
    await user.type(within(dialog).getByLabelText('Name'), 'Mod');
    await user.click(within(dialog).getByRole('radio', { name: 'Gold' }));
    expect(within(dialog).getByLabelText('Vorschau')).toHaveTextContent('[Mod] Steve');
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ badges: [{ label: 'Mod', color: '6', bold: true, colorName: false }] });
    expect(await screen.findByText('Gespeichert, im Spiel sofort sichtbar.')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Badges' })).toHaveTextContent('[Mod]');
  });

  it('gibt einem Spieler ein Badge und zeigt es in der Liste', async () => {
    const user = userEvent.setup();
    const calls = renderBadges({ badges: [ADMIN], players: {} });
    await open(user, 'Steve');
    await user.click(await screen.findByRole('button', { name: 'Badge' }));
    await user.click(screen.getByRole('option', { name: 'Admin' }));
    expect(calls.find((c) => c.path === `/api/minecraft/players/${STEVE}/badge`)?.body).toEqual({ badge: ADMIN.id });
    expect(await screen.findByText('Gespeichert. Im Spiel erscheint es beim nächsten Start.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Alle Spieler/ }));
    expect(await screen.findByRole('button', { name: 'Steve öffnen' })).toHaveTextContent('[Admin]');
  });

  it('fragt vor dem Löschen und sagt, wie viele es verlieren', async () => {
    const user = userEvent.setup();
    const calls = renderBadges({ badges: [ADMIN], players: { [STEVE]: { badge: ADMIN.id, name: 'Steve' } } });
    await user.click(await screen.findByRole('tab', { name: /Badges/ }));
    await user.click(await screen.findByRole('button', { name: 'Admin bearbeiten' }));
    await user.click(screen.getByRole('button', { name: 'Löschen' }));
    expect(screen.getByRole('dialog', { name: '„Admin“ löschen?' })).toHaveTextContent('Ein Spieler verliert dieses Badge.');
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Löschen' }));
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ badges: [] });
    expect(await screen.findByText('„Admin“ ist gelöscht.')).toBeInTheDocument();
  });
});
