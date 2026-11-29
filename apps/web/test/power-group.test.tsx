import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PowerInfo } from '@mainframe/shared';
import { PowerGroup } from '../src/pages/settings/PowerGroup.tsx';
import { mockApi } from './mock-api.ts';

afterEach(() => vi.unstubAllGlobals());

const wol = (enabled: boolean, supported = true): PowerInfo => ({
  available: true,
  wol: { iface: 'eth0', mac: 'aa:bb:cc:dd:ee:ff', broadcast: '192.168.1.255', supported, enabled },
});
const twoFa = { 'GET /api/auth/2fa': () => ({ json: { enabled: false } }) };

describe('Einstellungen → System → Strom', () => {
  it('zeigt am Windows-PC „Nur auf dem Server“', async () => {
    mockApi({ ...twoFa, 'GET /api/system/power': () => ({ json: { available: false, wol: null } }) });
    render(<PowerGroup />);
    expect((await screen.findAllByText('Nur auf dem Server')).length).toBeGreaterThan(0);
  });

  it('zeigt eingeschaltetes Wake-on-LAN mit MAC', async () => {
    mockApi({ ...twoFa, 'GET /api/system/power': () => ({ json: wol(true) }) });
    render(<PowerGroup />);
    expect(await screen.findByText('An')).toBeInTheDocument();
    expect(screen.getByText('aa:bb:cc:dd:ee:ff')).toBeInTheDocument();
  });

  it('sagt, was bei ausgeschaltetem Wake-on-LAN zu tun ist', async () => {
    mockApi({ ...twoFa, 'GET /api/system/power': () => ({ json: wol(false) }) });
    render(<PowerGroup />);
    expect(await screen.findByText('Aus – Setup-Skript ausführen')).toBeInTheDocument();
  });

  it('fährt nach Passwort herunter', async () => {
    const calls = mockApi({ ...twoFa, 'GET /api/system/power': () => ({ json: wol(true) }), 'POST /api/system/power': () => ({ status: 202 }) });
    render(<PowerGroup />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Herunterfahren…' }));
    await user.type(screen.getByLabelText('Passwort'), 'geheim123');
    await user.click(screen.getByRole('button', { name: 'Herunterfahren' }));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ action: 'poweroff', password: 'geheim123' });
  });
});
