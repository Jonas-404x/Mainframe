import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { isCentered } from '@mainframe/shared';
import { createOfflineResponder, kickText, offlineMotd, type OfflineView } from '../src/minecraft/offline.ts';

const varint = (n: number) => {
  const b: number[] = [];
  do {
    let x = n & 0x7f;
    n >>>= 7;
    if (n) x |= 0x80;
    b.push(x);
  } while (n);
  return Buffer.from(b);
};
const pkt = (id: number, body: Buffer) => {
  const d = Buffer.concat([varint(id), body]);
  return Buffer.concat([varint(d.length), d]);
};
const handshake = (port: number, next: number) => {
  const host = Buffer.from('localhost');
  return pkt(0, Buffer.concat([varint(767), varint(host.length), host, Buffer.from([port >> 8, port & 255]), varint(next)]));
};

/** Schickt Bytes, sammelt alles bis zum Schließen. */
function talk(port: number, data: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => s.write(data));
    const parts: Buffer[] = [];
    s.on('data', (d) => parts.push(d));
    s.on('close', () => resolve(Buffer.concat(parts)));
    s.on('error', reject);
    s.setTimeout(3000, () => s.destroy());
  });
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(p));
    });
  });

let close: (() => Promise<void>) | null = null;
afterEach(async () => {
  await close?.();
  close = null;
});

const view: OfflineView = { motd: '§6Hallo\n§eWillkommen', max: 20, icon: null, discordStart: true };

describe('Offline-Hinweis', () => {
  it('hängt ein rotes Offline an die erste Zeile und erklärt /start', () => {
    expect(offlineMotd(view)).toBe('§6Hallo§r §c● Offline\n§7Starte ihn im Discord mit §f/start');
    expect(offlineMotd({ ...view, discordStart: false }).split('\n')[1]).toBe('§7Der Server ist gerade aus.');
    expect(kickText({ discordStart: false })).not.toContain('/start');
  });

  it('bleibt zentriert, wenn die Beschreibung zentriert ist', () => {
    const out = offlineMotd({ ...view, motd: ' '.repeat(31) + '§6Hallo' });
    expect(isCentered(out)).toBe(true);
    expect(out.split('\n')[0]!.replace(/^§r +/, '')).toBe('§6Hallo§r §c● Offline');
  });

  it('beantwortet die Serverliste und den Ping wie ein Minecraft-Server', async () => {
    const port = await freePort();
    const r = createOfflineResponder(async () => view);
    close = () => r.close();
    expect(await r.open(port)).toBe(true);
    const ping = Buffer.from([0, 0, 0, 0, 0, 0, 0, 42]);
    const out = await talk(port, Buffer.concat([handshake(port, 1), pkt(0, Buffer.alloc(0)), pkt(1, ping)]));
    const json = JSON.parse(out.subarray(out.indexOf('{'), out.lastIndexOf('}') + 1).toString('utf8'));
    expect(json.version).toEqual({ name: '§cOffline', protocol: -1 });
    expect(json.players).toEqual({ max: 20, online: 0, sample: [] });
    expect(json.description.text).toContain('§c● Offline');
    // Pong mit denselben 8 Bytes am Ende.
    expect(out.subarray(-8)).toEqual(ping);
  });

  it('weist ein Beitreten mit einem Satz ab', async () => {
    const port = await freePort();
    const r = createOfflineResponder(async () => view);
    close = () => r.close();
    await r.open(port);
    const out = await talk(port, handshake(port, 2));
    expect(out.toString('utf8')).toContain('Der Server ist gerade aus.');
  });

  it('schließt kaputte Verbindungen und gibt den Port wieder frei', async () => {
    const port = await freePort();
    const r = createOfflineResponder(async () => view);
    await r.open(port);
    expect((await talk(port, Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]))).length).toBe(0);
    await r.close();
    expect(r.port()).toBeNull();
    // Jetzt kann ein anderer (der echte Server) den Port nehmen.
    const other = net.createServer();
    await new Promise<void>((resolve, reject) => other.once('error', reject).listen(port, () => resolve()));
    await new Promise<void>((resolve) => other.close(() => resolve()));
  });

  it('meldet einen belegten Port statt abzustürzen', async () => {
    const port = await freePort();
    const busy = net.createServer();
    await new Promise<void>((resolve) => busy.listen(port, () => resolve()));
    const r = createOfflineResponder(async () => view);
    expect(await r.open(port)).toBe(false);
    await new Promise<void>((resolve) => busy.close(() => resolve()));
  });
});
