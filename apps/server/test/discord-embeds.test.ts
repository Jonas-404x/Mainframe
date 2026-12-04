import { describe, expect, it } from 'vitest';
import { alignMotd, statusEmbed } from '../src/discord/embeds.ts';
import { motdToAnsi } from '../src/discord/mclog.ts';

const E = String.fromCharCode(27);
const visible = (s: string) => s.replace(new RegExp(`${E}\\[[0-9;]*m`, 'g'), '');

describe('MOTD in der Discord-Statuskarte', () => {
  it('zentriert eine in Minecraft zentrierte Beschreibung im Monospace-Block', () => {
    // Leerzeichen für die schmale Minecraft-Schrift: in Discord viel zu breit.
    const out = alignMotd('            Jonas Server\n                     Komm vorbei und spiel mit');
    expect(out).toBe('      Jonas Server\nKomm vorbei und spiel mit');
  });

  it('lässt eine linksbündige Beschreibung links und schneidet Leerzeichen pro Zeile ab', () => {
    expect(alignMotd('Jonas Server   \nKomm vorbei')).toBe('Jonas Server\nKomm vorbei');
    // Nur ein einzelnes Leerzeichen am Anfang gilt nicht als zentriert.
    expect(alignMotd(' Jonas Server\nKomm vorbei')).toBe('Jonas Server\nKomm vorbei');
  });

  it('behält die Farben und misst nur sichtbaren Text', () => {
    const ansi = motdToAnsi('§r          §6§lJonas Server\n                    §eKomm vorbei und spiel mit');
    const out = alignMotd(ansi);
    expect(out).toContain(`${E}[0;1;33m`);
    expect(out).toContain(`${E}[0;33m`);
    const lines = out.split('\n').map(visible);
    expect(lines).toEqual(['      Jonas Server', 'Komm vorbei und spiel mit']);
  });

  it('kommt mit leerer oder fehlender Beschreibung klar', () => {
    expect(alignMotd('')).toBe('');
    expect(alignMotd('   \n  ')).toBe('');
    const embed = statusEmbed({ online: true, players: 0, max: 20, names: [] });
    expect(embed).not.toHaveProperty('description');
    const empty = statusEmbed({ online: true, players: 0, max: 20, names: [], motdAnsi: '   ' });
    expect(empty).not.toHaveProperty('description');
  });

  it('setzt die zentrierte Beschreibung in den ansi-Block der Karte', () => {
    const embed = statusEmbed({ online: true, players: 0, max: 20, names: [], motdAnsi: '      Hallo\n  Willkommen auf dem Server' });
    expect(embed.description).toBe('```ansi\n          Hallo\nWillkommen auf dem Server\n```');
  });
});
