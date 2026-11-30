import { describe, expect, it } from 'vitest';
import { infoCards, leaderboardCard, resolveCardChannels } from '../src/discord/commands.ts';
import { DISCORD_DEFAULTS } from '../src/discord/settings.ts';

const stats = (playTimeSeconds: number, blocksMined: number, mobKills: number) => ({ playTimeSeconds, blocksMined, mobKills, deaths: 0, playerKills: 0, jumps: 0, distanceKm: 0 });

describe('Bestenliste-Karte', () => {
  it('zeigt die Top 5 in drei Kategorien, ohne Nullen', () => {
    const players = [
      { name: 'Alex', stats: stats(7200, 10, 0) },
      { name: 'Steve', stats: stats(3600, 500, 3) },
      { name: 'Neu', stats: stats(0, 0, 0) },
    ];
    const e = leaderboardCard(players);
    expect(e.fields?.map((f) => f.name)).toEqual(['Spielzeit', 'Abgebaute Blöcke', 'Mob-Kills']);
    expect(e.fields?.[0]?.value).toMatch(/^🥇 Alex[\s\S]*🥈 Steve/);
    expect(e.fields?.[1]?.value).toMatch(/^🥇 Steve/);
    expect(e.fields?.[2]?.value).not.toContain('Alex');
    expect(JSON.stringify(e)).not.toContain('Neu');
    expect(leaderboardCard([]).fields?.[0]?.value).toBe('Noch keine Werte.');
  });

  it('findet einen Kanal „🏆│bestenliste“ und hängt die Karte an', () => {
    const channels = [{ id: '1', name: '🏆│bestenliste' }, { id: '2', name: 'chat' }];
    expect(resolveCardChannels({}, channels, ['2']).bestenliste).toBe('1');
    const cards = infoCards({ ...DISCORD_DEFAULTS, chatChannelId: '2' }, { online: true, top: [{ name: 'Alex', stats: stats(60, 0, 0) }] }, channels);
    const card = cards.find((c) => c.key === 'bestenliste');
    expect(card?.channelId).toBe('1');
    expect(card?.embed.footer?.text).toContain('bestenliste');
  });
});

describe('Laufzeit im Status', () => {
  it('sagt „seit einer Stunde“ statt „vor einer Stunde“, grob gerundet', async () => {
    const { uptimeText, statusEmbed } = await import('../src/discord/embeds.ts');
    const min = 60_000;
    expect(uptimeText(2 * min)).toBe('kurzem');
    expect(uptimeText(27 * min)).toBe('25 Minuten');
    expect(uptimeText(61 * min)).toBe('einer Stunde');
    expect(uptimeText(5 * 60 * min)).toBe('5 Stunden');
    expect(uptimeText(25 * 60 * min)).toBe('einem Tag');
    expect(uptimeText(50 * 60 * min)).toBe('2 Tagen');
    const now = Date.parse('2026-11-30T12:00:00Z');
    const e = statusEmbed({ online: true, players: 1, max: 20, names: ['A'], startedAt: now - 70 * min }, undefined, now);
    expect(e.fields?.find((f: { name: string }) => f.name.includes('Läuft seit'))?.value).toBe('einer Stunde');
  });
});
