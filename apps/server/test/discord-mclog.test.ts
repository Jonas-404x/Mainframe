import { describe, expect, it } from 'vitest';
import { discordTellraw, motdToAnsi, parseMcLine } from '../src/discord/mclog.ts';

const online = new Set(['Steve', 'Alex']);

describe('Minecraft-Log lesen', () => {
  it('erkennt Chat in Vanilla/Fabric und Paper', () => {
    expect(parseMcLine('[19:22:01] [Server thread/INFO]: <Steve> hallo du', online)).toEqual({ type: 'chat', player: 'Steve', text: 'hallo du' });
    expect(parseMcLine('[19:22:01 INFO]: <Alex> moin', online)).toEqual({ type: 'chat', player: 'Alex', text: 'moin' });
    expect(parseMcLine('[19:22:01 INFO]: [Not Secure] <Alex> moin', online)).toEqual({ type: 'chat', player: 'Alex', text: 'moin' });
  });

  it('erkennt Beitreten, Verlassen, Fortschritte, Start und Stopp', () => {
    expect(parseMcLine('[19:22:01] [Server thread/INFO]: Steve joined the game', new Set())).toEqual({ type: 'join', player: 'Steve' });
    expect(parseMcLine('[19:22:01] [Server thread/INFO]: Steve left the game', online)).toEqual({ type: 'leave', player: 'Steve' });
    expect(parseMcLine('[19:22:01] [Server thread/INFO]: Steve has made the advancement [Stone Age]', online)).toEqual({ type: 'advancement', player: 'Steve', text: 'Stone Age' });
    expect(parseMcLine('[19:22:01] [Server thread/INFO]: Alex has completed the challenge [How Did We Get Here?]', online)).toEqual({ type: 'advancement', player: 'Alex', text: 'How Did We Get Here?' });
    expect(parseMcLine('[19:22:01] [Server thread/INFO]: Done (12.345s)! For help, type "help"', online)).toEqual({ type: 'start' });
    expect(parseMcLine('[19:22:01] [Server thread/INFO]: Stopping server', online)).toEqual({ type: 'stop' });
  });

  it('erkennt Tode nur bei Spielern, die online sind', () => {
    expect(parseMcLine('[19:22:01] [Server thread/INFO]: Steve was slain by Zombie', online)).toEqual({ type: 'death', player: 'Steve', text: 'Steve was slain by Zombie' });
    expect(parseMcLine('[19:22:01] [Server thread/INFO]: Alex fell from a high place', online)).toEqual({ type: 'death', player: 'Alex', text: 'Alex fell from a high place' });
    expect(parseMcLine('[19:22:01] [Server thread/INFO]: Villager was slain by Zombie', online)).toBeNull();
    expect(parseMcLine('[19:22:01] [Server thread/INFO]: Steve lost connection: Disconnected', online)).toBeNull();
    expect(parseMcLine('[19:22:01] [Server thread/INFO]: Steve lost connection: You were killed by lag', online)).toBeNull();
  });

  it('liest Minecraft 26 mit „System chat:“ und Abzeichen vor dem Namen', () => {
    const L = '[20:40:56] [Server thread/INFO]: ';
    expect(parseMcLine(`${L}<[Admin] Steve> hallo du`, online)).toEqual({ type: 'chat', player: 'Steve', text: 'hallo du' });
    expect(parseMcLine(`${L}[Not Secure] <[VIP] Alex> moin`, online)).toEqual({ type: 'chat', player: 'Alex', text: 'moin' });
    expect(parseMcLine(`${L}System chat: Steve joined the game`, new Set())).toEqual({ type: 'join', player: 'Steve' });
    expect(parseMcLine(`${L}System chat: [Admin] Steve joined the game`, new Set())).toEqual({ type: 'join', player: 'Steve' });
    expect(parseMcLine(`${L}System chat: [Admin] Steve left the game`, online)).toEqual({ type: 'leave', player: 'Steve' });
    expect(parseMcLine(`${L}System chat: [Admin] Steve was slain by Zombie`, online)).toEqual({ type: 'death', player: 'Steve', text: 'Steve was slain by Zombie' });
    expect(parseMcLine(`${L}System chat: Alex fell from a high place`, online)).toEqual({ type: 'death', player: 'Alex', text: 'Alex fell from a high place' });
    // Befehlsrückmeldungen sind keine Ereignisse.
    expect(parseMcLine(`${L}System chat: [Rcon: Added [Admin] Steve to team [mf_abc123]]`, online)).toBeNull();
    expect(parseMcLine(`${L}System chat: [Steve: Set own game mode to Creative Mode]`, online)).toBeNull();
    expect(parseMcLine(`${L}System chat: [Rcon: Stopping the server]`, online)).toBeNull();
    // Ein Abzeichen ohne „System chat:“ macht aus /say keinen falschen Beitritt.
    expect(parseMcLine(`${L}[Alex] Steve joined the game`, new Set())).toBeNull();
  });

  it('ignoriert alles andere', () => {
    expect(parseMcLine('[19:22:01] [Server thread/INFO]: Preparing spawn area: 83%', online)).toBeNull();
    expect(parseMcLine('irgendwas', online)).toBeNull();
    expect(parseMcLine('[19:22:01] [Server thread/INFO]: <Steve> ', online)).toBeNull();
  });
});

describe('Discord → Minecraft', () => {
  it('baut tellraw mit Discord-Abzeichen, ohne Steuerzeichen und Farbcodes', () => {
    const cmd = discordTellraw('Jonas', 'hi §4rot\nzweite "Zeile"');
    expect(cmd.startsWith('tellraw @a ')).toBe(true);
    expect(cmd).not.toMatch(/[\r\n§]/);
    const json = JSON.parse(cmd.slice('tellraw @a '.length));
    expect(json[1]).toMatchObject({ text: '[Discord] ', color: '#5865F2' });
    expect(json[2]).toMatchObject({ text: 'Jonas' });
    expect(json[3].text).toBe(': hi 4rot zweite "Zeile"');
  });

  it('kürzt lange Nachrichten', () => {
    const json = JSON.parse(discordTellraw('x'.repeat(200), 'y'.repeat(2000)).slice(11));
    expect(json[2].text.length).toBeLessThanOrEqual(32);
    expect(json[3].text.length).toBeLessThanOrEqual(260);
  });
});

describe('MOTD für Discord', () => {
  const E = String.fromCharCode(27);
  it('macht aus §-Codes ANSI-Farben', () => {
    expect(motdToAnsi('§6§lJonas Server\n§eKomm vorbei')).toBe(`${E}[0;1;33mJonas Server\n${E}[0;33mKomm vorbei`);
  });
  it('lässt Unbekanntes, Backticks und leere Zeilen weg', () => {
    expect(motdToAnsi('§kx§r```hi§o\n   ')).toBe(`x${E}[0;37mhi`);
    expect(motdToAnsi('')).toBe('');
  });
});
