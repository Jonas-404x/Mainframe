import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FilesPage } from '../src/pages/minecraft/FilesPage.tsx';
import { mockApi } from './mock-api.ts';

afterEach(() => vi.unstubAllGlobals());
const T = '2026-11-30T10:00:00.000Z';

function renderFiles() {
  let text = 'a=1\n';
  const calls = mockApi({
    'GET /api/minecraft/files?path=': () => ({ json: { path: '', entries: [
      { name: 'config', type: 'dir', size: null, modified: T },
      { name: 'eula.txt', type: 'file', size: 10, modified: T },
      { name: 'evil', type: 'link', size: null, modified: T },
    ] } }),
    'GET /api/minecraft/files?path=config': () => ({ json: { path: 'config', entries: [{ name: 'lithium.properties', type: 'file', size: 4, modified: T }] } }),
    'GET /api/minecraft/files/content?path=config%2Flithium.properties': () => ({ json: { text, modified: T } }),
    'PUT /api/minecraft/files/content?path=config%2Flithium.properties': (b) => { text = (b as { text: string }).text; return { json: { modified: T } }; },
    'DELETE /api/minecraft/files?path=eula.txt': () => ({ status: 409, json: { code: 'protected', message: 'Diese Datei braucht der Server. Sie bleibt.' } }),
  });
  render(<FilesPage />);
  return calls;
}

describe('Dateibrowser', () => {
  it('öffnet Ordner, bearbeitet Text und fragt vor dem Verwerfen', async () => {
    const user = userEvent.setup();
    const calls = renderFiles();
    expect(await screen.findByRole('button', { name: /^evil$/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /^config$/ }));
    expect(await screen.findByRole('button', { name: 'config' })).toHaveAttribute('aria-current', 'page');
    await user.click(await screen.findByRole('button', { name: /lithium\.properties$/ }));
    const area = await screen.findByLabelText('Inhalt von lithium.properties');
    await user.clear(area);
    await user.type(area, 'a=2');
    await user.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.getByText('Änderungen verwerfen?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Weiter bearbeiten' }));
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ text: 'a=2', modified: T }));
    expect(await screen.findByText('lithium.properties ist gespeichert.')).toBeInTheDocument();
  });

  it('Löschen fragt vorher und zeigt, warum es nicht geht', async () => {
    const user = userEvent.setup();
    renderFiles();
    await user.click(await screen.findByRole('button', { name: 'eula.txt löschen' }));
    const dialog = screen.getByRole('dialog', { name: 'eula.txt löschen?' });
    expect(dialog).toHaveTextContent('keinen Papierkorb');
    await user.click(within(dialog).getByRole('button', { name: 'Löschen' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Sie bleibt.');
  });
});
