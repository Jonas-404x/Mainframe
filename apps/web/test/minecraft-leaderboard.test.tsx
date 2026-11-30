import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MinecraftContext, type MinecraftCtx } from '../src/pages/minecraft/context.ts';
import { LeaderboardPage } from '../src/pages/minecraft/LeaderboardPage.tsx';
import { mockApi } from './mock-api.ts';

afterEach(() => vi.unstubAllGlobals());
const s = (playTimeSeconds: number, blocksMined: number) => ({ playTimeSeconds, blocksMined, mobKills: 0, deaths: 0, playerKills: 0, jumps: 0, distanceKm: 0 });

describe('Bestenliste', () => {
  it('sortiert nach Kategorie und lässt Nullen weg', async () => {
    const user = userEvent.setup();
    mockApi({ 'GET /api/minecraft/leaderboard': () => ({ json: [
      { name: 'Alex', uuid: '853c80ef-3c37-49fd-aa49-938b674adae6', stats: s(7200, 5) },
      { name: 'Steve', uuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5', stats: s(3600, 900) },
      { name: 'Bob', uuid: '11111111-2222-4333-8444-555555555555', stats: s(60, 0) },
    ] }) });
    render(<MinecraftContext.Provider value={{ logEpoch: 0 } as unknown as MinecraftCtx}><LeaderboardPage /></MinecraftContext.Provider>);
    const names = async () => within(await screen.findByRole('list', { name: /Bestenliste/ })).getAllByRole('listitem').map((li) => li.querySelector('.mc-lb-name')?.textContent);
    expect(await names()).toEqual(['Alex', 'Steve', 'Bob']);
    await user.click(screen.getByRole('tab', { name: 'Abgebaut' }));
    expect(await names()).toEqual(['Steve', 'Alex']);
  });
});
