import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useUrlState } from '../src/api/useUrlState.ts';
import { installMouseNavigation } from '../src/api/mouseBack.ts';

function Probe() {
  const [dir, setDir] = useUrlState<string>('pfad', '');
  return <button type="button" onClick={() => setDir(dir ? `${dir}/sub` : 'mods')}>{dir || 'oben'}</button>;
}

afterEach(() => window.history.replaceState(null, '', '/'));

describe('Zustand in der Adresse', () => {
  it('jeder Ordner ist ein Schritt, Zurück geht genau einen zurück', async () => {
    window.history.replaceState(null, '', '/minecraft/dateien');
    render(<Probe />);
    act(() => screen.getByRole('button').click());
    expect(window.location.search).toBe('?pfad=mods');
    act(() => screen.getByRole('button').click());
    expect(screen.getByRole('button')).toHaveTextContent('mods/sub');
    await act(async () => {
      window.history.back();
      await new Promise((r) => window.addEventListener('popstate', r, { once: true }));
    });
    expect(screen.getByRole('button')).toHaveTextContent('mods');
  });
});

describe('Maustasten', () => {
  it('nur in der Desktop-App: Taste 4 geht zurück, Taste 5 vor', () => {
    const back = vi.fn();
    const forward = vi.fn();
    const target = new EventTarget();
    const fake = Object.assign(target, { navigator: { userAgent: 'Mozilla/5.0 Electron/45.5.0' }, history: { back, forward } }) as unknown as Window;
    const off = installMouseNavigation(fake);
    target.dispatchEvent(new MouseEvent('mouseup', { button: 3 }));
    target.dispatchEvent(new MouseEvent('mouseup', { button: 4 }));
    target.dispatchEvent(new MouseEvent('mouseup', { button: 0 }));
    expect(back).toHaveBeenCalledTimes(1);
    expect(forward).toHaveBeenCalledTimes(1);
    off();
    const chrome = Object.assign(new EventTarget(), { navigator: { userAgent: 'Mozilla/5.0 Chrome/140' }, history: { back, forward } }) as unknown as Window;
    installMouseNavigation(chrome);
    chrome.dispatchEvent(new MouseEvent('mouseup', { button: 3 }));
    expect(back).toHaveBeenCalledTimes(1);
  });
});
