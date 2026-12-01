import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Files } from '../src/pages/Files.tsx';
import { mockApi } from './mock-api.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});
const T = '2026-11-30T10:00:00.000Z';
const GB = 1e9;

function renderFiles(over: Record<string, (b: unknown) => { status?: number; json?: unknown }> = {}) {
  let trash = [{ id: '11111111-1111-4111-8111-111111111111', name: 'alt.txt', from: 'Fotos/alt.txt', deletedAt: T, type: 'file', size: 3 }];
  const calls = mockApi({
    'GET /api/files?path=': () => ({ json: { path: '', writable: true, entries: [
      { name: 'Fotos', type: 'dir', size: null, modified: T, readOnly: false },
      { name: 'Urlaub.mp4', type: 'file', size: 2_500_000, modified: T, readOnly: false },
    ] } }),
    'GET /api/files?path=Fotos': () => ({ json: { path: 'Fotos', writable: true, entries: [] } }),
    'GET /api/files/usage': () => ({ json: {
      mounted: true, totalBytes: 2000 * GB, freeBytes: 500 * GB, usedBytes: 1500 * GB, computing: false, computedAt: T,
      folders: [{ name: 'Backups', bytes: 1200 * GB, readOnly: true }, { name: 'Mainframe', bytes: 300 * GB, readOnly: false }],
    } }),
    'GET /api/files/trash': () => ({ json: { items: trash } }),
    'DELETE /api/files?path=Urlaub.mp4': () => ({ json: { ok: true } }),
    'POST /api/files/trash/restore': () => { trash = []; return { json: { path: 'Fotos/alt.txt' } }; },
    'DELETE /api/files/trash?id=11111111-1111-4111-8111-111111111111': () => { trash = []; return { json: { ok: true } }; },
    'DELETE /api/files/trash?all=1': () => { trash = []; return { json: { ok: true } }; },
    'POST /api/files/mkdir': () => ({ json: { name: 'Neu' } }),
    ...over,
  });
  render(<MemoryRouter><Files /></MemoryRouter>);
  return calls;
}

describe('Seite Dateien', () => {
  it('listet Ordner und Dateien mit Größe und öffnet Ordner', async () => {
    const user = userEvent.setup();
    renderFiles();
    const row = (await screen.findByText('Urlaub.mp4')).closest('li')!;
    expect(row).toHaveTextContent('2,5 MB');
    expect(within(row).getByRole('link', { name: 'Urlaub.mp4 herunterladen' })).toHaveAttribute('href', '/api/files/download?path=Urlaub.mp4');
    await user.click(screen.getByRole('button', { name: /^Fotos$/ }));
    expect(await screen.findByText(/^Der Ordner ist leer./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fotos' })).toHaveAttribute('aria-current', 'page');
  });

  it('zeigt Speicherplatz: belegt, frei und die Ordner', async () => {
    renderFiles();
    const card = (await screen.findByRole('heading', { name: 'Speicherplatz' })).closest('section')!;
    await waitFor(() => expect(card).toHaveTextContent('500,0 GB frei'));
    expect(card).toHaveTextContent('1,5 TB von 2,0 TB belegt');
    expect(within(card).getByText('Backups').closest('li')).toHaveTextContent('Nur lesen');
    expect(within(card).getByText('Mainframe').closest('li')).toHaveTextContent('300,0 GB');
  });

  it('Löschen legt nach Rückfrage in den Papierkorb', async () => {
    const user = userEvent.setup();
    const calls = renderFiles();
    await user.click(await screen.findByRole('button', { name: 'Urlaub.mp4 löschen' }));
    const dialog = screen.getByRole('dialog', { name: 'Urlaub.mp4 löschen?' });
    expect(dialog).toHaveTextContent('Papierkorb');
    await user.click(within(dialog).getByRole('button', { name: 'In den Papierkorb' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === '/api/files?path=Urlaub.mp4')).toBe(true));
    expect(await screen.findByText('Urlaub.mp4 liegt im Papierkorb.')).toBeInTheDocument();
  });

  it('geschützte Ordner: keine Knöpfe zum Ändern', async () => {
    renderFiles({
      'GET /api/files?path=': () => ({ json: { path: '', writable: false, entries: [{ name: 'Backup', type: 'dir', size: null, modified: T, readOnly: true }] } }),
    });
    const row = (await screen.findByText('Backup')).closest('li')!;
    expect(within(row).queryByRole('button', { name: /umbenennen|löschen/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Hochladen' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Neuer Ordner' })).toBeNull();
    expect(screen.getAllByText('Nur lesen').length).toBeGreaterThan(0);
  });

  it('Papierkorb: zurückholen', async () => {
    const user = userEvent.setup();
    const calls = renderFiles();
    await user.click(await screen.findByRole('button', { name: /Papierkorb/ }));
    await user.click(await screen.findByRole('button', { name: 'alt.txt wiederherstellen' }));
    await waitFor(() => expect(calls.find((c) => c.path === '/api/files/trash/restore')?.body).toEqual({ id: '11111111-1111-4111-8111-111111111111' }));
    expect(await screen.findByText('alt.txt ist zurück in Fotos.')).toBeInTheDocument();
  });

  it('Papierkorb: endgültig löschen nur nach Bestätigung', async () => {
    const user = userEvent.setup();
    const calls = renderFiles();
    await user.click(await screen.findByRole('button', { name: /Papierkorb/ }));
    await user.click(await screen.findByRole('button', { name: 'alt.txt endgültig löschen' }));
    const dialog = screen.getByRole('dialog', { name: 'alt.txt endgültig löschen?' });
    expect(dialog).toHaveTextContent('nicht rückgängig');
    await user.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    expect(calls.some((c) => c.method === 'DELETE' && c.path.startsWith('/api/files/trash'))).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Papierkorb leeren' }));
    const all = screen.getByRole('dialog', { name: 'Papierkorb leeren?' });
    await user.click(within(all).getByRole('button', { name: 'Endgültig löschen' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === '/api/files/trash?all=1')).toBe(true));
  });

  it('bietet Ordner als ZIP an, auch geschützte', async () => {
    renderFiles({
      'GET /api/files?path=': () => ({ json: { path: '', writable: false, entries: [{ name: 'Main PC Daten', type: 'dir', size: null, modified: T, readOnly: true }] } }),
    });
    const link = await screen.findByRole('link', { name: 'Main PC Daten als ZIP herunterladen' });
    expect(link).toHaveAttribute('href', '/api/files/zip?path=Main%20PC%20Daten');
  });

  it('legt einen Ordner an', async () => {
    const user = userEvent.setup();
    const calls = renderFiles();
    await user.click(await screen.findByRole('button', { name: 'Neuer Ordner' }));
    await user.type(screen.getByLabelText('Name'), 'Neu');
    await user.click(screen.getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(calls.find((c) => c.path === '/api/files/mkdir')?.body).toEqual({ path: '', name: 'Neu' }));
  });
});
