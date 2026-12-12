import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ZunoStatus } from '@mainframe/shared';
import { ago, headline, Zuno } from '../src/pages/Zuno.tsx';
import { mockApi } from './mock-api.ts';

afterEach(() => vi.unstubAllGlobals());

const NOW = Date.parse('2026-12-12T12:00:00Z');
const status: ZunoStatus = {
  installed: true,
  service: { active: true, state: 'running', since: NOW - 3 * 3600_000, memoryBytes: 1e8 },
  health: { version: '0.1.0', ms: 3 },
  library: { songs: 1234, bytes: 8e9, artists: 210, albums: 300, blocked: 0, playlists: 12, accounts: 3 },
  plays: { today: 17, week: 140 },
  lastSong: NOW - 2 * 3600_000,
  disk: { free: 500e9, total: 2000e9 },
  backup: { last: NOW - 5 * 3600_000, count: 7 },
  downloads: { jobs: 1, queued: 6, today: 4, songsPerMinute: 2, etaSeconds: 180, active: [{ who: 'Jonas', name: 'Mix', state: 'running', done: 4, total: 10 }] },
};

describe('headline', () => {
  it('sagt, ob Zuno läuft, hängt oder steht', () => {
    expect(headline(status, NOW).tone).toBe('ok');
    expect(headline({ ...status, health: null }, NOW)).toEqual({ text: 'Zuno läuft, antwortet aber nicht', tone: 'warn' });
    expect(headline({ ...status, service: { ...status.service, active: false, state: 'failed' } }, NOW)).toEqual({ text: 'Zuno ist abgestürzt', tone: 'bad' });
    expect(headline({ ...status, service: { ...status.service, active: false, state: 'dead' } }, NOW).text).toBe('Zuno ist gestoppt');
  });
});

describe('ago', () => {
  it('rundet auf Minuten, Stunden und Tage', () => {
    expect(ago(NOW - 30_000, NOW)).toBe('gerade eben');
    expect(ago(NOW - 20 * 60_000, NOW)).toBe('vor 20 Min.');
    expect(ago(NOW - 5 * 3600_000, NOW)).toBe('vor 5 Std.');
    expect(ago(NOW - 4 * 86400_000, NOW)).toBe('vor 4 Tagen');
  });
});

describe('Zuno-Seite', () => {
  it('zeigt Songs, Wiedergaben und Platte', async () => {
    mockApi({ 'GET /api/zuno': () => ({ json: status }) });
    render(<Zuno />);
    expect(await screen.findByText('1.234')).toBeTruthy();
    expect(screen.getByText('17 heute')).toBeTruthy();
    expect(screen.getByText('12 Playlists')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Zuno läuft');
  });
  it('sagt es, wenn Zuno hier nicht eingerichtet ist', async () => {
    mockApi({ 'GET /api/zuno': () => ({ json: { ...status, installed: false } }) });
    render(<Zuno />);
    expect(await screen.findByText('Zuno ist auf diesem Gerät nicht eingerichtet.')).toBeTruthy();
  });
});
