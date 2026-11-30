import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InstalledApp, MinecraftInfo } from '@mainframe/shared';
import { LiveProvider } from '../src/api/live.tsx';
import { Minecraft } from '../src/pages/Minecraft.tsx';
import { fakeSocket } from './fake-socket.ts';
import { mockApi } from './mock-api.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const running: InstalledApp = { id: 'minecraft', name: 'Minecraft', state: 'running', error: null, webUiUrl: null, installedAt: '' };
const info: MinecraftInfo = {
  address: '192.168.1.20:25565', port: 25565, serverType: 'FABRIC', version: '26.3', memory: '4G',
  perfMods: true, skippedMods: ['krypton'], modDir: 'mods',
};

function renderPage(apps: InstalledApp[], extra: Parameters<typeof mockApi>[0] = {}, at = '/minecraft') {
  const calls = mockApi({
    'GET /api/apps': () => ({ json: apps }),
    'GET /api/minecraft/versions': () => ({ json: ['26.3', '26.2', '26.1'] }),
    'GET /api/minecraft/info': () => ({ json: info }),
    'GET /api/minecraft/mods': () => ({ json: [{ name: 'lithium.jar', size: 700_000 }] }),
    'POST /api/apps/minecraft/install': () => ({ json: running }),
    'POST /api/minecraft/command': () => ({ json: { output: 'There are 0 of a max of 20 players online' } }),
    'PUT /api/minecraft/mods/sodium-extra.jar': () => ({ status: 204 }),
    'GET /api/minecraft/status': () => ({ json: { online: 1, max: 20, tps: 19.8, startedAt: new Date(Date.now() - 3_600_000).toISOString(), restartNeeded: false } }),
    'GET /api/minecraft/properties': () => ({ json: { values: { motd: '§6Hallo', 'max-players': '20', gamemode: 'survival', difficulty: 'easy', hardcore: 'false', 'white-list': 'false', 'allow-flight': 'false', 'view-distance': '10', 'simulation-distance': '10', 'spawn-protection': '16', 'pause-when-empty-seconds': '60' }, restartNeeded: false } }),
    'PUT /api/minecraft/properties': () => ({ json: { restartNeeded: true } }),
    'GET /api/minecraft/gamerules': () => ({ json: { pvp: 'true', keep_inventory: 'false', players_sleeping_percentage: '100' } }),
    'PUT /api/minecraft/gamerules': (b) => ({ json: b }),
    'GET /api/minecraft/worlds': () => ({ json: { current: { name: 'world', size: 5_000_000 }, old: [], seed: '' } }),
    'POST /api/minecraft/world/new': () => ({ json: { archived: 'world-alt-2026-11-28-1200', started: true } }),
    'GET /api/apps/usage': () => ({ json: [] }),
    ...extra,
  });
  const socket = fakeSocket();
  render(
    <MemoryRouter initialEntries={[at]}>
      <LiveProvider socket={socket}>
        <Routes>
          <Route path="/minecraft/*" element={<Minecraft />} />
        </Routes>
      </LiveProvider>
    </MemoryRouter>,
  );
  return { calls, socket };
}

describe('Minecraft einrichten', () => {
  it('richtet erst nach dem EULA-Haken ein und schickt die gewählten Werte', async () => {
    const user = userEvent.setup();
    const { calls } = renderPage([]);
    const button = await screen.findByRole('button', { name: 'Server einrichten' });
    expect(button).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Version' }));
    expect(await screen.findByRole('option', { name: /26.3.*neueste/ })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('checkbox', { name: /Minecraft-EULA/ }));
    expect(button).toBeEnabled();
    await user.click(button);
    await waitFor(() => expect(calls.some((c) => c.path === '/api/apps/minecraft/install')).toBe(true));
    const install = calls.find((c) => c.path === '/api/apps/minecraft/install')!;
    expect(install.body).toEqual({ values: { serverType: 'FABRIC', version: '26.3', memory: '4G', perfMods: true, eula: true } });
  });

  it('zeigt die Spar-Mods nur bei Fabric', async () => {
    const user = userEvent.setup();
    renderPage([]);
    expect(await screen.findByRole('checkbox', { name: /Spar-Mods/ })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Paper/ }));
    expect(screen.queryByRole('checkbox', { name: /Spar-Mods/ })).not.toBeInTheDocument();
  });

  it('bietet ohne Versionsliste ein Textfeld an', async () => {
    renderPage([], { 'GET /api/minecraft/versions': () => ({ status: 502, json: { code: 'versions_unavailable', message: 'weg' } }) });
    expect(await screen.findByRole('textbox', { name: 'Version' })).toHaveValue('26.3');
  });
});

