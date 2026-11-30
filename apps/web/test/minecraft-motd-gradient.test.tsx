import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gradientLine } from '../src/components/minecraft/motd.tsx';
import { MinecraftContext, type MinecraftCtx } from '../src/pages/minecraft/context.ts';
import { AppearancePage } from '../src/pages/minecraft/AppearancePage.tsx';
import { mockApi } from './mock-api.ts';

afterEach(() => vi.unstubAllGlobals());

describe('MOTD-Farbverlauf', () => {
  it('verteilt die Buchstaben gleichmäßig auf die Farben, Leerzeichen ohne Code', () => {
    expect(gradientLine('abcdef', ['c', '6', 'e'])).toBe('&cab&6cd&eef');
    expect(gradientLine('ab cd', ['c', 'e'])).toBe('&cab &ecd');
    expect(gradientLine('ab', ['c', 'e'], true)).toBe('&c&la&e&lb');
    expect(gradientLine('a', ['c', '6', 'e'])).toBe('&ca');
    expect(gradientLine('&6ab', ['c', 'e'])).toBe('&ca&eb');
    expect(gradientLine('  ', ['c'])).toBe('');
  });

  it('setzt den Verlauf in die gewählte Zeile', async () => {
    const user = userEvent.setup();
    mockApi({ 'GET /api/minecraft/properties': () => ({ json: { values: { motd: '§fAlt\n§7Zwei' }, restartNeeded: false } }) });
    render(<MinecraftContext.Provider value={{ icon: null, reloadIcon: vi.fn(), reloadStatus: vi.fn() } as unknown as MinecraftCtx}><AppearancePage /></MinecraftContext.Provider>);
    const input = await screen.findByLabelText('Text');
    await user.clear(input);
    await user.type(input, 'Hi');
    await user.click(screen.getByRole('checkbox', { name: 'Fett' }));
    await user.click(screen.getByRole('button', { name: 'Verlauf Sonnenuntergang in Zeile 1' }));
    expect(screen.getByRole('textbox', { name: 'Beschreibung' })).toHaveValue('&cH&6i\n&7Zwei');
  });
});
