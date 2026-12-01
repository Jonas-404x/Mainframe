import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { createFilesService } from '../src/files/service.ts';
import { setupAndLogin, testDeps } from './helpers.ts';

let tmp: string;
let share: string;
let free: number;

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mf-files-routes-'));
  share = path.join(tmp, 'Mainframe');
  await fs.mkdir(path.join(share, 'Fotos'), { recursive: true });
  await fs.writeFile(path.join(share, 'notiz ä.txt'), 'hallo');
  free = 1_000_000;
});
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true });
});

async function setup() {
  const files = createFilesService({
    root: share,
    mount: tmp,
    shareRoot: share,
    sys: { isMounted: async () => true, statfs: async () => ({ freeBytes: free, totalBytes: 2_000_000 }) },
  });
  const app = await buildApp(testDeps({ files }));
  const cookie = await setupAndLogin(app);
  return { app, cookie };
}

describe('Dateien-Routen', () => {
  it('verlangen eine Anmeldung', async () => {
    const { app } = await setup();
    const routes: [string, string][] = [
      ['GET', '/api/files?path='],
      ['GET', '/api/files/download?path=notiz%20%C3%A4.txt'],
      ['PUT', '/api/files/upload?path=&name=x.txt'],
      ['POST', '/api/files/mkdir'],
      ['POST', '/api/files/rename'],
      ['DELETE', '/api/files?path=Fotos'],
      ['GET', '/api/files/trash'],
      ['POST', '/api/files/trash/restore'],
      ['DELETE', '/api/files/trash?all=1'],
      ['GET', '/api/files/usage'],
      ['GET', '/api/files/zip?path=Fotos'],
    ];
    for (const [method, url] of routes) {
      const res = await app.inject({ method: method as 'GET', url });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
    expect((await fs.readdir(share)).sort()).toEqual(['Fotos', 'notiz ä.txt']);
  });

  it('listet, legt an, lädt hoch und herunter, benennt um', async () => {
    const { app, cookie } = await setup();
    const list = (await app.inject({ method: 'GET', url: '/api/files?path=', headers: { cookie } })).json();
    expect(list.path).toBe('');
    expect(list.writable).toBe(true);
    expect(list.entries.map((e: { name: string }) => e.name)).toEqual(['Fotos', 'notiz ä.txt']);

    const mk = await app.inject({ method: 'POST', url: '/api/files/mkdir', headers: { cookie }, payload: { path: 'Fotos', name: 'Urlaub' } });
    expect(mk.json()).toEqual({ name: 'Urlaub' });

    const up = await app.inject({
      method: 'PUT', url: `/api/files/upload?path=${encodeURIComponent('Fotos/Urlaub')}&name=${encodeURIComponent('bild 1.jpg')}`,
      headers: { cookie, 'content-type': 'application/octet-stream' }, payload: Buffer.from('JPEGDATA'),
    });
    expect(up.statusCode).toBe(200);
    expect(await fs.readFile(path.join(share, 'Fotos', 'Urlaub', 'bild 1.jpg'), 'utf8')).toBe('JPEGDATA');

    const again = await app.inject({
      method: 'PUT', url: '/api/files/upload?path=Fotos%2FUrlaub&name=bild%201.jpg',
      headers: { cookie, 'content-type': 'application/octet-stream' }, payload: Buffer.from('X'),
    });
    expect(again.statusCode).toBe(409);

    const dl = await app.inject({ method: 'GET', url: '/api/files/download?path=notiz%20%C3%A4.txt', headers: { cookie } });
    expect(dl.statusCode).toBe(200);
    expect(dl.body).toBe('hallo');
    expect(dl.headers['content-disposition']).toContain("filename*=UTF-8''notiz%20%C3%A4.txt");

    const rn = await app.inject({ method: 'POST', url: '/api/files/rename', headers: { cookie }, payload: { path: 'notiz ä.txt', name: 'neu.txt' } });
    expect(rn.json()).toEqual({ name: 'neu.txt' });
  });

  it('lehnt kodierte Ausbrüche ab', async () => {
    const { app, cookie } = await setup();
    for (const url of ['/api/files?path=..%2F', '/api/files?path=%2e%2e%2f%2e%2e', '/api/files/download?path=..%2F..%2Fetc%2Fpasswd', '/api/files/download?path=%2Fetc%2Fpasswd', '/api/files?path=Fotos%5C..%5C..']) {
      const res = await app.inject({ method: 'GET', url, headers: { cookie } });
      expect(res.statusCode, url).toBe(400);
      expect(res.json().code, url).toBe('invalid_path');
    }
    const up = await app.inject({
      method: 'PUT', url: '/api/files/upload?path=&name=..%2Fx.txt',
      headers: { cookie, 'content-type': 'application/octet-stream' }, payload: Buffer.from('X'),
    });
    expect(up.statusCode).toBe(400);
    expect(await fs.readdir(tmp)).toEqual(['Mainframe']);
  });

  it('lehnt Uploads ab, für die der Platz nicht reicht', async () => {
    free = 3;
    const { app, cookie } = await setup();
    const up = await app.inject({
      method: 'PUT', url: '/api/files/upload?path=&name=gross.bin',
      headers: { cookie, 'content-type': 'application/octet-stream' }, payload: Buffer.from('12345'),
    });
    expect(up.statusCode).toBe(413);
    expect(up.json().code).toBe('no_space');
  });

  it('Papierkorb: löschen, ansehen, zurückholen, endgültig löschen', async () => {
    const { app, cookie } = await setup();
    const del = await app.inject({ method: 'DELETE', url: '/api/files?path=notiz%20%C3%A4.txt', headers: { cookie } });
    expect(del.statusCode).toBe(200);
    const trash = (await app.inject({ method: 'GET', url: '/api/files/trash', headers: { cookie } })).json();
    expect(trash.items).toHaveLength(1);
    expect(trash.items[0]).toMatchObject({ name: 'notiz ä.txt', from: 'notiz ä.txt', type: 'file', size: 5 });

    const back = await app.inject({ method: 'POST', url: '/api/files/trash/restore', headers: { cookie }, payload: { id: trash.items[0].id } });
    expect(back.json()).toEqual({ path: 'notiz ä.txt' });

    await app.inject({ method: 'DELETE', url: '/api/files?path=Fotos', headers: { cookie } });
    const id = (await app.inject({ method: 'GET', url: '/api/files/trash', headers: { cookie } })).json().items[0].id;
    const purge = await app.inject({ method: 'DELETE', url: `/api/files/trash?id=${id}`, headers: { cookie } });
    expect(purge.statusCode).toBe(200);
    await app.inject({ method: 'DELETE', url: '/api/files?path=notiz%20%C3%A4.txt', headers: { cookie } });
    const none = await app.inject({ method: 'DELETE', url: '/api/files/trash', headers: { cookie } });
    expect(none.statusCode).toBe(400);
    const all = await app.inject({ method: 'DELETE', url: '/api/files/trash?all=1', headers: { cookie } });
    expect(all.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/files/trash', headers: { cookie } })).json().items).toEqual([]);
    expect(await fs.readdir(share)).toEqual(['.mainframe-trash']);
  });

  it('lädt einen Ordner als ZIP herunter', async () => {
    const { app, cookie } = await setup();
    await fs.writeFile(path.join(share, 'Fotos', 'ä.jpg'), 'JPEG');
    const res = await app.inject({ method: 'GET', url: '/api/files/zip?path=Fotos', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toContain("filename*=UTF-8''Fotos.zip");
    expect(res.rawPayload.subarray(0, 4).toString('hex')).toBe('504b0304');
    const bad = await app.inject({ method: 'GET', url: '/api/files/zip?path=..%2F', headers: { cookie } });
    expect(bad.statusCode).toBe(400);
  });

  it('liefert den Speicherplatz', async () => {
    const { app, cookie } = await setup();
    const u = (await app.inject({ method: 'GET', url: '/api/files/usage', headers: { cookie } })).json();
    expect(u).toMatchObject({ mounted: true, totalBytes: 2_000_000, freeBytes: 1_000_000, usedBytes: 1_000_000 });
  });
});
