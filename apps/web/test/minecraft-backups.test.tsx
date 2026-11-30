import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InstalledApp, MinecraftBackups } from '@mainframe/shared';
import { MinecraftContext, type MinecraftCtx } from '../src/pages/minecraft/context.ts';
import { BackupsPage } from '../src/pages/minecraft/BackupsPage.tsx';
import { SchedulesPage } from '../src/pages/minecraft/SchedulesPage.tsx';
import { mockApi } from './mock-api.ts';

afterEach(() => vi.unstubAllGlobals());

const NAME = 'world_2026-11-30_04-00-00_auto.zip';
const base: MinecraftBackups = {
  diskMounted: true, folder: 'Netzlaufwerk Mainframe › Minecraft-Backups', freeBytes: 1_700_000_000_000,
  backups: [{ name: NAME, world: 'world', kind: 'auto', at: '2026-11-30T03:00:00.000Z', bytes: 45_000_000 }],
  busy: false, schedules: { backup: { enabled: false, time: '04:00', keep: 7 }, restart: { enabled: false, time: '05:00' } },
  lastRun: {}, lastError: null,
};

function renderWith(page: 'backups' | 'schedules', data: MinecraftBackups, extra: Record<string, (b: unknown) => { status?: number; json?: unknown }> = {}) {
  const app: InstalledApp = { id: 'minecraft', name: 'Minecraft', state: 'running', error: null, webUiUrl: null, installedAt: '' };
  const calls = mockApi({ 'GET /api/minecraft/backups': () => ({ json: data }), 'GET /api/minecraft/broadcasts': () => ({ json: [] }), ...extra });
  const ctx = { app, logEpoch: 0, reload: async () => {}, bumpEpoch: () => {} } as unknown as MinecraftCtx;
  render(<MinecraftContext.Provider value={ctx}>{page === 'backups' ? <BackupsPage /> : <SchedulesPage />}</MinecraftContext.Provider>);
  return calls;
}

describe('Backups-Seite', () => {
  it('zeigt Platte und Liste, startet ein Backup', async () => {
    const user = userEvent.setup();
    const calls = renderWith('backups', base, { 'POST /api/minecraft/backups': () => ({ json: { started: true } }) });
    expect(await screen.findByText(/Auf dem PC unter Netzlaufwerk Mainframe/)).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Backups' });
    expect(within(list).getByText('Automatisch')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Jetzt sichern' }));
    expect(calls.some((c) => c.method === 'POST' && c.path === '/api/minecraft/backups')).toBe(true);
    expect(await screen.findByText('Backup läuft …')).toBeInTheDocument();
  });

  it('ohne Festplatte kein Backup-Knopf', async () => {
    renderWith('backups', { ...base, diskMounted: false, backups: [] });
    expect(await screen.findByText(/nicht eingebunden/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Jetzt sichern' })).toBeDisabled();
  });

  it('Wiederherstellen fragt vorher und bietet danach Spielen an', async () => {
    const user = userEvent.setup();
    const calls = renderWith('backups', base, { [`POST /api/minecraft/backups/${NAME}/restore`]: () => ({ json: { name: 'world-backup-2026-11-30', label: 'Neue Welt' } }) });
    await user.click(await screen.findByRole('button', { name: /wiederherstellen$/ }));
    const dialog = screen.getByRole('dialog', { name: 'Backup wiederherstellen?' });
    expect(dialog).toHaveTextContent('Die aktuelle Welt bleibt, wie sie ist.');
    await user.click(within(dialog).getByRole('button', { name: 'Wiederherstellen' }));
    expect(calls.some((c) => c.path === `/api/minecraft/backups/${NAME}/restore`)).toBe(true);
    expect(await screen.findByRole('dialog', { name: 'Neue Welt spielen?' })).toBeInTheDocument();
  });

  it('Löschen fragt vorher', async () => {
    const user = userEvent.setup();
    const calls = renderWith('backups', base, { [`DELETE /api/minecraft/backups/${NAME}`]: () => ({ json: { ok: true } }) });
    await user.click(await screen.findByRole('button', { name: /löschen$/ }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await user.click(within(screen.getByRole('dialog', { name: 'Backup löschen?' })).getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true));
  });
});

describe('Zeitpläne-Seite', () => {
  it('schaltet das tägliche Backup ein und speichert', async () => {
    const user = userEvent.setup();
    const calls = renderWith('schedules', base, {
      'PUT /api/minecraft/schedules': (b) => ({ json: { schedules: b, lastRun: {} } }),
    });
    const [save] = await screen.findAllByRole('button', { name: 'Speichern' });
    expect(save).toBeDisabled();
    await user.click(screen.getByRole('switch', { name: 'Tägliches Backup' }));
    await user.click(save!);
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ backup: { enabled: true, time: '04:00', keep: 7 }, restart: { enabled: false, time: '05:00' } });
    expect(await screen.findByText('Gespeichert.')).toBeInTheDocument();
    expect(screen.getByText(/Ist der Server aus, bleibt er aus/)).toBeInTheDocument();
  });
});

describe('Chat-Nachrichten', () => {
  it('legt eine Nachricht an, speichert und sendet zum Ausprobieren', async () => {
    const user = userEvent.setup();
    const calls = renderWith('schedules', base, {
      'PUT /api/minecraft/broadcasts': (b) => ({ json: (b as { id: string }[]).map((x, i) => ({ ...x, id: `id-${i}` })) }),
      'POST /api/minecraft/broadcasts/send': () => ({ json: { ok: true } }),
    });
    const card = (await screen.findByRole('heading', { name: 'Nachrichten im Chat' })).closest('form')!;
    expect(await within(card).findByText(/Noch keine/)).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Nachricht' }));
    const save = within(card).getByRole('button', { name: 'Speichern' });
    expect(save).toBeDisabled();
    await user.type(within(card).getByRole('textbox', { name: 'Nachricht 1' }), 'Discord: discord.gg/abc');
    await user.click(save);
    const put = calls.find((c) => c.method === 'PUT' && c.path === '/api/minecraft/broadcasts');
    expect(put?.body).toEqual([expect.objectContaining({ text: 'Discord: discord.gg/abc', everyMin: 60, enabled: true })]);
    expect(await within(card).findByText('Gespeichert.')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Nachricht 1 jetzt senden' }));
    expect(await within(card).findByText('Im Chat gesendet.')).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/api/minecraft/broadcasts/send')?.body).toEqual({ text: 'Discord: discord.gg/abc' });
  });
});
