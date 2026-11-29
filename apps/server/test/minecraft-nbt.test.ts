import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { playerVitals, readNbt } from '../src/minecraft/nbt.ts';

// Kleine Schreibhelfer, unabhaengig vom Leser.
function scalar(type: number, value: number | bigint): Buffer {
  const out = Buffer.alloc([0, 1, 2, 4, 8, 4, 8][type]);
  switch (type) {
    case 1: out.writeInt8(value as number); break;
    case 2: out.writeInt16BE(value as number); break;
    case 3: out.writeInt32BE(value as number); break;
    case 4: out.writeBigInt64BE(value as bigint); break;
    case 5: out.writeFloatBE(value as number); break;
    case 6: out.writeDoubleBE(value as number); break;
    default: throw new Error('Ungueltiger Test-Typ.');
  }
  return out;
}

function text(value: string): Buffer {
  const bytes = Buffer.from(value, 'utf8');
  const size = Buffer.alloc(2);
  size.writeUInt16BE(bytes.length);
  return Buffer.concat([size, bytes]);
}

function tag(type: number, name: string, payload: Buffer): Buffer {
  return Buffer.concat([Buffer.from([type]), text(name), payload]);
}

function compound(...tags: Buffer[]): Buffer {
  return Buffer.concat([...tags, Buffer.from([0])]);
}

function root(...tags: Buffer[]): Buffer {
  return tag(10, '', compound(...tags));
}

function sequence(...values: Buffer[]): Buffer {
  return Buffer.concat([scalar(3, values.length), ...values]);
}

function list(type: number, ...values: Buffer[]): Buffer {
  return Buffer.concat([Buffer.from([type]), sequence(...values)]);
}

