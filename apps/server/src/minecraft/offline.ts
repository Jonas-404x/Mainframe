/**
 * Offline-Hinweis: Solange der Minecraft-Server aus ist, beantwortet Mainframe auf seinem Port die
 * Serverliste selbst. Spieler sehen dann die gewohnte Beschreibung mit einem roten „Offline“ und beim
 * Beitreten einen Satz statt „Verbindung abgelehnt“. Nur Statusabfrage und Login-Abweisung, sonst nichts.
 */
import net from 'node:net';
import { centerMotd, isCentered, uncenterMotd } from '@mainframe/shared';

export interface OfflineView {
  /** Aktuelle Beschreibung aus server.properties (mit §-Codes). */
  motd: string;
  max: number;
  /** server-icon.png als Base64, falls vorhanden. */
  icon: string | null;
  /** Darf man den Server über Discord mit /start hochfahren? */
  discordStart: boolean;
}

const OFFLINE_TAG = '§c● Offline';
const MAX_PACKET = 1024;
const TIMEOUT_MS = 5000;
const MAX_CONNECTIONS = 32;

/** Beschreibung für die Serverliste: erste Zeile plus rotes Offline, zweite Zeile sagt, wie es weitergeht. */
export function offlineMotd(view: Pick<OfflineView, 'motd' | 'discordStart'>): string {
  const centered = isCentered(view.motd);
  const plain = centered ? uncenterMotd(view.motd) : view.motd;
  const first = plain.split('\n')[0]?.trimEnd() || 'Minecraft-Server';
  const second = view.discordStart ? '§7Starte ihn im Discord mit §f/start' : '§7Der Server ist gerade aus.';
  const text = `${first}§r ${OFFLINE_TAG}\n${second}`;
  return centered ? centerMotd(text) : text;
}

export function kickText(view: Pick<OfflineView, 'discordStart'>): string {
  return view.discordStart
    ? 'Der Server ist gerade aus.\nStarte ihn im Discord mit /start und versuch es in einer Minute nochmal.'
    : 'Der Server ist gerade aus. Versuch es später nochmal.';
}

export function statusJson(view: OfflineView): string {
  return JSON.stringify({
    // Fremde Protokollnummer: Minecraft zeigt dann den Namen rot statt der Empfangsbalken.
    version: { name: '§cOffline', protocol: -1 },
    players: { max: Math.max(0, view.max), online: 0, sample: [] },
    description: { text: offlineMotd(view) },
    ...(view.icon ? { favicon: `data:image/png;base64,${view.icon}` } : {}),
  });
}

// ---- Minecraft-Pakete: Länge als VarInt, dann Paket-ID und Inhalt. ----

function varint(n: number): Buffer {
  const out: number[] = [];
  let v = n >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return Buffer.from(out);
}

/** Liest ein VarInt ab pos; null, wenn noch nicht genug Bytes da sind. */
function readVarint(buf: Buffer, pos: number): { value: number; next: number } | null {
  let value = 0;
  for (let i = 0; i < 5; i++) {
    if (pos + i >= buf.length) return null;
    const b = buf[pos + i]!;
    value |= (b & 0x7f) << (7 * i);
    if (!(b & 0x80)) return { value, next: pos + i + 1 };
  }
  throw new Error('bad varint');
}

const mcString = (s: string) => {
  const b = Buffer.from(s, 'utf8');
  return Buffer.concat([varint(b.length), b]);
};
const packet = (id: number, body: Buffer) => {
  const data = Buffer.concat([varint(id), body]);
  return Buffer.concat([varint(data.length), data]);
};

