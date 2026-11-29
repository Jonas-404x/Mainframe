import type { FastifyInstance } from 'fastify';
import type { PlayitInfo, PlayitTunnel } from '@mainframe/shared';
import type { AppEngine } from '../apps/engine.ts';
import { MainframeError } from '../errors.ts';
import { MINECRAFT_ID } from './logic.ts';

export const PLAYIT_ID = 'playit';
const API = 'https://api.playit.gg';
const TIMEOUT_MS = 8_000;
const CACHE_MS = 30_000;
// playit-Schlüssel sind lange Hex- oder Base64-ähnliche Zeichenketten.
const KEY = /^[A-Za-z0-9_-]{16,256}$/;

interface RawTunnel {
  id?: unknown;
  name?: unknown;
  port?: { from?: unknown; to?: unknown };
  local_ip?: unknown;
  local_port?: unknown;
  tunnel_type?: unknown;
  assigned_domain?: unknown;
  custom_domain?: unknown;
  disabled?: unknown;
}

export function isPlayitKey(v: unknown): v is string {
  return typeof v === 'string' && KEY.test(v.trim());
}

const str = (v: unknown) => (typeof v === 'string' && v.length > 0 && v.length <= 253 ? v : null);
const int = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 65536 ? v : null);

/** Macht aus einem Tunnel von /agents/rundata die Adresse für Freunde. */
export function toTunnel(raw: RawTunnel, gamePort: number): PlayitTunnel | null {
  const id = str(raw.id);
  const domain = str(raw.custom_domain) ?? str(raw.assigned_domain);
  const port = int(raw.port?.from);
  if (!id || !domain || !/^[a-zA-Z0-9.-]+$/.test(domain)) return null;
  const minecraft = raw.tunnel_type === 'minecraft-java';
  // Minecraft-Java-Tunnel haben einen SRV-Eintrag: der Name allein reicht.
  const address = minecraft || port === null ? domain : `${domain}:${port}`;
  const localIp = str(raw.local_ip) ?? '127.0.0.1';
  const localPort = int(raw.local_port);
  const local = localPort === null ? localIp : `${localIp}:${localPort}`;
  const loopback = localIp === '127.0.0.1' || localIp === 'localhost' || localIp === '::1' || localIp === '0.0.0.0';
  return {
    id,
    name: str(raw.name),
    address,
    minecraft,
    local,
    pointsHere: loopback && localPort === gamePort,
    disabled: raw.disabled !== undefined && raw.disabled !== null,
  };
}

export class PlayitError extends Error {
  readonly badKey: boolean;
  constructor(message: string, badKey = false) {
    super(message);
    this.badKey = badKey;
  }
}

