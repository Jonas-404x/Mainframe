/**
 * Absturz-Erklärung: liest Absturzberichte (crash-reports/) und das Server-Log und sagt in einfachen
 * Worten, was passiert ist, wer schuld ist und was hilft. Nur feste Regeln, nichts geht ins Internet.
 * Einen Mod nennen wir nur, wenn der Bericht oder das Log ihn klar nennt.
 */
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { MinecraftCrash } from '@mainframe/shared';

export type CrashCause = Pick<MinecraftCrash, 'title' | 'detail' | 'fix' | 'mod'>;

const de = (n: number) => n.toLocaleString('de-DE');
const MAX_READ = 512 * 1024;

/** Mod-ID → Anzeigename aus der Liste „Fabric Mods:“ im Bericht. */
function modNames(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const start = text.indexOf('Fabric Mods:');
  if (start < 0) return out;
  for (const line of text.slice(start, start + 200_000).split('\n').slice(1)) {
    const m = /^\t\t([a-z0-9_.-]+): (.+?) \S+$/.exec(line.replace(/\r$/, ''));
    if (m) out.set(m[1]!, m[2]!);
    else if (!line.startsWith('\t\t')) break;
  }
  return out;
}

const ENTITY_NAMES: Record<string, string> = {
  'minecraft:tnt': 'TNT', 'minecraft:item': 'herumliegende Gegenstände', 'minecraft:falling_block': 'fallende Blöcke',
  'minecraft:experience_orb': 'Erfahrungskugeln', 'minecraft:arrow': 'Pfeile', 'minecraft:chicken': 'Hühner',
  'minecraft:cow': 'Kühe', 'minecraft:sheep': 'Schafe', 'minecraft:pig': 'Schweine', 'minecraft:villager': 'Dorfbewohner',
  'minecraft:zombie': 'Zombies', 'minecraft:skeleton': 'Skelette', 'minecraft:creeper': 'Creeper',
};
const DIMENSIONS: Record<string, string> = { 'minecraft:overworld': 'in der Oberwelt', 'minecraft:the_nether': 'im Nether', 'minecraft:the_end': 'im End' };

/** Größte Menge eines Wesens in einer Welt, aus „Level stats“. Ab 2000 Stück ist das verdächtig. */
function entityFlood(text: string): { what: string; count: number; where: string } | null {
  let best: { what: string; count: number; where: string } | null = null;
  for (const m of text.matchAll(/(minecraft:[a-z_]+): players: \d+, entities: [\d,]+ \[([^\]]*)\]/g)) {
    for (const e of m[2]!.split(',')) {
      const p = /^([a-z0-9_]+:[a-z0-9_/]+):(\d+)$/.exec(e.trim());
      if (!p) continue;
      const count = Number(p[2]);
      if (count >= 2000 && (!best || count > best.count)) {
        best = { what: ENTITY_NAMES[p[1]!] ?? p[1]!, count, where: DIMENSIONS[m[1]!] ?? `in ${m[1]}` };
      }
    }
  }
  return best;
}

/** Mods, die laut Bericht verdächtig sind („Suspected Mods“). */
function suspected(text: string): string[] {
  const m = /Suspected Mods?: (.+)/.exec(text);
  if (!m || /^(None|Unknown)/i.test(m[1]!)) return [];
  return m[1]!.split(/,\s*(?=[^,]+\()/).map((s) => s.replace(/,?\s*Version:.*$/, '').replace(/\s*\([^)]*\)\s*$/, '').trim()).filter(Boolean).slice(0, 3);
}

/** Erste Zeile mit einer Java-Ausnahme. */
const exceptionLine = (text: string) => /^(?:Caused by: )?([a-zA-Z_$][\w$.]*(?:Exception|Error)[^\n]*)/m.exec(text)?.[1]?.trim().slice(0, 200) ?? null;

