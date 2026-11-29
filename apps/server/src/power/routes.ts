import type { FastifyInstance } from 'fastify';
import type { PowerInfo } from '@mainframe/shared';
import { requireAdminPassword } from '../auth/passwords.ts';
import { requireSecondFactorIfOn } from '../auth/routes.ts';
import type { Db } from '../db.ts';
import { MainframeError } from '../errors.ts';
import type { EventLog } from '../system/events.ts';
import { broadcastOf, parseEthtoolWol, type PowerSystem } from './wol.ts';

const limited = {
  rateLimit: { max: 5, timeWindow: '1 minute', errorResponseBuilder: () => new MainframeError('too_many_attempts', 'Zu viele Versuche, warte kurz.', 429) },
};

const ACTIONS = {
  reboot: 'Server wird neu gestartet',
  poweroff: 'Server wird heruntergefahren',
} as const;

/** Wake-on-LAN-Status sowie Neustart und Herunterfahren des Servers. */
export function registerPowerRoutes(app: FastifyInstance, d: { power: PowerSystem; db: Db; events: EventLog; delayMs?: number }): void {
  app.get('/api/system/power', async (): Promise<PowerInfo> => {
    if (!d.power.isServer()) return { available: false, wol: null };
    const lan = d.power.lan();
    if (!lan) return { available: true, wol: null };
    const text = await d.power.ethtool(lan.iface);
    return { available: true, wol: { iface: lan.iface, mac: lan.mac, broadcast: broadcastOf(lan.ip, lan.netmask), ...parseEthtoolWol(text ?? '') } };
  });

  app.post<{ Body: { action?: unknown; password?: unknown; code?: unknown } }>('/api/system/power', { config: limited }, async (req, reply) => {
    const action = req.body?.action;
    if (action !== 'reboot' && action !== 'poweroff') throw new MainframeError('invalid_action', 'Unbekannte Aktion.', 400);
    if (!d.power.isServer()) throw new MainframeError('not_server', 'Das geht nur auf dem Server.', 409);
    await requireAdminPassword(d.db, req.body?.password);
    await requireSecondFactorIfOn(d.db, req.body?.code);
    d.events.add('warn', ACTIONS[action]);
    // Erst antworten, dann ausschalten, sonst sieht der Browser nur einen Verbindungsabbruch.
    setTimeout(() => void d.power.run('systemctl', [action]).catch((err) => app.log.error(err)), d.delayMs ?? 1000);
    return reply.code(202).send();
  });
}
