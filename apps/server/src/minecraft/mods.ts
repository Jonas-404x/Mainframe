import fs from 'node:fs/promises';
import path from 'node:path';
import type { MinecraftMod } from '@mainframe/shared';
import { MainframeError } from '../errors.ts';
import { assertRealDir, atomicWrite } from './files.ts';

const NAME = /^[A-Za-z0-9._+() -]+\.jar$/;

/** Nur normale .jar-Namen, nie ein Pfad (kein "..", kein "/"). */
export function checkModName(name: string): string {
  if (!NAME.test(name) || name.includes('..') || name.startsWith('.')) {
    throw new MainframeError('invalid_name', 'Nur .jar-Dateien mit normalem Namen.', 400);
  }
  return name;
}

export async function listMods(dir: string): Promise<MinecraftMod[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const jars = entries.filter((e) => e.isFile() && e.name.endsWith('.jar'));
  const mods = await Promise.all(jars.map(async (e) => ({ name: e.name, size: (await fs.stat(path.join(dir, e.name))).size })));
  return mods.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveMod(dir: string, name: string, data: Buffer, ownerOf?: string): Promise<void> {
  await atomicWrite(dir, checkModName(name), data, ownerOf);
}

export async function deleteMod(dir: string, name: string): Promise<void> {
  const target = path.join(dir, checkModName(name));
  await assertRealDir(dir);
  try {
    await fs.rm(target);
  } catch {
    throw new MainframeError('not_found', 'Diese Datei gibt es nicht.', 404);
  }
}