describe('Minecraft-Server', () => {
  it('zeigt Adresse, Version und fehlende Spar-Mods', async () => {
    renderPage([running]);
    expect(await screen.findByText('192.168.1.20:25565')).toBeInTheDocument();
    expect(screen.getByText(/Fabric 26\.3/)).toBeInTheDocument();
    expect(screen.getByText(/krypton/)).toBeInTheDocument();
  });

  it('schickt Befehle, zeigt die Antwort und holt den Verlauf mit Pfeil hoch', async () => {
    const user = userEvent.setup();
    const { calls, socket } = renderPage([running], {}, '/minecraft/konsole');
    await screen.findByRole('textbox', { name: 'Befehl' });
    expect(socket.sent).toContainEqual({ type: 'subscribe-logs', appId: 'minecraft' });
    act(() => socket.emit({ type: 'log', appId: 'minecraft', line: '[Server] Done (3.2s)!' }));
    expect(screen.getByTestId('console-lines')).toHaveTextContent('Done (3.2s)!');

    const input = screen.getByRole('textbox', { name: 'Befehl' });
    await user.type(input, 'list{Enter}');
    await waitFor(() => expect(screen.getByTestId('console-lines')).toHaveTextContent('There are 0 of a max of 20 players online'));
    expect(calls.find((c) => c.path === '/api/minecraft/command')!.body).toEqual({ command: 'list' });
    expect(input).toHaveValue('');
    await user.type(input, '{ArrowUp}');
    expect(input).toHaveValue('list');
  });

  it('abonniert nach einem Neustart den neuen Log-Strom', async () => {
    const user = userEvent.setup();
    const { socket } = renderPage([running], { 'POST /api/apps/minecraft/restart': () => ({ status: 204 }) }, '/minecraft/konsole');
    await screen.findByRole('textbox', { name: 'Befehl' });
    await user.click(screen.getByRole('button', { name: 'Neu starten' }));
    await waitFor(() => expect(socket.sent.filter((m) => m.type === 'subscribe-logs')).toHaveLength(2));
    expect(socket.sent).toContainEqual({ type: 'unsubscribe-logs', appId: 'minecraft' });
  });

  it('lädt eine hineingezogene Mod hoch und bietet einen Neustart an', async () => {
    const { calls } = renderPage([running], {}, '/minecraft/mods');
    const zone = await screen.findByTestId('mod-drop');
    expect(await screen.findByText('lithium.jar')).toBeInTheDocument();
    const file = new File(['jar'], 'sodium-extra.jar', { type: 'application/java-archive' });
    fireEvent.drop(zone, { dataTransfer: { files: [file], types: ['Files'] } });
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.path === '/api/minecraft/mods/sodium-extra.jar')).toBe(true));
    expect(await screen.findByText('Wird beim nächsten Neustart aktiv.')).toBeInTheDocument();
  });

  it('nimmt nur .jar-Dateien an', async () => {
    const { calls } = renderPage([running], {}, '/minecraft/mods');
    const zone = await screen.findByTestId('mod-drop');
    fireEvent.drop(zone, { dataTransfer: { files: [new File(['x'], 'notes.txt')], types: ['Files'] } });
    expect(await screen.findByText(/Nur \.jar-Dateien/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });
});

