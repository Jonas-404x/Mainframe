import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultPrefs, type ActivityEntry, type ActivityPage } from '@mainframe/shared';
import { LiveProvider } from '../src/api/live.tsx';
import { PrefsProvider } from '../src/api/prefs.tsx';
import { Activity } from '../src/pages/Activity.tsx';
import { dayLabel } from '../src/pages/activity-days.ts';
import { fakeSocket } from './fake-socket.ts';
import { mockApi } from './mock-api.ts';

afterEach(() => vi.unstubAllGlobals());

const TZ = 'Europe/Berlin';

describe('dayLabel', () => {
  const now = Date.parse('2026-11-30T10:00:00+01:00');
  it('nennt heute und gestern beim Namen', () => {
    expect(dayLabel(Date.parse('2026-11-30T00:30:00+01:00'), now, TZ)).toBe('Heute');
    expect(dayLabel(Date.parse('2026-11-29T23:30:00+01:00'), now, TZ)).toBe('Gestern');
  });
  it('zeigt sonst Wochentag und Datum, in einem anderen Jahr mit Jahr', () => {
    expect(dayLabel(Date.parse('2026-11-23T12:00:00+01:00'), now, TZ)).toBe('Montag, 23. November');
    expect(dayLabel(Date.parse('2025-12-24T12:00:00+01:00'), now, TZ)).toBe('Mittwoch, 24. Dezember 2025');
  });
});

const e = (id: string, at: number, over: Partial<ActivityEntry> = {}): ActivityEntry => ({ id, at, category: 'apps', kind: 'app-started', text: `Eintrag ${id}`, link: '/apps', ...over });

function renderPage(routes: Record<string, () => { json: ActivityPage }>) {
  const socket = fakeSocket();
  const calls = mockApi({ 'GET /api/prefs': () => ({ json: { ...defaultPrefs, timeZone: TZ } }), ...routes });
  render(
    <MemoryRouter>
      <LiveProvider socket={socket}>
        <PrefsProvider>
          <Activity />
        </PrefsProvider>
      </LiveProvider>
    </MemoryRouter>,
  );
  return { calls, socket };
}

describe('Aktivität', () => {
  it('gruppiert nach Tagen und verlinkt jeden Eintrag', async () => {
    const now = Date.now();
    renderPage({
      'GET /api/activity': () => ({
        json: {
          entries: [
            e('a', now, { text: 'Nginx gestartet' }),
            e('b', now - 86_400_000, { text: 'Steve ist dem Server beigetreten', category: 'minecraft', kind: 'mc-join', link: '/minecraft/spieler' }),
          ],
          next: null,
        },
      }),
    });
    expect(await screen.findByRole('heading', { name: 'Heute' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Gestern' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Nginx gestartet/ })).toHaveAttribute('href', '/apps');
    expect(screen.getByRole('link', { name: /Steve ist dem Server beigetreten/ })).toHaveAttribute('href', '/minecraft/spieler');
  });

  it('filtert über die Chips auf dem Server', async () => {
    const { calls } = renderPage({ 'GET /api/activity': () => ({ json: { entries: [e('a', Date.now())], next: null } }) });
    await screen.findByText('Eintrag a');
    await userEvent.click(screen.getByRole('button', { name: 'Anmeldungen' }));
    await waitFor(() => expect(calls.some((c) => c.path.startsWith('/api/activity') && c.path.includes('cats=logins'))).toBe(true));
    expect(screen.getByRole('button', { name: 'Anmeldungen' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('lädt weitere Einträge mit dem Cursor', async () => {
    const now = Date.now();
    const { calls } = renderPage({
      'GET /api/activity': () => ({ json: { entries: [e('a', now)], next: `${now}:a` } }),
      [`GET /api/activity?limit=50&cursor=${encodeURIComponent(`${now}:a`)}`]: () => ({ json: { entries: [e('b', now - 1000)], next: null } }),
    });
    await screen.findByText('Eintrag a');
    await userEvent.click(screen.getByRole('button', { name: 'Mehr laden' }));
    expect(await screen.findByText('Eintrag b')).toBeInTheDocument();
    expect(calls.some((c) => c.path.includes('cursor='))).toBe(true);
    expect(screen.queryByRole('button', { name: 'Mehr laden' })).not.toBeInTheDocument();
  });

  it('holt bei einer Live-Meldung Neues und behält die Liste', async () => {
    const now = Date.now();
    let fresh = false;
    const { socket } = renderPage({
      'GET /api/activity': () => ({ json: { entries: fresh ? [e('neu', now + 1000), e('a', now)] : [e('a', now)], next: null } }),
    });
    await screen.findByText('Eintrag a');
    fresh = true;
    act(() => socket.emit({ type: 'activity' }));
    expect(await screen.findByText('Eintrag neu')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Heute' });
    expect(within(list).getAllByRole('link')).toHaveLength(2);
  });

  it('sagt knapp, wenn nichts passiert ist', async () => {
    renderPage({ 'GET /api/activity': () => ({ json: { entries: [], next: null } }) });
    expect(await screen.findByText('Noch nichts passiert.')).toBeInTheDocument();
  });

  it('lädt nach einem Fehler nicht endlos von selbst nach', async () => {
    // Das Ende der Liste ist immer sichtbar.
    vi.stubGlobal('IntersectionObserver', class {
      cb: (e: { isIntersecting: boolean }[]) => void;
      constructor(cb: (e: { isIntersecting: boolean }[]) => void) {
        this.cb = cb;
      }
      observe() { setTimeout(() => this.cb([{ isIntersecting: true }]), 0); }
      disconnect() {}
    });
    const now = Date.now();
    const { calls } = renderPage({
      'GET /api/activity': () => ({ json: { entries: [e('a', now)], next: `${now}:a` } }),
      [`GET /api/activity?limit=50&cursor=${encodeURIComponent(`${now}:a`)}`]: () => ({ status: 500, json: { code: 'internal', message: 'kaputt' } }) as never,
    });
    // Wie im echten Netz: die Antwort braucht etwas, React zeichnet dazwischen.
    const fast = globalThis.fetch;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      await new Promise((r) => setTimeout(r, 10));
      return fast(...args);
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('kaputt');
    await new Promise((r) => setTimeout(r, 300));
    expect(calls.filter((c) => c.path.includes('cursor=')).length).toBe(1);
    expect(screen.getByRole('button', { name: 'Mehr laden' })).toBeInTheDocument();
  });
});
