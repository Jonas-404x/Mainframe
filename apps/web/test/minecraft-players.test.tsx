import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InstalledApp, MinecraftPlayers } from '@mainframe/shared';
import { MinecraftContext, type MinecraftCtx } from '../src/pages/minecraft/context.ts';
import { PlayersPage } from '../src/pages/minecraft/PlayersPage.tsx';
import { mockApi } from './mock-api.ts';

afterEach(() => vi.unstubAllGlobals());

const STEVE = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
const ALEX = '853c80ef-3c37-49fd-aa49-938b674adae6';
const players: MinecraftPlayers = {
  running: true,
  whitelistOn: false,
  players: [
    { name: 'Steve', uuid: STEVE, online: true, op: false, whitelisted: false, banned: false, lastSeen: null },
    { name: 'Alex', uuid: ALEX, online: true, op: true, whitelisted: false, banned: false, lastSeen: '2026-11-28T12:00:00.000Z' },
  ],
};

function renderPage(data: MinecraftPlayers = players) {
  const app: InstalledApp = { id: 'minecraft', name: 'Minecraft', state: data.running ? 'running' : 'stopped', error: null, webUiUrl: null, installedAt: '' };
  const calls = mockApi({
    'GET /api/minecraft/players': () => ({ json: data }),
    [`GET /api/minecraft/players/${STEVE}/stats`]: () => ({ json: { playTimeSeconds: 7200, deaths: 3, mobKills: 41, playerKills: 0, jumps: 900, distanceKm: 12.5, blocksMined: 1234 } }),
    [`GET /api/minecraft/players/${ALEX}/stats`]: () => ({ status: 404, json: { error: { code: 'not_found', message: 'x' } } }),
    'POST /api/minecraft/players/Steve/action': (b) => ({ json: { output: JSON.stringify(b) } }),
  });
  const ctx = { app, logEpoch: 0 } as unknown as MinecraftCtx;
  render(<MinecraftContext.Provider value={ctx}><PlayersPage /></MinecraftContext.Provider>);
  return calls;
}

describe('Spieler-Seite', () => {
  it('zeigt die Liste und beim Klick die Statistik', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /Steve/ }));
    expect(await screen.findByText('2 Std., 0 Min.')).toBeInTheDocument();
    expect(screen.getByText('12,5 km')).toBeInTheDocument();
    expect(screen.getByText('1.234')).toBeInTheDocument();
  });

  it('löst einen Streich aus und meldet Erfolg', async () => {
    const user = userEvent.setup();
    const calls = renderPage();
    await user.click(await screen.findByRole('button', { name: /Steve/ }));
    await user.click(screen.getByRole('button', { name: 'Blitz' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Steve wurde vom Blitz getroffen.');
    expect(calls.some((c) => c.path === '/api/minecraft/players/Steve/action' && JSON.stringify(c.body ?? null).includes('lightning'))).toBe(true);
  });

  it('teleportiert zum gewählten Spieler', async () => {
    const user = userEvent.setup();
    const calls = renderPage();
    await user.click(await screen.findByRole('button', { name: /Steve/ }));
    await user.click(screen.getByRole('button', { name: 'Hinteleportieren' }));
    await waitFor(() => expect(calls.some((c) => JSON.stringify(c.body ?? null).includes('"target":"Alex"'))).toBe(true));
  });

  it('Bannen fragt vorher nach', async () => {
    const user = userEvent.setup();
    const calls = renderPage();
    await user.click(await screen.findByRole('button', { name: /Steve/ }));
    await user.click(screen.getByRole('button', { name: 'Bannen' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Steve bannen?');
    expect(calls.some((c) => c.path.endsWith('/action'))).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('ohne Statistik ein Hinweis, bei Server aus keine Knöpfe', async () => {
    const user = userEvent.setup();
    renderPage({ ...players, running: false, players: players.players.map((p) => ({ ...p, online: false })) });
    await user.click(await screen.findByRole('button', { name: /Alex/ }));
    expect(await screen.findByText(/Noch keine Statistik/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Blitz' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'OP wegnehmen' })).toBeDisabled();
  });
});
