import { gunzipSync } from 'node:zlib';

const MAX_LENGTH = 1_000_000;
const MAX_DEPTH = 64;
// Gesamtbudget gegen Speicherbomben, gemessen in Tags (je etwa ein kleines Objekt): eine echte
// Spielerdatei hat ein paar Tausend. Zahlen in Arrays kosten nur einen Bruchteil davon.
const MAX_NODES = 200_000;
// Kleinste Nutzlast je Tag, ohne Namen.
const MIN_BYTES = [0, 1, 2, 4, 8, 4, 8, 4, 2, 5, 1, 4, 4];

export function readNbt(buf: Buffer): Record<string, unknown> {
  const data = buf[0] === 0x1f && buf[1] === 0x8b
    ? gunzipSync(buf, { maxOutputLength: 16 * 1024 * 1024 })
    : buf;
  let offset = 0;
  let nodes = 0;
  function count(n: number): void {
    nodes += n;
    if (nodes > MAX_NODES) throw new Error('NBT: Zu viele Eintraege.');
  }

  function take(size: number): number {
    if (size > data.length - offset) throw new Error('NBT: Abgeschnittene Daten.');
    const start = offset;
    offset += size;
    return start;
  }

  function byte(): number {
    return data.readUInt8(take(1));
  }

  function string(): string {
    const size = data.readUInt16BE(take(2));
    const start = take(size);
    return data.toString('utf8', start, start + size);
  }

  function tagType(type: number): void {
    if (type < 0 || type > 12) throw new Error('NBT: Unbekannter Tag-Typ.');
  }

  function length(minBytes: number): number {
    const size = data.readInt32BE(take(4));
    if (size < 0 || size > MAX_LENGTH || size > Math.floor((data.length - offset) / minBytes)) {
      throw new Error('NBT: Ungueltige Laenge.');
    }
    return size;
  }

  function payload(type: number, depth: number): unknown {
    if (depth > MAX_DEPTH) throw new Error('NBT: Maximale Tiefe ueberschritten.');
    tagType(type);
    count(1);
    switch (type) {
      case 1: return data.readInt8(take(1));
      case 2: return data.readInt16BE(take(2));
      case 3: return data.readInt32BE(take(4));
      case 4: return data.readBigInt64BE(take(8));
      case 5: return data.readFloatBE(take(4));
      case 6: return data.readDoubleBE(take(8));
      case 7:
      case 11:
      case 12: {
        const width = type === 7 ? 1 : type === 11 ? 4 : 8;
        const size = length(width);
        // Zahl im Array ~8 Byte, BigInt ~32 Byte, ein Tag-Objekt ~64 Byte.
        count(Math.ceil(size / (type === 12 ? 2 : 8)));
        if (type === 12) {
          const values: bigint[] = [];
          for (let i = 0; i < size; i++) values.push(data.readBigInt64BE(take(8)));
          return values;
        }
        const values: number[] = [];
        for (let i = 0; i < size; i++) {
          values.push(type === 7 ? data.readInt8(take(1)) : data.readInt32BE(take(4)));
        }
        return values;
      }
      case 8: return string();
      case 9: {
        const elementType = byte();
        tagType(elementType);
        const size = length(Math.max(1, MIN_BYTES[elementType]));
        if (elementType === 0 && size !== 0) throw new Error('NBT: TAG_End in nichtleerer Liste.');
        const values: unknown[] = [];
        for (let i = 0; i < size; i++) values.push(payload(elementType, depth + 1));
        return values;
      }
      case 10: {
        const result: Record<string, unknown> = {};
        for (;;) {
          const childType = byte();
          if (childType === 0) return result;
          tagType(childType);
          const name = string();
          const value = payload(childType, depth + 1);
          if (name !== '__proto__' && name !== 'constructor' && name !== 'prototype') {
            result[name] = value;
          }
        }
      }
      default: throw new Error('NBT: Unerwarteter TAG_End.');
    }
  }

  if (byte() !== 10) throw new Error('NBT: Wurzel muss ein TAG_Compound sein.');
  string();
  // Die Wurzel liegt auf Tiefe null.
  const root = payload(10, 0) as Record<string, unknown>;
  if (offset !== data.length) throw new Error('NBT: Daten nach der Wurzel.');
  return root;
}

export function playerVitals(root: Record<string, unknown>): {
  health: number | null;
  food: number | null;
  saturation: number | null;
  xpLevel: number | null;
  xpProgress: number | null;
  gameMode: 'survival' | 'creative' | 'adventure' | 'spectator' | null;
  dimension: string | null;
} {
  const own = (key: string): unknown => Object.hasOwn(root, key) ? root[key] : undefined;
  const number = (key: string): number | null => {
    const value = own(key);
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  };
  const modes = ['survival', 'creative', 'adventure', 'spectator'] as const;
  const mode = number('playerGameType');
  const dimension = own('Dimension');
  return {
    health: number('Health'),
    food: number('foodLevel'),
    saturation: number('foodSaturationLevel'),
    xpLevel: number('XpLevel'),
    xpProgress: number('XpP'),
    gameMode: mode !== null && Number.isInteger(mode) && mode >= 0 && mode <= 3 ? modes[mode] : null,
    dimension: typeof dimension === 'string' ? dimension : null,
  };
}
