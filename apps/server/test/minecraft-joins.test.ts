import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db.ts';
import { backupSource, createJoinFollower, createJoinStore, joinSource, type JoinEngine } from '../src/minecraft/joins.ts';

const ALL = Number.MAX_SAFE_INTEGER;

function fakeEngine(state: 'running' | 'stopped' = 'running') {
  const subs: { onLine: (l: string) => void; opts: unknown; stopped: boolean }[] = [];
  let startedAt = '2026-11-30T10:00:00Z';
  const engine: JoinEngine = {
    list: async () => [{ id: 'minecraft', state } as never],
    inspect: async () => ({ containers: [{ startedAt }] }) as never,
    followLogs: async (_id, onLine, opts) => {
      const sub = { onLine, opts, stopped: false };
      subs.push(sub);
      return () => {
        sub.stopped = true;
      };
    },
  };
  return { engine, subs, restart: (at: string) => (startedAt = at), setState: (s: typeof state) => (state = s) };
}

describe('Minecraft: Beitritte', () => {
  it('speichert Beitritte und gibt sie neueste zuerst zurück', async () => {
    const db = openDb(':memory:');
    const store = createJoinStore(db);
    store.add(100, 'Steve', 'join');
    store.add(200, 'Steve', 'leave');
    const list = await joinSource(store).list(ALL, 50);
    expect(list.map((e) => [e.kind, e.text, e.link])).toEqual([
      ['mc-leave', 'Steve hat den Server verlassen', '/minecraft/spieler'],
      ['mc-join', 'Steve ist dem Server beigetreten', '/minecraft/spieler'],
    ]);
    expect(list.every((e) => e.category === 'minecraft')).toBe(true);
  });

  it('löscht alte Einträge', () => {
    const db = openDb(':memory:');
    const store = createJoinStore(db);
    store.add(100, 'Steve', 'join');
    store.add(300, 'Alex', 'join');
    store.prune(200);
    expect(store.list(ALL, 50).map((r) => r.player)).toEqual(['Alex']);
  });

  it('liest Beitritte aus dem Log und meldet sie', async () => {
    const db = openDb(':memory:');
    const store = createJoinStore(db);
    const { engine, subs } = fakeEngine();
    let changes = 0;
    const f = createJoinFollower({ engine, store, onChange: () => changes++, now: () => 500 });
    await f.sync();
    expect(subs).toHaveLength(1);
    // Beim ersten Mal nur Neues, sonst kämen alte Beitritte nochmal.
    expect(subs[0]!.opts).toMatchObject({ tail: 0 });
    subs[0]!.onLine('[10:00:01] [Server thread/INFO]: Steve joined the game');
    subs[0]!.onLine('[10:00:02] [Server thread/INFO]: <Steve> hallo');
    subs[0]!.onLine('[10:05:00] [Server thread/INFO]: Steve left the game');
    expect(store.list(ALL, 50).map((r) => r.kind)).toEqual(['leave', 'join']);
    expect(changes).toBe(2);
    f.stop();
  });

  it('abonniert nur bei einem neuen Serverstart neu', async () => {
    const db = openDb(':memory:');
    const { engine, subs, restart } = fakeEngine();
    const f = createJoinFollower({ engine, store: createJoinStore(db), onChange: () => {} });
    await f.sync();
    await f.sync();
    expect(subs).toHaveLength(1);
    restart('2026-11-30T12:00:00Z');
    await f.sync();
    expect(subs).toHaveLength(2);
    expect(subs[0]!.stopped).toBe(true);
    // Neuer Lauf: ab seinem Start lesen.
    expect(subs[1]!.opts).toMatchObject({ since: Math.floor(Date.parse('2026-11-30T12:00:00Z') / 1000) });
    f.stop();
  });

  it('hört auf, wenn der Server aus ist', async () => {
    const db = openDb(':memory:');
    const { engine, subs, setState } = fakeEngine();
    const f = createJoinFollower({ engine, store: createJoinStore(db), onChange: () => {} });
    await f.sync();
    setState('stopped');
    await f.sync();
    expect(subs[0]!.stopped).toBe(true);
  });

  it('macht aus Backups Einträge', async () => {
    const src = backupSource(async () => [
      { name: 'world_2026-11-30_04-00-00_auto.zip', world: 'world', at: '2026-11-30T03:00:00.000Z', kind: 'auto', bytes: 1 },
      { name: 'world_2026-11-29_18-00-00_manuell.zip', world: 'world', at: '2026-11-29T17:00:00.000Z', kind: 'manuell', bytes: 1 },
    ] as never);
    const list = await src.list(ALL, 50);
    expect(list.map((e) => [e.kind, e.text, e.link, e.category])).toEqual([
      ['backup', 'Backup der Welt world (automatisch)', '/minecraft/backups', 'backups'],
      ['backup', 'Backup der Welt world (von Hand)', '/minecraft/backups', 'backups'],
    ]);
    expect(list[0]!.at).toBe(Date.parse('2026-11-30T03:00:00.000Z'));
  });
});