/** Was ein Absturzbericht sagt. */
export function explainCrashReport(text: string): CrashCause {
  const description = /^Description: (.+)$/m.exec(text)?.[1]?.trim() ?? '';
  const names = modNames(text);
  const sus = suspected(text);
  const flood = entityFlood(text);
  const named = (id: string) => names.get(id) ?? id;

  if (/OutOfMemoryError/.test(text)) {
    return { title: 'Dem Server ging der Arbeitsspeicher aus', detail: 'Java hatte keinen RAM mehr frei und hat aufgegeben.', fix: 'Gib dem Server unter Software mehr RAM, oder nimm schwere Mods raus.', mod: null };
  }
  if (/^Watching Server$/i.test(description)) {
    if (flood) {
      return {
        title: flood.what === 'TNT' ? 'Zu viel TNT auf einmal' : `Zu viele ${flood.what} auf einmal`,
        detail: `${de(flood.count)} ${flood.what} ${flood.where}. Der Server kam nicht mehr hinterher und hat sich nach 60 Sekunden Hängen selbst beendet.`,
        fix: flood.what === 'TNT'
          ? 'Weniger TNT auf einmal zünden. Liegt noch viel TNT in der Welt, hilft nach dem Start /kill @e[type=minecraft:tnt] in der Konsole.'
          : `Nach dem Start in der Konsole aufräumen, z. B. /kill @e[type=${Object.entries(ENTITY_NAMES).find(([, v]) => v === flood.what)?.[0] ?? 'minecraft:item'}].`,
        mod: null,
      };
    }
    return {
      title: 'Der Server hing zu lange',
      detail: 'Ein einzelner Spieltakt hat über 60 Sekunden gedauert, darum hat sich der Server selbst beendet.',
      fix: sus.length ? `Laut Bericht war ${sus.join(', ')} beteiligt. Nimm den Mod probeweise raus.` : 'Oft sind es riesige Farmen, viel TNT oder ein Mod. Schau, was kurz vorher gebaut wurde.',
      mod: sus[0] ?? null,
    };
  }
  const entity = /Entity Type: ([a-z0-9_:]+)/.exec(text)?.[1];
  const block = /Block: Block\{([a-z0-9_:]+)\}/.exec(text)?.[1];
  if (/^Ticking (entity|block entity)/i.test(description) && (entity || block)) {
    const thing = entity ? (ENTITY_NAMES[entity] ?? entity) : block!;
    const where = /(?:Entity's Exact location|Block location): ([^\n]+)/.exec(text)?.[1]?.trim();
    return {
      title: `Fehler bei ${thing}`,
      detail: `Beim Berechnen von ${thing}${where ? ` (Position ${where.slice(0, 80)})` : ''} ist der Server abgestürzt.${sus.length ? ` Laut Bericht beteiligt: ${sus.join(', ')}.` : ''}`,
      fix: sus.length ? `Aktualisiere ${sus[0]} oder nimm ihn raus.` : 'Startet er immer wieder hier, entferne das Ding an dieser Stelle oder spiel ein Backup ein.',
      mod: sus[0] ?? null,
    };
  }
  if (sus.length) {
    return {
      title: `Absturz durch ${sus[0]}`,
      detail: `Laut Bericht ist ${sus.join(', ')} schuld${description ? ` („${description.slice(0, 120)}“)` : ''}.`,
      fix: `Aktualisiere ${sus[0]} unter Mods oder nimm ihn raus.`,
      mod: sus[0]!,
    };
  }
  // Mixin-Namen im Stacktrace verraten den Mod: redirect$abc123$lithium$… → lithium. Nur die ersten Zeilen zählen.
  const head = text.split('\n').slice(0, 40).join('\n');
  const ids = [...head.matchAll(/\$[a-z0-9]{6}\$([a-z0-9_]{2,64})\$/g)].map((m) => m[1]!).filter((id) => id !== 'minecraft' && id !== 'mixinextras');
  const ex = exceptionLine(text);
  if (ids.length) {
    const mod = named(ids[0]!);
    return {
      title: `Absturz, vermutlich durch ${mod}`,
      detail: `Der Fehler passierte in Code, den ${mod} verändert.${ex ? ` Meldung: ${ex}` : ''}`,
      fix: `Aktualisiere ${mod} unter Mods oder nimm ihn probeweise raus.`,
      mod,
    };
  }
  return {
    title: 'Der Server ist abgestürzt',
    detail: `${description ? `Grund laut Bericht: „${description.slice(0, 120)}“.` : 'Der Bericht nennt keinen klaren Grund.'}${ex ? ` Meldung: ${ex}` : ''}`,
    fix: 'Passiert es öfter, nimm zuletzt hinzugefügte Mods raus und schau in den Bericht.',
    mod: null,
  };
}

/** Fehler beim Starten, aus dem Log. null: nichts Bekanntes gefunden. */
export function explainStartLog(text: string): CrashCause | null {
  if (/You need to agree to the EULA/i.test(text)) {
    return { title: 'Die EULA fehlt', detail: 'Minecraft startet erst, wenn die Lizenz von Mojang bestätigt ist.', fix: 'Bestätige die EULA in Mainframe beim Minecraft-Server.', mod: null };
  }
  if (/FAILED TO BIND TO PORT|Address already in use/i.test(text)) {
    return { title: 'Der Port ist schon belegt', detail: 'Ein anderes Programm benutzt schon den Port des Servers.', fix: 'Starte Mainframe neu oder stelle unter Software einen anderen Port ein.', mod: null };
  }
  if (/OutOfMemoryError/.test(text)) {
    return { title: 'Dem Server ging der Arbeitsspeicher aus', detail: 'Java hatte keinen RAM mehr frei und hat aufgegeben.', fix: 'Gib dem Server unter Software mehr RAM, oder nimm schwere Mods raus.', mod: null };
  }
  const missing = /Mod '([^']+)' \([^)]*\) \S+ requires (?:any version|version [^\n]*?) of '([^']+)' \([^)]*\), which is missing/.exec(text);
  if (missing) {
    return {
      title: `${missing[1]} braucht ${missing[2]}`,
      detail: `Der Mod ${missing[1]} funktioniert nur zusammen mit ${missing[2]}, und der fehlt.`,
      fix: `Lade ${missing[2]} unter Mods hoch oder nimm ${missing[1]} raus.`,
      mod: missing[1]!,
    };
  }
  const wrongMc = /Mod '([^']+)' \([^)]*\) \S+ requires (?:version )?([^\n]*?) of '?Minecraft'? \(minecraft\), but only the wrong version is present: ([^\s!]+)/.exec(text);
  if (wrongMc) {
    return {
      title: `${wrongMc[1]} passt nicht zu Minecraft ${wrongMc[3]}`,
      detail: `${wrongMc[1]} ist für Minecraft ${wrongMc[2]} gebaut, der Server läuft mit ${wrongMc[3]}.`,
      fix: `Lade die Version von ${wrongMc[1]} für ${wrongMc[3]} hoch oder nimm den Mod raus.`,
      mod: wrongMc[1]!,
    };
  }
  const wrongDep = /Mod '([^']+)' \([^)]*\) \S+ requires version ([^\n]*?) of '([^']+)' \([^)]*\), but only the wrong version is present: ([^\s!]+)/.exec(text);
  if (wrongDep) {
    return {
      title: `${wrongDep[1]} braucht eine andere Version von ${wrongDep[3]}`,
      detail: `${wrongDep[1]} will ${wrongDep[3]} ${wrongDep[2]}, da ist aber ${wrongDep[4]}.`,
      fix: `Aktualisiere ${wrongDep[3]} oder ${wrongDep[1]} unter Mods.`,
      mod: wrongDep[1]!,
    };
  }
  const clash = /Mod '([^']+)' \([^)]*\) \S+ is incompatible with (?:any version|version [^\n]*?) of (?:mod )?'([^']+)'/.exec(text);
  if (clash) {
    return { title: `${clash[1]} verträgt sich nicht mit ${clash[2]}`, detail: `Die beiden Mods laufen nicht zusammen.`, fix: `Nimm einen von beiden raus.`, mod: clash[1]! };
  }
  const dup = /Duplicate mod(?:s)? found|found duplicate mod[^\n]*?'?([a-z0-9_-]+)'?/i.exec(text);
  if (dup) {
    const id = /Mod ID '([^']+)'|duplicate mod[^\n]*?'([^']+)'/i.exec(text);
    const name = id?.[1] ?? id?.[2] ?? null;
    return { title: 'Ein Mod ist doppelt da', detail: name ? `${name} liegt zweimal im mods-Ordner.` : 'Ein Mod liegt zweimal im mods-Ordner.', fix: 'Lösch unter Mods die ältere Datei.', mod: name };
  }
  const java = /([A-Za-z0-9_.$/]+) has been compiled by a more recent version of the Java Runtime/.exec(text);
  if (java || /UnsupportedClassVersionError/.test(text)) {
    return { title: 'Ein Mod braucht ein neueres Java', detail: 'Mindestens ein Mod wurde für eine neuere Java-Version gebaut, als der Server hat.', fix: 'Nimm den zuletzt hinzugefügten Mod raus oder nimm eine ältere Version davon.', mod: null };
  }
  const mixin = /Mixin apply(?: for mod ([a-z0-9_-]+))? failed|from mod ([a-z0-9_-]+)\] .*(?:failed|InvalidMixin)/.exec(text);
  if (mixin && /Some of your mods|MixinApplyError|InvalidMixinException|Mixin apply/.test(text)) {
    const mod = mixin[1] ?? mixin[2] ?? null;
    return {
      title: mod ? `${mod} passt nicht zu dieser Version` : 'Ein Mod passt nicht zu dieser Version',
      detail: `${mod ?? 'Ein Mod'} konnte sich nicht in Minecraft einklinken. Meist ist er für eine andere Minecraft-Version.`,
      fix: mod ? `Aktualisiere ${mod} oder nimm ihn raus.` : 'Nimm den zuletzt hinzugefügten Mod raus.',
      mod,
    };
  }
  if (/Some of your mods are incompatible|Incompatible mods? found/i.test(text)) {
    return { title: 'Mods passen nicht zusammen', detail: 'Fabric hat beim Start Mods gefunden, die nicht zusammen oder nicht zu dieser Minecraft-Version passen.', fix: 'Schau in die Konsole: dort steht, welcher Mod was braucht.', mod: null };
  }
  const plugin = /Could not load '(?:plugins\/)?([^']+\.jar)'/.exec(text);
  if (plugin) {
    return { title: `Plugin ${plugin[1]} lädt nicht`, detail: 'Paper konnte das Plugin nicht laden. Der Server läuft ohne weiter.', fix: 'Nimm die Version des Plugins für diese Minecraft-Version.', mod: plugin[1]! };
  }
  return null;
}

