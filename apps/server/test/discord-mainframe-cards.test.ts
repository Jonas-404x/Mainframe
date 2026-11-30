import { describe, expect, it } from 'vitest';
import type { ServiceStatus, SystemStats } from '@mainframe/shared';
import { resolveCardChannels } from '../src/discord/commands.ts';
import { bar, feedEmbed, feedFilter, liveCard, systemStatusCard } from '../src/discord/mainframe-cards.ts';

const stats: SystemStats = {
  cpu: { model: 'x', cores: 8, loadPercent: 33 },
  memory: { totalBytes: 16e9, usedBytes: 8e9 },
  disks: [{ mount: '/', totalBytes: 500e9, usedBytes: 100e9 }],
  temperatureC: 48.4,
  uptimeSeconds: 2 * 86400 + 3 * 3600,
  network: { rxBytesPerSec: 250_000, txBytesPerSec: 1000 },
};
const svc = (name: string, up: boolean | null, stopped = false): ServiceStatus => ({ id: name, name, url: '', kind: 'app', up, ms: null, reason: up === false ? 'Antwortet nicht' : null, stopped } as ServiceStatus);

describe('Mainframe-Kanäle', () => {
  it('Balken in Zehnern', () => {
    expect(bar(33)).toBe('▰▰▰▱▱▱▱▱▱▱ 33 %');
    expect(bar(120)).toBe('▰▰▰▰▰▰▰▰▰▰ 100 %');
  });

  it('Systemstatus zeigt gestörte Dienste rot und mit Grund', () => {
    const ok = systemStatusCard(stats, [svc('Minecraft', true)]);
    expect(ok.title).toBe('🖥️ Mainframe · alles läuft');
    const bad = systemStatusCard(stats, [svc('Minecraft', true), svc('AdGuard', false), svc('Jellyfin', null, true)]);
    expect(bad.title).toContain('1 Dienst gestört');
    expect(bad.fields?.find((f) => f.name.includes('Dienste'))?.value).toBe('🟢 Minecraft\n🔴 AdGuard · Antwortet nicht\n⏸️ Jellyfin');
    expect(bad.fields?.find((f) => f.name.includes('Läuft'))?.value).toBe('2 Tagen, 3 Std.');
    expect(systemStatusCard(null, []).description).toMatch(/Noch keine Werte/);
  });

  it('Live-Werte runden, damit die Karte nicht ständig neu geschrieben wird', () => {
    const a = liveCard(stats, { players: 2, tps: null }, 0);
    const b = liveCard({ ...stats, cpu: { ...stats.cpu, loadPercent: 34 } }, { players: 2, tps: null }, 0);
    expect(a).toEqual(b);
    expect(a.fields?.[0]?.value).toBe(bar(35));
    expect(a.fields?.some((f) => f.name.includes('TPS'))).toBe(false);
    expect(a.fields?.find((f) => f.name.includes('Spieler'))?.value).toBe('2');
  });

  it('Meldungen nur Warnungen und Fehler, nie eigene Discord-Zeilen', () => {
    expect(feedFilter({ at: 0, level: 'warn', text: 'Internet weg' })).toEqual({ meldungen: true, protokoll: true });
    expect(feedFilter({ at: 0, level: 'info', text: 'Backup fertig' })).toEqual({ meldungen: false, protokoll: true });
    expect(feedFilter({ at: 0, level: 'warn', text: 'Discord: Takt fehlgeschlagen' })).toEqual({ meldungen: false, protokoll: false });
  });

  it('fasst viele Ereignisse zusammen und entschärft Markdown', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ at: 0, level: 'info' as const, text: `Zeile_${i}` }));
    const e = feedEmbed('protokoll', many);
    expect(e.description?.split('\n')).toHaveLength(16);
    expect(e.description).toContain(`Zeile${String.fromCharCode(92)}_0`);
    expect(e.description).toContain('… und 5 weitere');
  });

  it('findet die Kanäle am Namen', () => {
    const channels = [
      { id: '1', name: '📊-systemstatus' }, { id: '2', name: '📈・live-werte' }, { id: '3', name: '⚠️meldungen' }, { id: '4', name: 'protokoll' },
    ];
    const r = resolveCardChannels({}, channels, []);
    expect([r.systemstatus, r.livewerte, r.meldungen, r.protokoll]).toEqual(['1', '2', '3', '4']);
  });
});
