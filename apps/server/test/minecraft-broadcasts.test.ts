import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MinecraftBroadcast } from '@mainframe/shared';
import { BROADCAST_GAP_MS, broadcastCommand, nextBroadcast, readBroadcasts, saveBroadcasts, validateBroadcasts } from '../src/minecraft/broadcasts.ts';

const msg = (id: string, everyMin = 15, enabled = true): MinecraftBroadcast => ({ id, text: `Text ${id}`, everyMin, enabled });
const MIN = 60_000;

describe('Chat-Nachrichten prüfen', () => {
  it('macht aus einem Text eine Zeile ohne Steuerzeichen', () => {
    const [b] = validateBroadcasts([{ text: '  Hallo\n\u0007Welt  ', everyMin: 60, enabled: true }]);
    expect(b!.text).toBe('Hallo Welt');
    expect(b!.id).toMatch(/^[a-z0-9-]+$/);
  });
  it('lehnt leeren Text, zu langen Text, falsche Abstände und zu viele Nachrichten ab', () => {
    expect(() => validateBroadcasts([{ text: '   ', everyMin: 60, enabled: true }])).toThrow(/Text/);
    expect(() => validateBroadcasts([{ text: 'x'.repeat(201), everyMin: 60, enabled: true }])).toThrow(/Text/);
    expect(() => validateBroadcasts([{ text: 'x', everyMin: 7, enabled: true }])).toThrow(/Abstand/);
    expect(() => validateBroadcasts([{ text: 'x', everyMin: 60 }])).toThrow();
    expect(() => validateBroadcasts(Array.from({ length: 11 }, () => ({ text: 'x', everyMin: 60, enabled: true })))).toThrow(/10/);
    expect(() => validateBroadcasts({})).toThrow();
  });
  it('vergibt doppelte oder komische ids neu', () => {
    const list = validateBroadcasts([{ ...msg('a'), id: 'a' }, { ...msg('a'), id: 'a' }, { ...msg('b'), id: '../x' }]);
    expect(new Set(list.map((b) => b.id)).size).toBe(3);
    expect(list[0]!.id).toBe('a');
    expect(list[2]!.id).not.toBe('../x');
  });
});

describe('Chat-Nachrichten speichern', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-bc-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('liest nichts, wenn es keine Datei gibt, und liest Gespeichertes wieder', async () => {
    expect(await readBroadcasts(dir)).toEqual([]);
    await saveBroadcasts(dir, [msg('a', 30)]);
    expect(await readBroadcasts(dir)).toEqual([msg('a', 30)]);
  });
  it('übersteht eine kaputte Datei', async () => {
    fs.writeFileSync(path.join(dir, 'mainframe-broadcasts.json'), '{kaputt');
    expect(await readBroadcasts(dir)).toEqual([]);
  });
});

describe('Welche Nachricht dran ist', () => {
  it('sendet eine neue Nachricht erst nach ihrem Abstand', () => {
    const last = new Map<string, number>();
    const list = [msg('a', 15)];
    expect(nextBroadcast(list, last, 0, 1_000_000)).toBeNull();
    expect(nextBroadcast(list, last, 0, 1_000_000 + 14 * MIN)).toBeNull();
    expect(nextBroadcast(list, last, 0, 1_000_000 + 15 * MIN)?.id).toBe('a');
  });
  it('sendet nie zwei kurz nacheinander und nimmt die überfälligste', () => {
    const t = 10_000_000;
    const last = new Map([['a', t - 20 * MIN], ['b', t - 40 * MIN]]);
    const list = [msg('a', 15), msg('b', 15)];
    expect(nextBroadcast(list, last, t - BROADCAST_GAP_MS + 1, t)).toBeNull();
    expect(nextBroadcast(list, last, t - BROADCAST_GAP_MS, t)?.id).toBe('b');
  });
  it('überspringt ausgeschaltete und vergisst entfernte', () => {
    const t = 10_000_000;
    const last = new Map([['a', t - 60 * MIN], ['weg', 0]]);
    expect(nextBroadcast([msg('a', 15, false)], last, 0, t)).toBeNull();
    expect(last.has('weg')).toBe(false);
  });
});

describe('tellraw', () => {
  it('packt den Text als JSON ein, Anführungszeichen und Befehle bleiben Text', () => {
    const cmd = broadcastCommand('Er sagt "hi" /op @a');
    expect(cmd.startsWith('tellraw @a [')).toBe(true);
    const json = JSON.parse(cmd.slice('tellraw @a '.length)) as ({ text: string } | string)[];
    expect(json.map((p) => (typeof p === 'string' ? p : p.text)).join('')).toBe('▍ Er sagt "hi" /op @a');
    expect(cmd).not.toMatch(/\n/);
  });
});

describe('Aussehen im Chat', () => {
  it('Titel fett, Links klickbar, Discord in Blau', () => {
    const cmd = broadcastCommand('Join the Discord: https://discord.gg/abc');
    const json = JSON.parse(cmd.slice('tellraw @a '.length)) as Record<string, unknown>[];
    expect(json[2]).toMatchObject({ text: 'Join the Discord: ', bold: true });
    expect(json[3]).toMatchObject({ text: 'discord.gg/abc', underlined: true, click_event: { action: 'open_url', url: 'https://discord.gg/abc' }, clickEvent: { value: 'https://discord.gg/abc' } });
  });
  it('nackte Domain wird https-Link, Satzzeichen bleibt draußen', () => {
    const json = JSON.parse(broadcastCommand('Download now! nivo-client.de.').slice('tellraw @a '.length)) as Record<string, unknown>[];
    expect(json[2]).toMatchObject({ text: 'Download now! ', bold: true });
    expect(json[3]).toMatchObject({ text: 'nivo-client.de', click_event: { url: 'https://nivo-client.de' } });
    expect(json[4]).toMatchObject({ text: '.' });
  });
});
