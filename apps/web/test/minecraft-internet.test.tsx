import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlayitInfo } from '@mainframe/shared';
import { InternetPage } from '../src/pages/minecraft/InternetPage.tsx';
import { mockApi } from './mock-api.ts';

afterEach(() => vi.unstubAllGlobals());

const KEY = 'a'.repeat(64);
const off: PlayitInfo = { installed: false, state: null, error: null, tunnels: [], pending: 0, gamePort: 25565 };
const on: PlayitInfo = {
  installed: true, state: 'running', error: null, pending: 0, gamePort: 25565,
  tunnels: [{ id: 't1', name: 'Minecraft', address: 'wort.gl.joinmc.link', minecraft: true, local: '127.0.0.1:25565', pointsHere: true, disabled: false }],
};

describe('Internet (playit.gg)', () => {
  it('verbindet mit Schlüssel und zeigt die Adresse, trägt sie in Discord ein', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      'GET /api/minecraft/playit': () => ({ json: off }),
      'PUT /api/minecraft/playit': () => ({ json: on }),
      'GET /api/discord': () => ({ json: { address: '' } }),
      'PUT /api/discord': (b) => ({ json: { address: (b as { address: string }).address } }),
    });
    render(<InternetPage />);
    await user.type(await screen.findByLabelText('playit-Schlüssel'), KEY);
    await user.click(screen.getByRole('button', { name: 'Verbinden' }));
    expect(await screen.findByText('wort.gl.joinmc.link')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PUT' && c.path === '/api/minecraft/playit' && JSON.stringify(c.body) === JSON.stringify({ secretKey: KEY }))).toBe(true);
    await user.click(screen.getByRole('button', { name: 'In Discord eintragen' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'In Discord eintragen' })).not.toBeInTheDocument());
    expect(screen.getByText('Die Adresse steht jetzt auch in Discord.')).toBeInTheDocument();
  });

  it('zeigt einen falschen Schlüssel und fehlende Tunnel verständlich', async () => {
    const user = userEvent.setup();
    mockApi({
      'GET /api/minecraft/playit': () => ({ json: off }),
      'PUT /api/minecraft/playit': () => ({ status: 400, json: { code: 'invalid_key', message: 'playit.gg kennt diesen Schlüssel nicht.' } }),
      'GET /api/discord': () => ({ json: { address: '' } }),
    });
    render(<InternetPage />);
    await user.type(await screen.findByLabelText('playit-Schlüssel'), 'b'.repeat(64));
    await user.click(screen.getByRole('button', { name: 'Verbinden' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('playit.gg kennt diesen Schlüssel nicht.');
  });

  it('ohne Tunnel: sagt, was auf playit.gg zu tun ist', async () => {
    mockApi({
      'GET /api/minecraft/playit': () => ({ json: { ...on, tunnels: [] } }),
      'GET /api/discord': () => ({ json: { address: '' } }),
    });
    render(<InternetPage />);
    expect(await screen.findByText(/Leg auf playit.gg einen Tunnel „Minecraft Java“ an/)).toBeInTheDocument();
    expect(screen.queryByText('Adresse für deine Freunde')).not.toBeInTheDocument();
  });
});

describe('Internet: nur Minecraft-Tunnel als Adresse', () => {
  it('zeigt einen fremden UDP-Tunnel nicht als Adresse für Freunde', async () => {
    mockApi({
      'GET /api/minecraft/playit': () => ({ json: { ...on, tunnels: [{ ...on.tunnels[0]!, id: 'u', minecraft: false, address: 'x.ply.gg:5000' }] } }),
      'GET /api/discord': () => ({ json: { address: '' } }),
    });
    render(<InternetPage />);
    expect(await screen.findByText('x.ply.gg:5000')).toBeInTheDocument();
    expect(screen.queryByText('Adresse für deine Freunde')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'In Discord eintragen' })).not.toBeInTheDocument();
  });
});