describe('Minecraft-Panel', () => {
  it('zeigt die Leiste mit Gruppen; „Kommt bald“ ist kein Link', async () => {
    renderPage([running]);
    const nav = await screen.findByRole('navigation', { name: 'Minecraft-Bereiche' });
    for (const g of ['Server', 'Welt', 'Inhalte', 'Einstellungen']) expect(nav).toHaveTextContent(g);
    expect(screen.getByRole('link', { name: 'Eigenschaften' })).toHaveAttribute('href', '/minecraft/eigenschaften');
    expect(screen.getByRole('link', { name: 'Backups' })).toHaveAttribute('href', '/minecraft/backups');
    expect(screen.queryByRole('link', { name: /Dateien/ })).not.toBeInTheDocument();
    expect(nav).toHaveTextContent('Kommt bald');
    expect(await screen.findByText('1/20 online')).toBeInTheDocument();
  });

  it('Übersicht: Kacheln mit Spielern und TPS', async () => {
    renderPage([running]);
    expect(await screen.findByText('192.168.1.20:25565')).toBeInTheDocument();
    expect(await screen.findByText('19,8')).toBeInTheDocument();
    expect(screen.getByText('Läuft seit')).toBeInTheDocument();
  });

  it('Deep-Link ohne Server zeigt das Einrichten', async () => {
    renderPage([], {}, '/minecraft/eigenschaften');
    expect(await screen.findByRole('button', { name: 'Server einrichten' })).toBeInTheDocument();
  });

  it('Aussehen: Farbknopf fügt &-Code ein, gespeichert wird §', async () => {
    const user = userEvent.setup();
    const { calls } = renderPage([running], {}, '/minecraft/aussehen');
    const area = await screen.findByRole('textbox', { name: 'Beschreibung' });
    await waitFor(() => expect(area).toHaveValue('&6Hallo'));
    await user.clear(area);
    await user.click(screen.getByRole('button', { name: 'Rot' }));
    await user.type(area, 'Wartung');
    expect(area).toHaveValue('&cWartung');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/api/minecraft/properties')?.body).toEqual({ motd: '§cWartung' }));
    expect(await screen.findByText(/Wirkt nach einem Neustart/)).toBeInTheDocument();
  });

  it('Aussehen: zu lange Zeile sperrt das Speichern', async () => {
    const user = userEvent.setup();
    renderPage([running], {}, '/minecraft/aussehen');
    const area = await screen.findByRole('textbox', { name: 'Beschreibung' });
    await waitFor(() => expect(area).toHaveValue('&6Hallo'));
    fireEvent.change(area, { target: { value: 'x'.repeat(121) } });
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /Wartung/ }));
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeEnabled();
  });

  it('Eigenschaften: schickt nur Geändertes', async () => {
    const user = userEvent.setup();
    const { calls } = renderPage([running], {}, '/minecraft/eigenschaften');
    const max = await screen.findByLabelText('Max. Spieler');
    await waitFor(() => expect(max).toHaveValue(20));
    await user.clear(max);
    await user.type(max, '8');
    await user.click(screen.getByRole('switch', { name: 'Whitelist' }));
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/api/minecraft/properties')?.body).toEqual({ 'max-players': '8', 'white-list': 'true' }));
  });

  it('Eigenschaften: Papers -1 beim Pausieren sperrt das Speichern nicht', async () => {
    const user = userEvent.setup();
    const { calls } = renderPage([running], {
      'GET /api/minecraft/properties': () => ({ json: { values: { 'pause-when-empty-seconds': '-1', 'white-list': 'false', 'max-players': '20' }, restartNeeded: false } }),
    }, '/minecraft/eigenschaften');
    const wl = await screen.findByRole('switch', { name: 'Whitelist' });
    await waitFor(() => expect(screen.getByLabelText('Pausieren wenn leer')).toHaveValue(-1));
    await user.click(wl);
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/api/minecraft/properties')?.body).toEqual({ 'white-list': 'true' }));
  });

  it('Spielregeln erscheinen, sobald RCON nach dem Start bereit ist', async () => {
    let ready = false;
    renderPage([running], {
      'GET /api/minecraft/gamerules': () => (ready ? { json: { pvp: 'true' } } : { status: 409, json: { code: 'not_ready', message: 'startet noch' } }),
    }, '/minecraft/eigenschaften');
    expect(await screen.findByText(/Die Spielregeln erscheinen gleich/)).toBeInTheDocument();
    ready = true;
    expect(await screen.findByRole('switch', { name: 'PvP' }, { timeout: 5000 })).toHaveAttribute('aria-checked', 'true');
  }, 10_000);

  it('Spielregeln wirken sofort per Schalter', async () => {
    const user = userEvent.setup();
    const { calls } = renderPage([running], {}, '/minecraft/eigenschaften');
    const keep = await screen.findByRole('switch', { name: 'Inventar behalten' });
    expect(keep).toHaveAttribute('aria-checked', 'false');
    await user.click(keep);
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/api/minecraft/gamerules')?.body).toEqual({ name: 'keep_inventory', value: 'true' }));
    expect(keep).toHaveAttribute('aria-checked', 'true');
  });

  it('Spielregeln sind aus, wenn der Server nicht läuft', async () => {
    const { calls } = renderPage([{ ...running, state: 'stopped' }], {}, '/minecraft/eigenschaften');
    expect(await screen.findByText('Spielregeln gehen nur, während der Server läuft.')).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'PvP' })).not.toBeInTheDocument();
    expect(calls.some((c) => c.path === '/api/minecraft/gamerules')).toBe(false);
  });

  it('Neue Welt schickt den Seed und meldet, wo die alte liegt', async () => {
    const user = userEvent.setup();
    const { calls } = renderPage([running], {}, '/minecraft/welten');
    await user.click(await screen.findByRole('button', { name: 'Neue Welt erzeugen' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(screen.getByLabelText('Seed (optional)'), '4242');
    await user.click(within(dialog).getByRole('button', { name: 'Neue Welt erzeugen' }));
    await waitFor(() => expect(calls.find((c) => c.path === '/api/minecraft/world/new')?.body).toEqual({ seed: '4242' }));
    expect(await screen.findByText(/world-alt-2026-11-28-1200/)).toBeInTheDocument();
  });

  it('Welt wechseln: zeigt den Namen aus dem Spiel und schickt den Ordner', async () => {
    const user = userEvent.setup();
    const worlds = { current: { name: 'world', size: 5_000_000, label: 'Hauptwelt' }, old: [{ name: 'Insel', size: 1_000, label: 'Meine Insel' }], seed: '' };
    const { calls } = renderPage([running], {
      'GET /api/minecraft/worlds': () => ({ json: worlds }),
      'POST /api/minecraft/world/switch': () => ({ json: { started: true, current: 'Insel' } }),
    }, '/minecraft/welten');
    expect(await screen.findByText('Hauptwelt')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Meine Insel spielen' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Die aktuelle Welt bleibt erhalten');
    await user.click(within(dialog).getByRole('button', { name: 'Diese Welt spielen' }));
    await waitFor(() => expect(calls.find((c) => c.path === '/api/minecraft/world/switch')?.body).toEqual({ name: 'Insel' }));
    expect(await screen.findByText(/Jetzt läuft Meine Insel/)).toBeInTheDocument();
  });

  it('Welt hochladen: nur ZIP, mit Fortschritt, meldet die neue Welt', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const sent: { url: string; type: string | null }[] = [];
    class FakeXhr {
      upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      status = 0;
      responseText = '';
      withCredentials = false;
      private url = '';
      private type: string | null = null;
      open(_m: string, url: string) { this.url = url; }
      setRequestHeader(k: string, v: string) { if (k === 'content-type') this.type = v; }
      send() {
        sent.push({ url: this.url, type: this.type });
        this.upload.onprogress?.({ lengthComputable: true, loaded: 5, total: 10 });
        setTimeout(() => {
          this.status = 200;
          this.responseText = JSON.stringify({ name: 'Insel', label: 'Meine Insel' });
          this.onload?.();
        }, 10);
      }
    }
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    renderPage([running], {}, '/minecraft/welten');
    const input = await screen.findByLabelText('Welt auswählen');
    await user.upload(input, new File(['x'], 'notiz.txt', { type: 'text/plain' }));
    expect(await screen.findByText(/Nur .zip-Dateien/)).toBeInTheDocument();
    expect(sent).toEqual([]);
    await user.upload(input, new File(['PK'], 'Meine Insel.zip', { type: 'application/zip' }));
    expect(await screen.findByText(/Meine Insel ist da/)).toBeInTheDocument();
    expect(sent).toEqual([{ url: '/api/minecraft/worlds/upload?file=Meine%20Insel.zip', type: 'application/zip' }]);
  });

  it('Stoppen fragt erst nach und ist rot', async () => {
    const user = userEvent.setup();
    const { calls } = renderPage([running], { 'POST /api/apps/minecraft/stop': () => ({ status: 204 }) });
    const stop = await screen.findByRole('button', { name: 'Stoppen' });
    expect(stop).toHaveClass('button-destructive');
    await user.click(stop);
    const dialog = await screen.findByRole('dialog', { name: 'Server stoppen?' });
    await user.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    expect(calls.some((c) => c.path === '/api/apps/minecraft/stop')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Stoppen' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stoppen' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/api/apps/minecraft/stop')).toBe(true));
  });

  it('zeigt statt der Knöpfe, dass der Server hochfährt', async () => {
    renderPage([{ ...running, health: 'starting' }]);
    expect((await screen.findAllByText('Fährt hoch …')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Stoppen' })).not.toBeInTheDocument();
  });

  it('Löschen mit Daten verlangt das Bestätigungswort', async () => {
    const user = userEvent.setup();
    const { calls } = renderPage([running], { 'DELETE /api/apps/minecraft': () => ({ status: 204 }) }, '/minecraft/software');
    await user.click(await screen.findByRole('button', { name: 'Server löschen' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Welt und alle Daten löschen' }));
    const go = within(dialog).getByRole('button', { name: 'Alles löschen' });
    expect(go).toBeDisabled();
    await user.type(within(dialog).getByRole('textbox'), 'löschen');
    expect(go).toBeEnabled();
    await user.click(go);
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === '/api/apps/minecraft?deleteData=true')).toBe(true));
  });
});

describe('Apps-Seite', () => {
  it('schickt Minecraft zum Einrichten in den Minecraft-Tab', async () => {
    const { Apps } = await import('../src/pages/Apps.tsx');
    mockApi({
      'GET /api/catalog': () => ({ json: [{ id: 'minecraft', name: 'Minecraft', description: 'x', icon: 'pickaxe', fields: [], ports: [] }] }),
      'GET /api/apps': () => ({ json: [] }),
      'GET /api/apps/usage': () => ({ json: [] }),
    });
    render(
      <MemoryRouter>
        <LiveProvider socket={fakeSocket()}>
          <Apps />
        </LiveProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('link', { name: 'Minecraft einrichten' })).toHaveAttribute('href', '/minecraft');
  });
});
