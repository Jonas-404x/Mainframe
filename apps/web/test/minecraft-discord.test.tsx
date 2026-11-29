import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DiscordInfo } from '@mainframe/shared';
import { DiscordPage } from '../src/pages/minecraft/DiscordPage.tsx';
import { mockApi } from './mock-api.ts';

afterEach(() => vi.unstubAllGlobals());

const base: DiscordInfo = { enabled: false, guildId: '', statusChannelId: '', chatChannelId: '', serverName: '', events: { chat: true, discordToGame: true, join: true, leave: true, death: true, advancement: true, startStop: true }, hasToken: false, state: 'off', error: null, address: '', commandsChannelId: '', addressChannelId: '', warnings: [] };

describe('Discord-Seite', () => {
  it('speichert den Token und zeigt ihn danach nicht mehr', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      'GET /api/discord': () => ({ json: base }),
      'PUT /api/discord/token': () => ({ json: { ...base, hasToken: true, state: 'off' } }),
    });
    render(<DiscordPage />);
    await user.type(await screen.findByLabelText('Bot-Token'), 'abc.def.ghi');
    await user.click(screen.getByRole('button', { name: 'Token speichern' }));
    expect(await screen.findByRole('button', { name: 'Token entfernen' })).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/api/discord/token')?.body).toEqual({ token: 'abc.def.ghi' });
  });

  it('prüft IDs und speichert sie', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      'GET /api/discord': () => ({ json: base }),
      'PUT /api/discord': (b) => ({ json: { ...base, ...(b as object), state: 'incomplete' } }),
    });
    render(<DiscordPage />);
    const field = await screen.findByLabelText('Server-ID');
    await user.type(field, '123');
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
    await user.clear(field);
    await user.type(field, '111111111111111111');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && (c.body as Record<string, string>).guildId === '111111111111111111')).toBe(true));
    expect(await screen.findByText('Es fehlt noch etwas')).toBeInTheDocument();
  });

  it('zeigt die Verbindung und Fehler', async () => {
    mockApi({ 'GET /api/discord': () => ({ json: { ...base, enabled: true, hasToken: true, state: 'error', error: 'Discord bridge start failed.' } }) });
    render(<DiscordPage />);
    expect(await screen.findByText('Keine Verbindung')).toBeInTheDocument();
    expect(screen.getByText('Discord bridge start failed.')).toBeInTheDocument();
  });
});

describe('Discord-Seite: Nachrichten und Name', () => {
  it('schaltet einzelne Nachrichten und speichert den Servernamen', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      'GET /api/discord': () => ({ json: base }),
      'PUT /api/discord': (b) => {
        const body = b as Partial<DiscordInfo>;
        return { json: { ...base, ...body, events: { ...base.events, ...body.events } } };
      },
    });
    render(<DiscordPage />);
    await user.click(await screen.findByRole('switch', { name: 'Tode' }));
    await waitFor(() => expect(calls.some((c) => JSON.stringify(c.body ?? null) === '{"events":{"death":false}}')).toBe(true));
    await user.type(screen.getByLabelText('Servername'), 'Jonas Craft');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(calls.some((c) => (c.body as Record<string, string> | undefined)?.serverName === 'Jonas Craft')).toBe(true));
  });
});

describe('Discord-Seite: Entwürfe', () => {
  it('ein Schalter wirft nicht gespeicherte Eingaben nicht weg', async () => {
    const user = userEvent.setup();
    mockApi({
      'GET /api/discord': () => ({ json: base }),
      'PUT /api/discord': (b) => ({ json: { ...base, events: { ...base.events, ...(b as Partial<DiscordInfo>).events } } }),
    });
    render(<DiscordPage />);
    await user.type(await screen.findByLabelText('Servername'), 'Entwurf');
    await user.click(screen.getByRole('switch', { name: 'Tode' }));
    await screen.findByText('Tode: aus.');
    expect(screen.getByLabelText('Servername')).toHaveValue('Entwurf');
  });
});

describe('Discord-Seite: Adresse und Info-Karten', () => {
  it('prüft die Adresse, speichert sie mit den Kanälen und zeigt Hinweise', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      'GET /api/discord': () => ({ json: { ...base, warnings: ['Info-Karte „Befehle“ ging nicht.'] } }),
      'PUT /api/discord': (b) => ({ json: { ...base, ...(b as object) } }),
    });
    render(<DiscordPage />);
    expect(await screen.findByText('Info-Karte „Befehle“ ging nicht.')).toBeInTheDocument();
    const address = screen.getByLabelText('Serveradresse');
    await user.type(address, 'https://x');
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
    expect(screen.getByText(/Adresse wie/)).toBeInTheDocument();
    await user.clear(address);
    await user.type(address, 'mc.example.org:25565');
    await user.type(screen.getByLabelText('Befehle-Kanal'), '444444444444444444');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(calls.some((c) => {
      const body = c.body as Record<string, string> | undefined;
      return body?.address === 'mc.example.org:25565' && body.commandsChannelId === '444444444444444444';
    })).toBe(true));
  });
});
