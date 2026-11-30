import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assignBadge, badgeFor, parseTeamList, prefixComponent, readBadges, saveBadgeList, teamCommands } from '../src/minecraft/badges.ts';

const STEVE = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-badges-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('Badges', () => {
  it('speichert, vergibt eine ID und weist Unsinn ab', async () => {
    const saved = await saveBadgeList(dir, [{ label: ' Admin ', color: 'c', bold: true }]);
    expect(saved.badges).toEqual([{ id: expect.stringMatching(/^[a-f0-9]{8}$/), label: 'Admin', color: 'c', bold: true, colorName: false }]);
    expect(await readBadges(dir)).toEqual(saved);
    await expect(saveBadgeList(dir, [{ label: 'Bö"se', color: 'c' }])).rejects.toThrow();
    await expect(saveBadgeList(dir, [{ label: '§cRot', color: 'c' }])).rejects.toThrow();
    await expect(saveBadgeList(dir, [{ label: 'X', color: 'z' }])).rejects.toThrow();
    await expect(saveBadgeList(dir, [{ label: 'A', color: 'c' }, { label: 'a', color: 'e' }])).rejects.toThrow();
    await expect(saveBadgeList(dir, 'nope')).rejects.toThrow();
  });

  it('nimmt Spielern ein gelöschtes Badge wieder weg', async () => {
    const { badges: [admin] } = await saveBadgeList(dir, [{ label: 'Admin', color: 'c', bold: true }]);
    await assignBadge(dir, STEVE, 'Steve', admin!.id);
    expect(badgeFor(await readBadges(dir), STEVE)?.label).toBe('Admin');
    await expect(assignBadge(dir, STEVE, 'Steve', 'fehlt00')).rejects.toThrow();
    await expect(assignBadge(dir, STEVE, 'Steve @a', admin!.id)).rejects.toThrow();
    const after = await saveBadgeList(dir, []);
    expect(after.players).toEqual({});
  });

  it('kaputte Datei heißt: keine Badges', async () => {
    fs.writeFileSync(path.join(dir, 'mainframe-badges.json'), '{kaputt');
    expect(await readBadges(dir)).toEqual({ badges: [], players: {} });
  });

  it('baut Team-Befehle und lässt fremde Teams in Ruhe', () => {
    const data = {
      badges: [{ id: 'ab12cd34', label: 'Admin', color: 'c', bold: true, colorName: true }],
      players: { [STEVE]: { badge: 'ab12cd34', name: 'Steve' } },
    };
    expect(prefixComponent(data.badges[0]!)).toBe('[{"text":"[Admin]","color":"red","bold":true},{"text":" ","bold":false}]');
    const cmds = teamCommands(data, parseTeamList('There are 2 team(s): [mf_old00], [Rot]'));
    expect(cmds).toEqual([
      'team remove mf_old00',
      'team add mf_ab12cd34',
      `team modify mf_ab12cd34 prefix ${prefixComponent(data.badges[0]!)}`,
      'team modify mf_ab12cd34 color red',
      'team empty mf_ab12cd34',
      'team join mf_ab12cd34 Steve',
    ]);
    expect(parseTeamList('There are no teams')).toEqual([]);
  });
});
