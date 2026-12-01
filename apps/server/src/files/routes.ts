import type { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { MainframeError } from '../errors.ts';
import type { EventLog } from '../system/events.ts';
import { MAX_UPLOAD, parsePath, type FilesService } from './service.ts';

/**
 * Seite „Dateien“. Alle Routen liegen unter /api und brauchen damit eine Anmeldung (Auth-Guard).
 * Löschen verschiebt in den Papierkorb; endgültig gelöscht wird nur dort.
 */
export function registerFilesRoutes(app: FastifyInstance, d: { files: FilesService; events: EventLog }): void {
  const { files, events } = d;

  app.get<{ Querystring: { path?: string } }>('/api/files', async (req) => {
    const parts = parsePath(req.query.path);
    const entries = await files.list(req.query.path);
    return { path: parts.join('/'), writable: await files.writable(req.query.path), entries };
  });

  app.get<{ Querystring: { path?: string } }>('/api/files/download', async (req, reply) => {
    const { handle, size, name } = await files.openDownload(req.query.path);
    return reply
      .header('content-length', size)
      .header('content-disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`)
      .header('cache-control', 'no-store')
      .type('application/octet-stream')
      .send(handle.createReadStream());
  });

  app.get<{ Querystring: { path?: string } }>('/api/files/zip', async (req, reply) => {
    const { name, stream } = await files.zipFolder(req.query.path);
    events.add('info', `Dateien: ${parsePath(req.query.path).join('/')} als ZIP heruntergeladen`);
    return reply
      .header('content-disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`)
      .header('cache-control', 'no-store')
      .type('application/zip')
      .send(stream);
  });

  app.register(async (scope) => {
    scope.addContentTypeParser('application/octet-stream', (_req, payload, done) => done(null, payload));
    scope.put<{ Querystring: { path?: string; name?: string; overwrite?: string } }>('/api/files/upload', { bodyLimit: MAX_UPLOAD }, async (req) => {
      const name = await files.upload(req.query.path, req.query.name, req.body as Readable, Number(req.headers['content-length']), req.query.overwrite === '1');
      events.add('info', `Dateien: ${[...parsePath(req.query.path), name].join('/')} hochgeladen`);
      return { name };
    });
  });

  app.post<{ Body: { path?: unknown; name?: unknown } | undefined }>('/api/files/mkdir', async (req) => {
    return { name: await files.mkdir(req.body?.path, req.body?.name) };
  });

  app.post<{ Body: { path?: unknown; name?: unknown } | undefined }>('/api/files/rename', async (req) => {
    const name = await files.rename(req.body?.path, req.body?.name);
    events.add('info', `Dateien: ${String(req.body?.path)} umbenannt in ${name}`);
    return { name };
  });

  app.delete<{ Querystring: { path?: string } }>('/api/files', async (req) => {
    await files.trash(req.query.path);
    events.add('info', `Dateien: ${parsePath(req.query.path).join('/')} in den Papierkorb gelegt`);
    return { ok: true };
  });

  app.get('/api/files/trash', async () => ({ items: await files.trashList() }));

  app.post<{ Body: { id?: unknown } | undefined }>('/api/files/trash/restore', async (req) => {
    const r = await files.restore(req.body?.id);
    events.add('info', `Dateien: ${r.path} aus dem Papierkorb zurückgeholt`);
    return r;
  });

  app.delete<{ Querystring: { id?: string; all?: string } }>('/api/files/trash', async (req) => {
    if (req.query.all === '1') {
      await files.emptyTrash();
      events.add('warn', 'Dateien: Papierkorb geleert');
    } else if (req.query.id) {
      await files.purge(req.query.id);
      events.add('warn', 'Dateien: ein Eintrag im Papierkorb endgültig gelöscht');
    } else {
      throw new MainframeError('invalid_request', 'Was soll gelöscht werden?', 400);
    }
    return { ok: true };
  });

  app.get('/api/files/usage', async () => files.usage());
}
