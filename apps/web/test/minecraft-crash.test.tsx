import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MinecraftCrash } from '@mainframe/shared';
import { CrashBanner } from '../src/pages/minecraft/CrashBanner.tsx';
import { mockApi } from './mock-api.ts';

afterEach(() => vi.unstubAllGlobals());

const crash: MinecraftCrash = {
  id: 'crash-2026-11-28_19.12.19-server.txt', at: '2026-11-28T18:12:19.000Z', title: 'Zu viel TNT auf einmal',
  detail: '18.546 TNT in der Oberwelt.', fix: 'Weniger TNT auf einmal zünden.', mod: null, source: 'crash-report',
  file: 'crash-reports/crash-2026-11-28_19.12.19-server.txt', recent: 5,
};

describe('Absturz-Meldung', () => {
  it('erklärt den Absturz, verlinkt den Bericht und lässt sich ausblenden', async () => {
    const user = userEvent.setup();
    const calls = mockApi({ 'GET /api/minecraft/crash': () => ({ json: { crash } }), 'POST /api/minecraft/crash/dismiss': () => ({ json: { ok: true } }) });
    render(<MemoryRouter><CrashBanner state="running" /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Absturz: Zu viel TNT auf einmal' })).toBeInTheDocument();
    expect(screen.getByText(/5-mal in den letzten 24 Stunden/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Absturzbericht ansehen' })).toHaveAttribute('href', '/minecraft/dateien?pfad=crash-reports');
    await user.click(screen.getByRole('button', { name: 'Absturz ausblenden' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ id: crash.id });
  });

  it('Startfehler: bleibt stehen, ohne Ausblenden', async () => {
    mockApi({ 'GET /api/minecraft/crash': () => ({ json: { crash: { ...crash, id: 'log:0123456789ab', source: 'log', file: null, title: 'Mod Menu braucht Fabric API', recent: 0 } } }) });
    render(<MemoryRouter><CrashBanner state="error" /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Der Server startet nicht: Mod Menu braucht Fabric API' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Absturz ausblenden' })).not.toBeInTheDocument();
  });

  it('nichts los: nichts zu sehen', async () => {
    const calls = mockApi({ 'GET /api/minecraft/crash': () => ({ json: { crash: null } }) });
    render(<MemoryRouter><CrashBanner state="running" /></MemoryRouter>);
    await waitFor(() => expect(calls.length).toBe(1));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