describe('Minecraft-NBT', () => {
  it('liest alle Tag-Typen mit Vorzeichen und Big-Endian-Reihenfolge', () => {
    const data = tag(10, 'Spieler', compound(
      tag(1, 'byte', scalar(1, -128)),
      tag(2, 'short', scalar(2, -12345)),
      tag(3, 'int', scalar(3, 0x12345678)),
      tag(4, 'long', scalar(4, -9_007_199_254_740_993n)),
      tag(5, 'float', scalar(5, 12.5)),
      tag(6, 'double', scalar(6, -123.456789)),
      tag(7, 'bytes', sequence(scalar(1, -128), scalar(1, 0), scalar(1, 127))),
      tag(8, 'string', text('Gruesse \u00fc \u{1f600}')),
      tag(9, 'list', list(2, scalar(2, -1), scalar(2, 256))),
      tag(10, 'compound', compound(tag(8, 'name', text('Alex')))),
      tag(11, 'ints', sequence(scalar(3, -2147483648), scalar(3, 2147483647))),
      tag(12, 'longs', sequence(scalar(4, -(2n ** 63n)), scalar(4, 2n ** 63n - 1n))),
    ));
    const result = readNbt(data);
    expect(result).toEqual({
      byte: -128, short: -12345, int: 0x12345678, long: -9_007_199_254_740_993n,
      float: 12.5, double: -123.456789, bytes: [-128, 0, 127], string: 'Gruesse \u00fc \u{1f600}',
      list: [-1, 256], compound: { name: 'Alex' }, ints: [-2147483648, 2147483647],
      longs: [-(2n ** 63n), 2n ** 63n - 1n],
    });
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(result.compound)).toBe(Object.prototype);
  });

  it('liest leere Arrays, TAG_End-Listen und verschachtelte Listen', () => {
    expect(readNbt(root(
      tag(7, 'bytes', sequence()), tag(11, 'ints', sequence()), tag(12, 'longs', sequence()),
      tag(9, 'empty', list(0)), tag(9, 'strings', list(8, text(''), text('abc'))),
      tag(9, 'nested', list(9, list(3, scalar(3, 42)))),
      tag(9, 'compounds', list(10, compound(), compound(tag(1, 'x', scalar(1, 1))))),
    ))).toEqual({
      bytes: [], ints: [], longs: [], empty: [], strings: ['', 'abc'],
      nested: [[42]], compounds: [{}, { x: 1 }],
    });
    expect(readNbt(root())).toEqual({});
  });

  it('ignoriert gefaehrliche Schluessel auch in Unterobjekten', () => {
    const unsafe = compound(
      tag(10, '__proto__', compound(tag(1, 'polluted', scalar(1, 1)))),
      tag(8, 'constructor', text('ignorieren')), tag(8, 'prototype', text('ignorieren')),
      tag(8, 'toString', text('erlaubt')), tag(1, 'safe', scalar(1, 7)),
    );
    const result = readNbt(tag(10, '', compound(tag(10, 'child', unsafe),
      tag(10, '__proto__', unsafe), tag(10, 'constructor', unsafe), tag(10, 'prototype', unsafe),
    )));
    expect(Object.keys(result)).toEqual(['child']);
    expect(result.child).toEqual({ toString: 'erlaubt', safe: 7 });
    expect(Object.getPrototypeOf(result.child)).toBe(Object.prototype);
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });

  it('liest gzip und begrenzt entpackte Daten auf 16 MiB', () => {
    expect(readNbt(gzipSync(root(tag(3, 'value', scalar(3, 42)))))).toEqual({ value: 42 });
    expect(() => readNbt(Buffer.from([0x1f, 0x8b, 0]))).toThrow(Error);
    const tooLarge = gzipSync(Buffer.alloc(16 * 1024 * 1024 + 1));
    expect(() => readNbt(tooLarge)).toThrow(Error);
  });

  it('weist jede abgeschnittene Variante einer Datei zurueck', () => {
    const data = root(
      ...[1, 2, 3, 5, 6].map((type) => tag(type, `n${type}`, scalar(type, 1))),
      tag(4, 'long', scalar(4, 1n)), tag(8, 'text', text('Hallo')),
      tag(7, 'bytes', sequence(scalar(1, 1))), tag(11, 'ints', sequence(scalar(3, 1))),
      tag(12, 'longs', sequence(scalar(4, 1n))),
      tag(9, 'list', list(10, compound(tag(8, 'name', text('Steve'))))),
    );
    for (let end = 0; end < data.length; end++) {
      expect(() => readNbt(data.subarray(0, end)), `Laenge ${end}`).toThrow(Error);
    }
  });

  it('begrenzt die Tiefe fuer Compounds und Listen auf 64', () => {
    const nested = (depth: number, lists: boolean): Buffer => {
      let value = compound();
      let type = 10;
      for (let i = 1; i < depth; i++) {
        value = lists ? list(type, value) : compound(tag(type, 'child', value));
        type = lists ? 9 : 10;
      }
      return root(tag(type, 'nested', value));
    };
    for (const lists of [false, true]) {
      expect(() => readNbt(nested(64, lists))).not.toThrow();
      expect(() => readNbt(nested(65, lists))).toThrow(/Tiefe/);
    }
  });

  it.each([7, 9, 11, 12])('prueft Laengen fuer Typ %i vor einer Allokation', (type) => {
    for (const size of [-1, 1_000_001, 0x7fffffff, 1_000_000]) {
      const header = type === 9
        ? Buffer.concat([Buffer.from([1]), scalar(3, size)]) : scalar(3, size);
      expect(() => readNbt(root(tag(type, 'huge', header)))).toThrow(/Laenge/);
    }
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])(
    'prueft die verbleibenden Bytes fuer Listenelementtyp %i', (type) => {
      const header = Buffer.concat([Buffer.from([type]), scalar(3, 1000)]);
      expect(() => readNbt(root(tag(9, 'list', header)))).toThrow(/Laenge/);
    },
  );

  it('erlaubt genau eine Million ByteArray-Eintraege', () => {
    const data = Buffer.concat([scalar(3, 1_000_000), Buffer.alloc(1_000_000, 0xff)]);
    const result = readNbt(root(tag(7, 'bytes', data))).bytes as number[];
    expect(result.length).toBe(1_000_000);
    expect(result[999_999]).toBe(-1);
  });

  it('weist falsche Wurzeln, unbekannte Typen und ungueltige End-Tags zurueck', () => {
    for (const data of [
      tag(8, '', text('keine Wurzel')), Buffer.from([10, 0]),
      root(tag(13, 'unknown', Buffer.alloc(0))),
      root(tag(9, 'unknown', list(255))), root(tag(9, 'end', list(0, Buffer.from([0])))),
      Buffer.concat([root(), Buffer.from([0])]),
    ]) expect(() => readNbt(data)).toThrow(Error);
  });
});

