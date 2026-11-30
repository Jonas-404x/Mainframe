import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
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
  lastRun: {}, lastError: null, totalBytes: 2_000_000_000_000, nextBackupAt: null,
  days: Array.from({ length: 14 }, (_, i) => ({ day: `2026-11-${String(17 + i).padStart(2, '0')}`, state: i === 13 ? 'ok' : i === 12 ? 'failed' : 'none' })),
};

function renderWith(page: 'backups' | 'schedules', data: MinecraftBackups, extra: Record<string, (b: unknown) => { status?: number; json?: unknown }> = {}) {
  const app: InstalledApp = { id: 'minecraft', name: 'Minecraft', state: 'running', error: null, webUiUrl: null, installedAt: '' };
  const calls = mockApi({ 'GET /api/minecraft/backups': () => ({ json: data }), 'GET /api/minecraft/broadcasts': () => ({ json: [] }), ...extra });
  const ctx = { app, logEpoch: 0, reload: async () => {}, bumpEpoch: () => {} } as unknown as MinecraftCtx;
  render(<MemoryRouter><MinecraftContext.Provider value={ctx}>{page === 'backups' ? <BackupsPage /> : <SchedulesPage />}</MinecraftContext.Provider></MemoryRouter>);
  return calls;
}

describe('Backups-Seite', () => {
  it('zeigt Platte und Liste, startet ein Backup', async () => {
    const user = userEvent.setup();
    const calls = renderWith('backups', base, { 'POST /api/minecraft/backups': () => ({ json: { started: true } }) });
    expect(await screen.findByText(/Auf dem PC unter Netzlaufwerk Mainframe/)).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Backups' });
    expect(within(list).getByText('Geplant')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Jetzt sichern' }));
    expect(calls.some((c) => c.method === 'POST' && c.path === '/api/minecraft/backups')).toBe(true);
    expect(await screen.findByText('Backup läuft …')).toBeInTheDocument();
  });

  it('ohne Festplatte kein Backup-Knopf', async () => {
    renderWith('backups', { ...base, diskMounted: false, backups: [] });
    expect(await screen.findByText(/nicht eingebunden/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Jetzt sichern' })).toBeDisabled();
  });

  it('Zurückholen fragt vorher und bietet danach Spielen an', async () => {
    const user = userEvent.setup();
    const calls = renderWith('backups', base, { [`POST /api/minecraft/backups/${NAME}/restore`]: () => ({ json: { name: 'world-backup-2026-11-30', label: 'Neue Welt' } }) });
    await user.click(await screen.findByRole('button', { name: /zurückholen$/ }));
    const dialog = screen.getByRole('dialog', { name: 'Backup zurückholen?' });
    expect(dialog).toHaveTextContent('Die aktuelle Welt bleibt, wie sie ist.');
    await user.click(within(dialog).getByRole('button', { name: 'Zurückholen' }));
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

describe('Backups-Überblick', () => {
  it('zeigt Zahlen, Plattenbalken und 14 Tage', async () => {
    renderWith('backups', { ...base, nextBackupAt: '2026-12-01T03:00:00.000Z' });
    const tiles = await screen.findByRole('list', { name: 'Überblick' });
    const items = within(tiles).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Backups1');
    expect(items[1]).toHaveTextContent('45 MB');
    expect(items[3]).not.toHaveTextContent('Aus');
    const bar = screen.getByRole('img', { name: /^Backups 45 MB, andere Daten .*, frei 1,7 TB$/ });
    expect(bar).toBeInTheDocument();
    expect(screen.getByText('2 TB insgesamt')).toBeInTheDocument();
    const days = within(screen.getByRole('list', { name: 'Letzte 14 Tage' })).getAllByRole('listitem');
    expect(days).toHaveLength(14);
    expect(days[13]).toHaveAttribute('data-state', 'ok');
    expect(days[13]).toHaveAccessibleName(/gesichert$/);
    expect(days[12]).toHaveAccessibleName(/fehlgeschlagen$/);
    expect(days[0]).toHaveAccessibleName(/kein Backup$/);
  });

  it('ohne Zeitplan zeigt „Nächstes“ Aus mit Weg zu den Zeitplänen', async () => {
    renderWith('backups', base);
    const tiles = await screen.findByRole('list', { name: 'Überblick' });
    const next = within(tiles).getAllByRole('listitem')[3]!;
    expect(next).toHaveTextContent('Aus');
    expect(within(next).getByRole('link', { name: 'Zeitplan einstellen' })).toHaveAttribute('href', '/minecraft/zeitplaene');
  });

  it('leerer Zustand bietet Jetzt sichern und Zeitpläne', async () => {
    const user = userEvent.setup();
    const calls = renderWith('backups', { ...base, backups: [], days: base.days.map((d) => ({ ...d, state: 'none' as const })) }, {
      'POST /api/minecraft/backups': () => ({ json: { started: true } }),
    });
    const empty = (await screen.findByRole('heading', { name: 'Noch kein Backup' })).closest('section')!;
    expect(within(empty).getByRole('link', { name: 'Zeitpläne' })).toHaveAttribute('href', '/minecraft/zeitplaene');
    expect(screen.getAllByRole('button', { name: 'Jetzt sichern' })).toHaveLength(1);
    expect(screen.queryByRole('list', { name: 'Backups' })).toBeNull();
    await user.click(within(empty).getByRole('button', { name: 'Jetzt sichern' }));
    expect(calls.some((c) => c.method === 'POST' && c.path === '/api/minecraft/backups')).toBe(true);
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