/** Fragt playit.gg nach den Tunneln dieses Agenten. Der Schlüssel geht nur an api.playit.gg. */
export async function fetchRunData(secret: string, fetchImpl: typeof fetch): Promise<{ tunnels: RawTunnel[]; pending: number }> {
  let res: Response;
  try {
    res = await fetchImpl(`${API}/agents/rundata`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Agent-Key ${secret.trim()}` },
      body: '{}',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new PlayitError('playit.gg ist gerade nicht erreichbar.');
  }
  const body = (await res.json().catch(() => null)) as { status?: unknown; data?: { type?: unknown; message?: unknown; tunnels?: unknown; pending?: unknown } } | null;
  if (res.status === 401 || body?.data?.type === 'auth') throw new PlayitError('playit.gg kennt diesen Schlüssel nicht.', true);
  if (!res.ok || body?.status !== 'success' || !body.data) throw new PlayitError('playit.gg hat eine unerwartete Antwort geschickt.');
  const tunnels = Array.isArray(body.data.tunnels) ? (body.data.tunnels as RawTunnel[]).slice(0, 50) : [];
  const pending = Array.isArray(body.data.pending) ? body.data.pending.length : 0;
  return { tunnels, pending };
}

/** Öffentliche Adresse über playit.gg: Schlüssel speichern, Agent starten, Tunnel zeigen. */
export function registerPlayit(engine: AppEngine, deps: { fetchImpl?: typeof fetch } = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  // Gilt für jeden Weg (auch Installieren auf der Apps-Seite): nur saubere Schlüssel landen in der Compose-Datei.
  // Die Fehlermeldung wiederholt die Eingabe nie.
  engine.hooks.set(PLAYIT_ID, {
    ...engine.hooks.get(PLAYIT_ID),
    prepare: async (values) => {
      const key = (values.secretKey ?? '').trim();
      if (!isPlayitKey(key)) throw new MainframeError('invalid_input', 'Das sieht nicht wie ein playit-Schlüssel aus.', 400);
      return { ...values, secretKey: key };
    },
  });
  let cache: { at: number; secret: string; data: { tunnels: RawTunnel[]; pending: number } | PlayitError } | null = null;

  return (app: FastifyInstance) => {
    const gamePort = async () => {
      const v = await engine.values(MINECRAFT_ID).catch(() => ({}) as Record<string, string>);
      return Number(v.game) || 25565;
    };

    const info = async (fresh = false): Promise<PlayitInfo> => {
      const port = await gamePort();
      const me = (await engine.list()).find((a) => a.id === PLAYIT_ID);
      if (!me) return { installed: false, state: null, error: null, tunnels: [], pending: 0, gamePort: port };
      const secret = (await engine.values(PLAYIT_ID)).secretKey ?? '';
      if (fresh || !cache || cache.secret !== secret || Date.now() - cache.at > CACHE_MS) {
        const data = await fetchRunData(secret, fetchImpl).catch((e: unknown) => (e instanceof PlayitError ? e : new PlayitError('playit.gg hat nicht geantwortet.')));
        cache = { at: Date.now(), secret, data };
      }
      const d = cache.data;
      if (d instanceof PlayitError) return { installed: true, state: me.state, error: d.message, tunnels: [], pending: 0, gamePort: port };
      const tunnels = d.tunnels.map((t) => toTunnel(t, port)).filter((t): t is PlayitTunnel => t !== null);
      // Minecraft-Tunnel, die hierher zeigen, zuerst.
      tunnels.sort((a, b) => Number(b.pointsHere && b.minecraft) - Number(a.pointsHere && a.minecraft));
      return { installed: true, state: me.state, error: null, tunnels, pending: d.pending, gamePort: port };
    };

    app.get<{ Querystring: { fresh?: string } }>('/api/minecraft/playit', async (req) => info(req.query.fresh === '1'));

    app.put<{ Body: { secretKey?: unknown } | undefined }>('/api/minecraft/playit', async (req) => {
      const key = req.body?.secretKey;
      if (!isPlayitKey(key)) throw new MainframeError('invalid_input', 'Das sieht nicht wie ein playit-Schlüssel aus.', 400);
      // Erst bei playit.gg prüfen, dann speichern: ein Tippfehler startet keinen kaputten Agenten.
      try {
        await fetchRunData(key, fetchImpl);
      } catch (e) {
        const err = e as PlayitError;
        throw new MainframeError(err.badKey ? 'invalid_key' : 'unreachable', err.message, err.badKey ? 400 : 502);
      }
      const installed = (await engine.list()).some((a) => a.id === PLAYIT_ID);
      if (installed) {
        // up erneuert den Container mit dem neuen Schlüssel.
        await engine.reconfigure(PLAYIT_ID, { secretKey: key.trim() });
      } else {
        await engine.install(PLAYIT_ID, { secretKey: key.trim() });
      }
      cache = null;
      app.events?.add('info', 'playit.gg: Schlüssel gespeichert');
      return info(true);
    });

    app.delete('/api/minecraft/playit', async () => {
      if ((await engine.list()).some((a) => a.id === PLAYIT_ID)) {
        await engine.remove(PLAYIT_ID, { deleteData: true });
        app.events?.add('info', 'playit.gg: entfernt');
      }
      cache = null;
      return info();
    });
  };
}
