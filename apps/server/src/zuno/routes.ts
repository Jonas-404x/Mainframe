import type { FastifyInstance } from 'fastify';
import type { ZunoStatus } from '@mainframe/shared';
import { collectZuno, realZunoSources, type ZunoSources } from './status.ts';

/** Seite „Zuno“: Zustand des Musikservers auf diesem Gerät, nur lesend. */
export function registerZuno(sources: ZunoSources = realZunoSources): (app: FastifyInstance) => void {
  return (app) => {
    app.get('/api/zuno', async (): Promise<ZunoStatus> => collectZuno(sources));
  };
}