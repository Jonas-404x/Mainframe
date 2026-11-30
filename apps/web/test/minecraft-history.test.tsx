import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MinecraftHistory } from '@mainframe/shared';
import { HistoryCard } from '../src/pages/minecraft/HistoryCard.tsx';
import { mockApi } from './mock-api.ts';

afterEach(() => vi.unstubAllGlobals());

const now = Date.now();
const data: MinecraftHistory = {
  memLimitMb: 4096,
  points: [0, 1, 2, 3].map((i) => ({ at: now - (4 - i) * 60_000, players: i, tps: 19.5, memMb: 2000 + i })),
};

describe('Verlauf', () => {
  it('zeigt Spieler und wechselt zu TPS und Zeitraum', async () => {
    const user = userEvent.setup();
    const calls = mockApi({ 'GET /api/minecraft/history': () => ({ json: data }) });
    render(<HistoryCard />);
    expect(await screen.findByRole('img', { name: 'Spieler der letzten 24 Stunden' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'TPS' }));
    expect(screen.getByRole('img', { name: 'TPS der letzten 24 Stunden' })).toBeInTheDocument();
    expect(screen.getByText(/20 ist ideal/)).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: '6 Stunden' }));
    expect(await screen.findByRole('img', { name: 'TPS der letzten 6 Stunden' })).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/api/minecraft/history?hours=6')).toBe(true);
  });

  it('sagt, wenn noch nichts gemessen ist', async () => {
    mockApi({ 'GET /api/minecraft/history': () => ({ json: { memLimitMb: null, points: [] } }) });
    render(<HistoryCard />);
    expect(await screen.findByText(/Noch zu wenig gemessen/)).toBeInTheDocument();
  });
});
