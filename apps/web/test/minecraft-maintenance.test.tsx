import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MinecraftContext, type MinecraftCtx } from '../src/pages/minecraft/context.ts';
import { MaintenanceCard } from '../src/pages/minecraft/MaintenanceCard.tsx';
import { mockApi } from './mock-api.ts';

afterEach(() => vi.unstubAllGlobals());
const ctx = { app: { state: 'running' }, busy: false, act: vi.fn() } as unknown as MinecraftCtx;
const show = (onChange = vi.fn()) => {
  render(<MinecraftContext.Provider value={ctx}><MaintenanceCard onChange={onChange} /></MinecraftContext.Provider>);
  return onChange;
};

describe('Wartungsmodus', () => {
  it('fragt vor dem Start nach dem Hinweis und schickt ihn mit', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      'GET /api/minecraft/maintenance': () => ({ json: { on: false, since: null, message: 'Gleich wieder da!', restartNeeded: false } }),
      'PUT /api/minecraft/maintenance': (b) => ({ json: { on: true, since: Date.now(), message: (b as { message: string }).message, restartNeeded: true } }),
    });
    const changed = show();
    await user.click(await screen.findByRole('button', { name: 'Wartung starten' }));
    const input = screen.getByLabelText('Hinweis für die Spieler');
    await user.clear(input);
    await user.type(input, 'Neue Welt');
    await user.click(screen.getAllByRole('button', { name: 'Wartung starten' }).at(-1)!);
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ on: true, message: 'Neue Welt' });
    expect(await screen.findByRole('heading', { name: 'Wartung läuft' })).toBeInTheDocument();
    expect(screen.getByText(/wechselt nach einem Neustart/)).toBeInTheDocument();
    expect(changed).toHaveBeenCalled();
  });

  it('sperrt zu lange Hinweise', async () => {
    const user = userEvent.setup();
    mockApi({ 'GET /api/minecraft/maintenance': () => ({ json: { on: false, since: null, message: 'x', restartNeeded: false } }) });
    show();
    await user.click(await screen.findByRole('button', { name: 'Wartung starten' }));
    await user.type(screen.getByLabelText('Hinweis für die Spieler'), 'a'.repeat(65));
    expect(screen.getAllByRole('button', { name: 'Wartung starten' }).at(-1)).toBeDisabled();
  });

  it('beendet die Wartung mit einem Klick', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      'GET /api/minecraft/maintenance': () => ({ json: { on: true, since: Date.now(), message: 'x', restartNeeded: false } }),
      'PUT /api/minecraft/maintenance': () => ({ json: { on: false, since: null, message: 'x', restartNeeded: false } }),
    });
    show();
    await user.click(await screen.findByRole('button', { name: 'Wartung beenden' }));
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ on: false, message: 'x' });
    expect(await screen.findByRole('heading', { name: 'Wartungsmodus' })).toBeInTheDocument();
  });
});
