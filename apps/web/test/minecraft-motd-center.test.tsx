import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MOTD_CENTER_WIDTH } from '@mainframe/shared';
import { centerMotd, isCentered, motdLineWidth, uncenterMotd } from '../src/components/minecraft/motd.tsx';
import { MinecraftContext, type MinecraftCtx } from '../src/pages/minecraft/context.ts';
import { AppearancePage } from '../src/pages/minecraft/AppearancePage.tsx';
import { mockApi } from './mock-api.ts';

afterEach(() => vi.unstubAllGlobals());
const NL = String.fromCharCode(10);

describe('MOTD zentrieren', () => {
  it('misst wie Minecraft: schmale Zeichen, fett ist breiter, Codes zählen nicht', () => {
    expect(motdLineWidth('ii')).toBe(4);
    expect(motdLineWidth('AB')).toBe(12);
    expect(motdLineWidth('§lAB')).toBe(14);
    expect(motdLineWidth('§lA§aB')).toBe(13);
    expect(motdLineWidth('§6Gold')).toBe(motdLineWidth('Gold'));
  });

  it('setzt Leerzeichen davor, damit die Zeile mittig steht, und erkennt das wieder', () => {
    const out = centerMotd(`§6Hallo${NL}§eHi`);
    const [a, b] = out.split(NL);
    const pad = (l: string) => l.replace(/^§r/, '').length - l.replace(/^§r/, '').trimStart().length;
    // Hallo ist 24 Pixel breit: (256 - 24) / 2 / 4 = 29 Leerzeichen
    expect(pad(a!)).toBe(Math.round((MOTD_CENTER_WIDTH - motdLineWidth('Hallo')) / 8));
    expect(pad(a!)).toBe(29);
    expect(pad(b!)).toBeGreaterThan(pad(a!));
    expect(isCentered(out)).toBe(true);
    expect(isCentered('§6Hallo')).toBe(false);
    expect(uncenterMotd(out)).toBe(`§6Hallo${NL}§eHi`);
    // Zweimal zentrieren ändert nichts.
    expect(centerMotd(out)).toBe(out);
  });

  it('erste Zeile beginnt mit §r, fett aus Zeile 1 macht die Leerzeichen in Zeile 2 breiter', () => {
    const out = centerMotd(`§6§lAB${NL}§eAB`);
    const [a, b] = out.split(NL);
    expect(a!.startsWith('§r ')).toBe(true);
    // Zeile 2: AB beginnt fett (14 px), Leerzeichen sind fett (5 px): (256 - 14) / 2 / 5 = 24,2
    expect(b!.length - b!.trimStart().length).toBe(24);
    expect(isCentered(out)).toBe(true);
    expect(uncenterMotd(out)).toBe(`§6§lAB${NL}§eAB`);
  });

  it('eine zu breite Zeile bekommt keine Leerzeichen', () => {
    const wide = 'W'.repeat(60);
    expect(centerMotd(wide)).toBe(wide);
  });
});

describe('Aussehen: Ausrichtung', () => {
  function renderPage(motd: string) {
    const calls = mockApi({
      'GET /api/minecraft/properties': () => ({ json: { values: { motd } } }),
      'PUT /api/minecraft/properties': () => ({ json: { ok: true } }),
    });
    const ctx = { icon: null, reloadIcon: () => {}, reloadStatus: () => {} } as unknown as MinecraftCtx;
    render(<MinecraftContext.Provider value={ctx}><AppearancePage /></MinecraftContext.Provider>);
    return calls;
  }

  it('speichert zentriert mit Leerzeichen davor', async () => {
    const user = userEvent.setup();
    const calls = renderPage('§6Hallo');
    await screen.findByDisplayValue('&6Hallo');
    await user.click(screen.getByRole('radio', { name: 'Zentriert' }));
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    const body = calls.find((c) => c.method === 'PUT')!.body as { motd: string };
    expect(body.motd).toBe('§r' + ' '.repeat(29) + '§6Hallo');
  });

  it('erkennt eine zentrierte Beschreibung und zeigt sie ohne Leerzeichen im Editor', async () => {
    renderPage(' '.repeat(31) + '§6Hallo');
    expect(await screen.findByDisplayValue('&6Hallo')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Zentriert' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
  });
});
