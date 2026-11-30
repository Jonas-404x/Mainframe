import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdvancementsCard } from '../src/pages/minecraft/AdvancementsCard.tsx';
import { mockApi } from './mock-api.ts';

afterEach(() => vi.unstubAllGlobals());

describe('Neueste Erfolge', () => {
  it('zeigt Erfolge neueste zuerst mit Art', async () => {
    mockApi({ 'GET /api/minecraft/advancements': () => ({ json: [
      { at: Date.now() - 120_000, player: 'Steve', uuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5', title: 'Alle Effekte', kind: 'challenge' },
      { at: Date.now() - 7_200_000, player: 'Alex', uuid: '853c80ef-3c37-49fd-aa49-938b674adae6', title: 'Diamanten!', kind: 'task' },
    ] }) });
    render(<AdvancementsCard />);
    const items = within(await screen.findByRole('list', { name: 'Neueste Erfolge' })).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Steve hat [Alle Effekte] geschafftHerausforderung');
    expect(items[0]).toHaveTextContent('vor 2 Min.');
    expect(items[1]).toHaveTextContent('Alex hat [Diamanten!] geschafft');
  });

  it('sagt, wenn es noch keine gibt', async () => {
    mockApi({ 'GET /api/minecraft/advancements': () => ({ json: [] }) });
    render(<AdvancementsCard />);
    expect(await screen.findByText(/Noch keine Erfolge/)).toBeInTheDocument();
  });
});