describe('Spielerwerte', () => {
  it('liest eine realistische komprimierte Spielerdatei', () => {
    const data = root(
      tag(3, 'DataVersion', scalar(3, 4189)), tag(5, 'Health', scalar(5, 18.5)),
      tag(3, 'foodLevel', scalar(3, 17)), tag(5, 'foodSaturationLevel', scalar(5, 3.25)),
      tag(3, 'XpLevel', scalar(3, 24)), tag(5, 'XpP', scalar(5, 0.75)),
      tag(3, 'playerGameType', scalar(3, 0)), tag(8, 'Dimension', text('minecraft:overworld')),
      tag(9, 'Pos', list(6, scalar(6, 12.5), scalar(6, 64), scalar(6, -123.25))),
      tag(9, 'Inventory', list(10, compound(
        tag(1, 'Slot', scalar(1, 0)), tag(8, 'id', text('minecraft:diamond_sword')),
        tag(3, 'count', scalar(3, 1)),
      ))),
      tag(10, 'abilities', compound(tag(1, 'flying', scalar(1, 0)))),
    );
    expect(playerVitals(readNbt(gzipSync(data)))).toEqual({
      health: 18.5, food: 17, saturation: 3.25, xpLevel: 24, xpProgress: 0.75,
      gameMode: 'survival', dimension: 'minecraft:overworld',
    });
  });

  it.each(['survival', 'creative', 'adventure', 'spectator'] as const)(
    'ordnet Spielmodus %s zu', (mode) => {
      const index = ['survival', 'creative', 'adventure', 'spectator'].indexOf(mode);
      expect(playerVitals({ playerGameType: index }).gameMode).toBe(mode);
    },
  );

  it('liefert null fuer fehlende, geerbte oder falsch typisierte Werte', () => {
    const empty = {
      health: null, food: null, saturation: null, xpLevel: null, xpProgress: null,
      gameMode: null, dimension: null,
    };
    expect(playerVitals({})).toEqual(empty);
    expect(playerVitals({
      Health: '20', foodLevel: 20n, foodSaturationLevel: false, XpLevel: [], XpP: {},
      playerGameType: '0', Dimension: 0,
    })).toEqual(empty);
    expect(playerVitals(Object.create({ Health: 20, playerGameType: 1, Dimension: 'minecraft:the_end' })))
      .toEqual(empty);
    for (const value of [NaN, Infinity, -Infinity]) {
      expect(playerVitals({ Health: value, foodLevel: value, foodSaturationLevel: value,
        XpLevel: value, XpP: value, playerGameType: value })).toEqual(empty);
    }
    for (const value of [-1, 4, 0.5, 'survival', null, 1n]) {
      expect(playerVitals({ playerGameType: value }).gameMode).toBeNull();
    }
    expect(playerVitals({ Health: 0, foodLevel: 0, foodSaturationLevel: 0, XpLevel: 0, XpP: 0 }))
      .toEqual({ ...empty, health: 0, food: 0, saturation: 0, xpLevel: 0, xpProgress: 0 });
  });
});

describe('NBT-Grenzen', () => {
  it('bricht bei zu vielen Einträgen ab, statt den Speicher zu füllen', () => {
    // Liste mit 300 000 leeren Compounds: klein gepackt, aber zu viele Einträge.
    const count = Buffer.alloc(4);
    count.writeInt32BE(300_000);
    const list = Buffer.concat([Buffer.from([10]), count, Buffer.alloc(300_000)]);
    const root = Buffer.concat([Buffer.from([10]), text(''), Buffer.from([9]), text('L'), list, Buffer.from([0])]);
    expect(() => readNbt(gzipSync(root))).toThrow(/Zu viele/);
  });
});
