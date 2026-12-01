import fs from 'node:fs/promises';
import path from 'node:path';

const BATCH = 16;

/**
 * Größe eines Ordners in Bytes. Folgt keinem Link und bleibt auf einem Dateisystem (dev), damit
 * ein eingehängtes Laufwerk oder ein Link nie mitgezählt wird. Unlesbares wird übersprungen.
 */
export async function folderSize(dir: string, dev: number): Promise<number> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  const subdirs: string[] = [];
  // In kleinen Gruppen: sonst belegt ein Ordner mit Tausenden Dateien alle Threads von libuv,
  // und Liste, Download und Upload warten so lange.
  for (let i = 0; i < entries.length; i += BATCH) {
    await Promise.all(
      entries.slice(i, i + BATCH).map(async (e) => {
        if (e.isSymbolicLink()) return;
        const p = path.join(dir, e.name);
        const st = await fs.lstat(p).catch(() => null);
        if (!st || st.isSymbolicLink() || st.dev !== dev) return;
        if (st.isDirectory()) subdirs.push(p);
        else if (st.isFile()) total += st.size;
      }),
    );
  }
  for (const d of subdirs) total += await folderSize(d, dev);
  return total;
}

/**
 * Alle normalen Dateien unter dir (rekursiv), ohne Links, nur auf einem Dateisystem, ohne
 * Mainframe-eigene Einträge (.mainframe-*). rel: Pfadteile ab dir.
 */
export async function folderFiles(dir: string, dev: number, rel: string[] = []): Promise<{ abs: string; rel: string[]; mtime: Date }[]> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: { abs: string; rel: string[]; mtime: Date }[] = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.isSymbolicLink() || e.name.startsWith('.mainframe-')) continue;
    const abs = path.join(dir, e.name);
    const st = await fs.lstat(abs).catch(() => null);
    if (!st || st.isSymbolicLink() || st.dev !== dev) continue;
    if (st.isDirectory()) out.push(...(await folderFiles(abs, dev, [...rel, e.name])));
    else if (st.isFile()) out.push({ abs, rel: [...rel, e.name], mtime: st.mtime });
  }
  return out;
}
