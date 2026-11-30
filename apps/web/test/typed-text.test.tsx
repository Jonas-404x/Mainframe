import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TypedText } from '../src/components/TypedText.tsx';

afterEach(() => vi.useRealTimers());

const visible = (c: HTMLElement) => c.querySelector('.typed-layer:not(.typed-ghost)')!.textContent;

describe('TypedText', () => {
  it('zeigt den ersten Text sofort, löscht bei Änderung zurück und tippt den neuen', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<TypedText text="Alles läuft" />);
    expect(visible(container)).toBe('Alles läuft');
    rerender(<TypedText text="Alles ruhig" />);
    act(() => void vi.advanceTimersByTime(60));
    // Gemeinsamer Anfang bleibt stehen, der Rest wird erst gelöscht.
    expect(visible(container)!.startsWith('Alles ')).toBe(true);
    expect(visible(container)!.length).toBeLessThan('Alles läuft'.length);
    act(() => void vi.advanceTimersByTime(3000));
    expect(visible(container)).toBe('Alles ruhig');
    // Screenreader bekommen immer den ganzen neuen Text.
    expect(container.querySelector('.visually-hidden')!.textContent).toBe('Alles ruhig');
    expect(container.querySelector('.type-cursor-blink')).not.toBeNull();
  });
});
