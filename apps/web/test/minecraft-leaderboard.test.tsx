import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MinecraftContext, type MinecraftCtx } from '../src/pages/minecraft/context.ts';
import { LeaderboardPage } from '../src/pages/minecraft/LeaderboardPage.tsx';
import { mockApi } from './mock-api.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});
const s = (playTimeSeconds: number, blocksMined: number) => ({ playTimeSeconds, blocksMined, mobKills: 0, deaths: 0, playerKills: 0, jumps: 0, distanceKm: 0 });
const ALEX = '853c80ef-3c37-49fd-aa49-938b674adae6';
const STEVE = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
const BOB = '11111111-2222-4333-8444-555555555555';
const ZOE = '22222222-2222-4333-8444-555555555555';
const players = [
  { name: 'Alex', uuid: ALEX, stats: s(7200, 5) },
  { name: 'Steve', uuid: STEVE, stats: s(3600, 900) },
  { name: 'Bob', uuid: BOB, stats: s(60, 0) },
  { name: 'Zoe', uuid: ZOE, stats: s(30, 2) },
];
const show = (baseline: unknown = null) => {
  mockApi({ 'GET /api/minecraft/leaderboard': () => ({ json: { players, baseline } }) });
  render(<MinecraftContext.Provider value={{ logEpoch: 0 } as unknown as MinecraftCtx}><LeaderboardPage /></MinecraftContext.Provider>);
};
const podium = async () => within(await screen.findByRole('list', { name: /^Top 3/ })).getAllByRole('listitem').map((li) => li.getAttribute('aria-label'));

describe('Bestenliste', () => {
  it('zeigt die besten drei auf dem Podest, den Rest darunter, ohne Nullen', async () => {
    const user = userEvent.setup();
    show();
    expect(await podium()).toEqual(['Platz 2: Steve, 1 Std., 0 Min.', 'Platz 1: Alex, 2 Std., 0 Min.', 'Platz 3: Bob, 1 Min.']);
    const rest = within(screen.getByRole('list', { name: 'Bestenliste Spielzeit' })).getAllByRole('listitem');
    expect(rest.map((li) => li.querySelector('.mc-lb-name')?.textContent)).toEqual(['Zoe']);
    await user.click(screen.getByRole('tab', { name: 'Abgebaut' }));
    expect(await podium()).toEqual(['Platz 2: Alex, 5', 'Platz 1: Steve, 900', 'Platz 3: Zoe, 2']);
    expect(screen.queryByRole('list', { name: /^Bestenliste/ })).toBeNull();
  });

  it('zeigt Rekorde und Summen; ein Rekord wechselt die Kategorie', async () => {
    const user = userEvent.setup();
    show();
    const records = await screen.findByRole('region', { name: 'Rekorde' });
    expect(within(records).getByRole('button', { name: /Meiste Blöcke.*Steve.*900/ })).toBeEnabled();
    expect(within(records).getByRole('button', { name: /Meiste Tode.*noch keiner/ })).toBeDisabled();
    const totals = screen.getByRole('region', { name: 'Server gesamt' });
    expect(within(totals).getByText('Spieler').nextElementSibling?.textContent).toBe('4');
    expect(within(totals).getByText('Abgebaut').nextElementSibling?.textContent).toBe('907');
    await user.click(within(records).getByRole('button', { name: /Meiste Blöcke/ }));
    expect(screen.getByRole('tab', { name: 'Abgebaut' })).toHaveAttribute('aria-selected', 'true');
  });

  it('merkt sich, wer man ist, und zeigt den eigenen Platz', async () => {
    localStorage.setItem('mainframe.minecraft.me', ZOE);
    show();
    expect(await screen.findByText(/Du stehst auf/)).toHaveTextContent('Du stehst auf Platz 4 von 4.');
    expect(screen.getByRole('list', { name: 'Bestenliste Spielzeit' }).querySelector('[data-me]')).toHaveTextContent('Zoe · du');
  });

  it('zeigt Aufsteiger seit dem Vergleichsstand, sonst einen Hinweis', async () => {
    show({ day: '2026-11-23', stats: { [STEVE]: s(600, 0), [ALEX]: s(7000, 0) } });
    const risers = await screen.findByRole('region', { name: /Aufsteiger/ });
    const items = within(risers).getAllByRole('listitem').map((li) => `${li.querySelector('.mc-lb-name')?.textContent} ${li.querySelector('.mc-lb-gain')?.textContent}`);
    // Steve +50 Min, Alex +3 Min, Bob und Zoe ganz neu (+1 Min, +30 s): nur die drei größten.
    expect(items).toEqual(['Steve +50 Min.', 'Alex +3 Min.', 'Bob +1 Min.']);
  });

  it('sagt ohne Vergleichsstand, dass es morgen losgeht', async () => {
    show();
    expect(await screen.findByText(/Ab morgen steht hier/)).toBeInTheDocument();
  });

  it('vergleicht zwei Spieler und markiert den Besseren', async () => {
    show();
    const table = await screen.findByRole('table', { name: 'Alex und Steve im Vergleich' });
    const row = within(table).getByRole('rowheader', { name: 'Abgebaut' }).closest('tr')!;
    const [left, right] = within(row).getAllByRole('cell');
    expect(left).toHaveTextContent('5');
    expect(left).not.toHaveAttribute('data-win');
    expect(right).toHaveAttribute('data-win');
  });
});
