import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultPrefs, type StatusItem, type StatusReport } from '@mainframe/shared';
import { LiveProvider } from '../src/api/live.tsx';
import { PrefsProvider } from '../src/api/prefs.tsx';
import { ANIMATIONS, BASE, CLICK, FRAME_MS, buildClip, frameAt } from '../src/lino/animations.ts';
import { CLICK_LINES, lineFor, moodFor } from '../src/lino/mood.ts';
import { H, W, rasterize } from '../src/lino/sprite.ts';
import { Overview } from '../src/pages/Overview.tsx';
import { fakeSocket } from './fake-socket.ts';
import { mockApi } from './mock-api.ts';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const item = (level: StatusItem['level'], title = 'Etwas'): StatusItem => ({ id: title, level, title, detail: '', to: null, diagnose: null });
const report = (level: StatusReport['level'], items: StatusItem[] = [], extra: Partial<StatusReport> = {}): StatusReport => ({ level, summary: `Stand ${level}`, items, ...extra });

describe('Linos Laune', () => {
  it('folgt dem Status', () => {
    expect(moodFor(report('ok'), false)).toBe('froh');
    expect(moodFor(report('warn', [item('warn')]), false)).toBe('gestresst');
    expect(moodFor(report('problem', [item('problem')]), false)).toBe('traurig');
    expect(moodFor(report('problem', [item('problem', 'A'), item('problem', 'B')]), false)).toBe('sauer');
    expect(moodFor(report('problem', [item('problem', 'Jellyfin startet ständig neu')]), false)).toBe('sauer');
  });

  it('ist traurig, wenn der Status nicht abrufbar ist, und froh, solange er lädt', () => {
    expect(moodFor(null, true)).toBe('traurig');
    expect(moodFor(null, false)).toBe('froh');
  });

  it('sagt den KI-Satz, sonst den Status, sonst einen netten Satz', () => {
    expect(lineFor(report('warn', [], { aiSummary: 'Der RAM ist knapp.' }), false, 0)).toEqual({ text: 'Der RAM ist knapp.', ai: true });
    expect(lineFor(report('warn'), false, 0)).toEqual({ text: 'Stand warn', ai: false });
    expect(lineFor(report('ok'), false, 0).text).not.toBe(lineFor(report('ok'), false, 1).text);
  });
});

describe('Linos Pixelbild', () => {
  const box = (sit: number) => {
    const grid = rasterize({ ...BASE, sit });
    let top = H;
    for (let i = 0; i < grid.length; i++) if (grid[i]) top = Math.min(top, Math.floor(i / W));
    return { grid, top };
  };

  it('hat schwarzes Gefieder, weißen Bauch, weiße Augen und orange Füße', () => {
    const colors = new Set(box(1).grid);
    for (const c of ['K', 'W', 'Y', 'P']) expect(colors.has(c)).toBe(true);
  });

  it('ist im Stehen größer als im Sitzen', () => {
    expect(box(0).top).toBeLessThan(box(1).top);
  });
});

describe('Linos Animationen', () => {
  const all = [...Object.values(ANIMATIONS).flat(), CLICK];

  it('hat mehrere verschiedene Animationen pro Laune', () => {
    for (const list of Object.values(ANIMATIONS)) {
      expect(list.length).toBeGreaterThanOrEqual(3);
      expect(new Set(list.map((a) => a.name)).size).toBe(list.length);
    }
  });

  it('liefert für jedes Bild jeder Animation gültige Werte', () => {
    for (const a of all) {
      const clip = buildClip(a);
      expect(clip.total).toBeGreaterThan(0);
      for (let t = 0; t < clip.total; t += FRAME_MS) {
        const f = frameAt(clip, t);
        for (const v of [f.x, f.y, f.rot, f.sq, f.hy, f.ht, f.fl, f.fr, f.sit]) expect(Number.isFinite(v)).toBe(true);
      }
    }
  });

  it('steht weich auf, statt umzuspringen', () => {
    const stand = ANIMATIONS.froh.find((a) => a.name === 'winkt dir zu')!;
    const clip = buildClip(stand, 1);
    expect(frameAt(clip, 0).sit).toBe(1);
    expect(frameAt(clip, 160).sit).toBeGreaterThan(0);
    expect(frameAt(clip, 160).sit).toBeLessThan(1);
    expect(frameAt(clip, 400).sit).toBe(0);
  });

  it('fällt beim Hinwerfen über mehrere Bilder um', () => {
    const fall = ANIMATIONS.sauer.find((a) => a.name === 'wirft sich auf den Boden')!;
    const clip = buildClip(fall, 0);
    const angles = new Set<number>();
    for (let t = 0; t < clip.total; t += FRAME_MS) angles.add(Math.round(frameAt(clip, t).rot / 10));
    expect([...angles].filter((a) => a > 0 && a < 9).length).toBeGreaterThanOrEqual(3);
  });
});

function renderOverview(prefs = defaultPrefs) {
  mockApi({
    'GET /api/status': () => ({ json: report('ok') }),
    'GET /api/apps': () => ({ json: [] }),
    'GET /api/system/docker': () => ({ json: { ok: true, message: null } }),
    'GET /api/prefs': () => ({ json: prefs }),
    'GET /api/system/history': () => ({ json: [] }),
  });
  render(
    <MemoryRouter>
      <LiveProvider socket={fakeSocket()}>
        <PrefsProvider>
          <Overview />
        </PrefsProvider>
      </LiveProvider>
    </MemoryRouter>,
  );
}

describe('Lino auf der Übersicht', () => {
  it('sitzt auf der Übersicht und reagiert auf einen Klick', async () => {
    renderOverview();
    const poke = await screen.findByRole('button', { name: 'Lino anstupsen' });
    await userEvent.click(poke);
    const bubble = screen.getByRole('region', { name: 'Lino' });
    expect(CLICK_LINES.some((l) => bubble.textContent?.includes(l))).toBe(true);
  });

  it('lässt sich in den Einstellungen ausschalten', async () => {
    renderOverview({ ...defaultPrefs, mascot: false });
    expect(await screen.findByRole('heading', { name: 'Übersicht' })).toBeInTheDocument();
    await screen.findByText('Stand ok');
    expect(screen.queryByRole('button', { name: 'Lino anstupsen' })).not.toBeInTheDocument();
  });
});