const REPORT = /^crash-(\d{4})-(\d{2})-(\d{2})_(\d{2})\.(\d{2})\.(\d{2})-[a-z]+\.txt$/;

/** Absturzberichte, neueste zuerst. Nur echte Dateien mit dem Namensmuster des Servers. */
export async function listCrashReports(dataDir: string): Promise<{ name: string; mtime: number }[]> {
  const dir = path.join(dataDir, 'crash-reports');
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  const out: { name: string; mtime: number }[] = [];
  for (const name of names) {
    if (!REPORT.test(name)) continue;
    const st = await fs.lstat(path.join(dir, name)).catch(() => null);
    if (st?.isFile()) out.push({ name, mtime: st.mtimeMs });
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

/** Liest höchstens 512 KB, ohne einem Link zu folgen. */
export async function readCapped(file: string, fromEnd = false): Promise<string | null> {
  const st = await fs.lstat(file).catch(() => null);
  if (!st?.isFile()) return null;
  const h = await fs.open(file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)).catch(() => null);
  if (!h) return null;
  try {
    if (!(await h.stat()).isFile()) return null;
    const len = Math.min(st.size, MAX_READ);
    const buf = Buffer.alloc(len);
    await h.read(buf, 0, len, fromEnd ? Math.max(0, st.size - len) : 0);
    return buf.toString('utf8');
  } finally {
    await h.close();
  }
}