/** Ein Paket vorne aus dem Puffer: {id, body, rest} oder null (unvollständig). */
function takePacket(buf: Buffer): { id: number; body: Buffer; rest: Buffer } | null {
  const len = readVarint(buf, 0);
  if (!len) return null;
  if (len.value <= 0 || len.value > MAX_PACKET) throw new Error('bad length');
  if (buf.length < len.next + len.value) return null;
  const data = buf.subarray(len.next, len.next + len.value);
  const id = readVarint(data, 0);
  if (!id) throw new Error('bad packet');
  return { id: id.value, body: data.subarray(id.next), rest: buf.subarray(len.next + len.value) };
}

/** Bearbeitet eine Verbindung: Handshake, dann Status (mit Ping) oder Login-Abweisung. */
export function handleConnection(socket: net.Socket, view: () => Promise<OfflineView>): void {
  let buf: Buffer = Buffer.alloc(0);
  let stage: 'handshake' | 'status' | 'ping' | 'done' = 'handshake';
  let next = 0;
  socket.setTimeout(TIMEOUT_MS, () => socket.destroy());
  socket.on('error', () => socket.destroy());
  const fail = () => socket.destroy();

  const step = async () => {
    for (;;) {
      if (stage === 'done') return;
      // Uralte Clients (vor 1.7) fragen anders; die bekommen einfach nichts.
      if (stage === 'handshake' && buf[0] === 0xfe) return fail();
      const p = takePacket(buf);
      if (!p) {
        if (buf.length > MAX_PACKET + 5) fail();
        return;
      }
      buf = p.rest;
      if (stage === 'handshake') {
        if (p.id !== 0) return fail();
        // Protokoll, Adresse, Port, dann der Wunsch: 1 = Status, 2 = Login, 3 = Transfer.
        let pos = readVarint(p.body, 0)?.next ?? -1;
        const addrLen = pos >= 0 ? readVarint(p.body, pos) : null;
        if (!addrLen) return fail();
        pos = addrLen.next + addrLen.value + 2;
        next = readVarint(p.body, pos)?.value ?? 0;
        if (next === 1) stage = 'status';
        else if (next === 2 || next === 3) {
          stage = 'done';
          const v = await view();
          socket.end(packet(0, mcString(JSON.stringify({ text: kickText(v) }))));
          return;
        } else return fail();
      } else if (stage === 'status') {
        if (p.id !== 0) return fail();
        stage = 'ping';
        socket.write(packet(0, mcString(statusJson(await view()))));
      } else if (stage === 'ping') {
        if (p.id !== 1 || p.body.length !== 8) return fail();
        stage = 'done';
        socket.end(packet(1, p.body));
        return;
      }
    }
  };

  let chain: Promise<unknown> = Promise.resolve();
  socket.on('data', (d: Buffer) => {
    buf = Buffer.concat([buf, d]);
    chain = chain.then(step).catch(fail);
  });
}

export interface OfflineResponder {
  /** Lauscht auf dem Port (falls nicht schon); false, wenn der Port belegt ist. */
  open(port: number): Promise<boolean>;
  /** Gibt den Port frei, bevor der echte Server startet. */
  close(): Promise<void>;
  port(): number | null;
}

export function createOfflineResponder(view: () => Promise<OfflineView>): OfflineResponder {
  let server: net.Server | null = null;
  let current: number | null = null;
  const sockets = new Set<net.Socket>();
  return {
    async open(port) {
      if (server && current === port) return true;
      await this.close();
      const s = net.createServer((socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
        handleConnection(socket, view);
      });
      s.maxConnections = MAX_CONNECTIONS;
      const ok = await new Promise<boolean>((resolve) => {
        s.once('error', () => resolve(false));
        s.listen(port, () => resolve(true));
      });
      if (!ok) return false;
      s.on('error', () => {});
      server = s;
      current = port;
      return true;
    },
    async close() {
      const s = server;
      server = null;
      current = null;
      if (!s) return;
      await new Promise<void>((resolve) => {
        s.close(() => resolve());
        // Offene Verbindungen nicht abwarten: der echte Server braucht den Port jetzt.
        for (const c of sockets) c.destroy();
      });
    },
    port: () => current,
  };
}
