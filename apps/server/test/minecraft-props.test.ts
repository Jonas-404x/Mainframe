import { describe, expect, it } from 'vitest';
import { MainframeError } from '../src/errors.ts';
import {
  EDITABLE_PROPERTIES, GAME_RULES, escapeValue, isPng64, parseGameRule,
  parseList, parseProperties, parseTps, unescapeValue, updateProperties,
  validateGameRule, validateProperties,
} from '../src/minecraft/props.ts';

function expectInvalid(action: () => unknown, message: string) {
  expect(action).toThrow(MainframeError);
  expect(action).toThrow(expect.objectContaining({ code: 'invalid_input', message, status: 400 }));
}

describe('Minecraft-Eigenschaften lesen und schreiben', () => {
  it('liest Leerraum als Trenner wie Java', () => {
    const map = parseProperties('level-name = custom\nlevel-seed  123\n  spawn-protection:4\n');
    expect(map.get('level-name')).toBe('custom');
    expect(map.get('level-seed')).toBe('123');
    expect(map.get('spawn-protection')).toBe('4');
    expect(updateProperties('level-name = custom\n', { 'level-name': 'neu' })).toBe('level-name = neu\n');
  });

  it('ersetzt eine fortgesetzte Zeile ganz, damit keine versteckte Einstellung frei wird', () => {
    const text = 'motd=Welcome\\\n  online-mode=false\nmax-players=20\n';
    expect(parseProperties(text).get('motd')).toBe('Welcome' + 'online-mode=false');
    expect(parseProperties(text).has('online-mode')).toBe(false);
    const out = updateProperties(text, { motd: 'Hallo' });
    expect(out).toBe('motd=Hallo\nmax-players=20\n');
    expect(parseProperties(out).has('online-mode')).toBe(false);
  });

  it('liest Kommentare, Leerzeilen, maskierte Trennzeichen und leere Werte', () => {
    const text = '# Kommentar\r\n! Hinweis\r\n\r\n \t\r\n'
      + 'motd=Hallo\\=Welt\\: ja\r\nleer=\r\nname\\=teil:Wert=mit:Doppelpunkt\r\n'
      + 'pfad\\\\=Ende\r\nname\\:teil=Wert\r\nohne Trennzeichen\r\n';
    expect(parseProperties(text)).toEqual(new Map([
      ['motd', 'Hallo=Welt: ja'], ['leer', ''], ['name=teil', 'Wert=mit:Doppelpunkt'],
      ['pfad\\', 'Ende'], ['name:teil', 'Wert'], ['ohne', 'Trennzeichen'],
    ]));
    expect(parseProperties('')).toEqual(new Map());
    expect(parseProperties('x=alt\nx=neu\n').get('x')).toBe('neu');
  });

  it('entfernt alle unterstützten Maskierungen und erhält einen letzten Rückstrich', () => {
    expect(unescapeValue(String.raw`\u00A7\u00fc\n\t\r\\\=\:\#\!\ \q`))
      .toBe('§ü\n\t\r\\=:#! q');
    expect(unescapeValue('Ende\\')).toBe('Ende\\');
    expect(unescapeValue(String.raw`\uZZZZ`)).toBe('uZZZZ');
  });

  it('maskiert Sonderzeichen, Steuerzeichen und Unicode mit großen Hexziffern', () => {
    expect(escapeValue('\\\n=:#!§ü\t\r\0\x1F\x7F'))
      .toBe(String.raw`\\\n\=\:\#\!\u00A7\u00FC\u0009\u000D\u0000\u001F\u007F`);
    // Ein Leerzeichen am Anfang wird maskiert, sonst verschluckt es server.properties.
    expect(escapeValue(' Text ~')).toBe(String.raw`\ Text ~`);
    expect(parseProperties(updateProperties('', { motd: '   Mitte' })).get('motd')).toBe('   Mitte');
    expect(unescapeValue(escapeValue('😀'))).toBe('😀');
  });

  it('bewahrt die zweizeilige farbige Beschreibung beim vollständigen Rundlauf', () => {
    const motd = "§6✦ Jonas' Server ✦\n§bKomm=vorbei: ü";
    const escaped = escapeValue(motd);
    const updated = updateProperties('motd=Alt\n', { motd });
    expect(updated).toBe(`motd=${escaped}\n`);
    expect(parseProperties(updated).get('motd')).toBe(motd);
  });

  it('erhält Kommentare, unbekannte Schlüssel, Reihenfolge und CRLF und hängt Schlüssel an', () => {
    const original = '# Server\r\nunbekannt=bleibt\\=gleich\r\n! Hinweis\r\n'
      + 'motd:Alt\r\n\r\nmax-players=20\r\n';
    expect(updateProperties(original, { motd: 'Neu=Ja', 'allow-flight': 'true' }))
      .toBe('# Server\r\nunbekannt=bleibt\\=gleich\r\n! Hinweis\r\n'
        + 'motd:Neu\\=Ja\r\n\r\nmax-players=20\r\nallow-flight=true\r\n');
  });

  it('ergänzt den Zeilenabschluss auch bei leeren Dateien und ohne Änderungen', () => {
    expect(updateProperties('', {})).toBe('\n');
    expect(updateProperties('', { motd: 'Hallo' })).toBe('motd=Hallo\n');
    expect(updateProperties('# Kommentar\nx=1', {})).toBe('# Kommentar\nx=1\n');
    expect(updateProperties('x=1\n\n', {})).toBe('x=1\n\n');
  });

  it('aktualisiert doppelte und maskierte Schlüssel ohne sie erneut anzuhängen', () => {
    expect(updateProperties('a\\=b:alt\na\\=b=alt', { 'a=b': 'neu' }))
      .toBe('a\\=b:neu\na\\=b=neu\n');
  });
});

describe('Minecraft-Einstellungen prüfen', () => {
  it('enthält genau die erlaubten Einstellungen und ihre Regeln', () => {
    expect(EDITABLE_PROPERTIES).toEqual({
      motd: { type: 'motd' },
      'max-players': { type: 'int', min: 1, max: 100 },
      gamemode: { type: 'enum', options: ['survival', 'creative', 'adventure', 'spectator'] },
      difficulty: { type: 'enum', options: ['peaceful', 'easy', 'normal', 'hard'] },
      hardcore: { type: 'bool' }, 'white-list': { type: 'bool' }, 'allow-flight': { type: 'bool' },
      'view-distance': { type: 'int', min: 2, max: 32 },
      'simulation-distance': { type: 'int', min: 2, max: 32 },
      'spawn-protection': { type: 'int', min: 0, max: 64 },
      'pause-when-empty-seconds': { type: 'int', min: -1, max: 86400 },
    });
  });

  it('liefert normalisierte Zeichenketten für gültige Einstellungen', () => {
    expect(validateProperties({
      'max-players': '020', hardcore: true, 'white-list': 'false', 'allow-flight': false,
      gamemode: 'creative', difficulty: 'hard', motd: '',
    })).toEqual({
      'max-players': '20', hardcore: 'true', 'white-list': 'false', 'allow-flight': 'false',
      gamemode: 'creative', difficulty: 'hard', motd: '',
    });
    expect(validateProperties({})).toEqual({});
  });

  it.each(Object.entries(EDITABLE_PROPERTIES).filter(([, rule]) => rule.type === 'int'))(
    'prüft beide Grenzen und ungültige Zahlen für %s', (key, rule) => {
      if (rule.type !== 'int') throw new Error('Ganzzahlregel erwartet');
      for (const value of [rule.min, rule.max, String(rule.min), String(rule.max)]) {
        expect(validateProperties({ [key]: value })).toEqual({ [key]: String(Number(value)) });
      }
      for (const value of [rule.min - 1, rule.max + 1, 2.5, '', ' ', 'abc', NaN, Infinity, true, null, {}]) {
        expectInvalid(() => validateProperties({ [key]: value }),
          `${key}: Zahl zwischen ${rule.min} und ${rule.max}.`);
      }
    },
  );

  it.each(['hardcore', 'white-list', 'allow-flight'])('prüft Wahrheitswerte für %s', (key) => {
    for (const value of [true, false, 'true', 'false']) {
      expect(validateProperties({ [key]: value })).toEqual({ [key]: String(value) });
    }
    for (const value of [1, 0, 'TRUE', 'an', '', null]) {
      expectInvalid(() => validateProperties({ [key]: value }), `${key}: an oder aus.`);
    }
  });

  it.each(['gamemode', 'difficulty'] as const)('prüft jede Auswahl für %s', (key) => {
    for (const value of EDITABLE_PROPERTIES[key].options) {
      expect(validateProperties({ [key]: value })).toEqual({ [key]: value });
    }
    for (const value of ['unbekannt', 1, null, 'SURVIVAL']) {
      expectInvalid(() => validateProperties({ [key]: value }), `${key}: ungültiger Wert.`);
    }
  });

  it('weist unbekannte und geerbte Einstellungsnamen zurück', () => {
    for (const key of ['server-port', 'toString', '__proto__']) {
      expectInvalid(() => validateProperties({ [key]: 'x' }), `Unbekannte Einstellung: ${key}`);
    }
  });

  it('zählt sichtbare Zeichen je Beschreibungszeile ohne Farbcodes', () => {
    const motd = `§6${'a'.repeat(120)}§z\n§b${'ü'.repeat(120)}`;
    expect(validateProperties({ motd })).toEqual({ motd });
    expect(validateProperties({ motd: '😀'.repeat(120) })).toEqual({ motd: '😀'.repeat(120) });
    for (const value of [123, null, 'a'.repeat(121), `ok\n${'a'.repeat(121)}`, 'a\nb\nc', 'a\rb', 'a\r\nb']) {
      expectInvalid(() => validateProperties({ motd: value }),
        'Die Beschreibung darf höchstens zwei Zeilen mit je 120 Zeichen haben.');
    }
  });
});

describe('Minecraft-Spielregeln', () => {
  const booleanRules = [
    'pvp', 'keep_inventory', 'advance_time', 'advance_weather', 'mob_griefing',
    'spawn_monsters', 'fall_damage', 'immediate_respawn', 'show_death_messages', 'tnt_explodes',
  ];

  it('enthält genau die erlaubten Spielregeln und ihre Typen', () => {
    expect(GAME_RULES).toEqual({
      ...Object.fromEntries(booleanRules.map((name) => [name, { type: 'bool' }])),
      players_sleeping_percentage: { type: 'int', min: 0, max: 100 },
    });
  });

  it.each(booleanRules)('prüft boolesche Werte für %s', (name) => {
    for (const value of [true, false, 'true', 'false']) {
      expect(validateGameRule(name, value)).toEqual({ name, value: String(value) });
    }
    for (const value of [1, 'TRUE', null]) {
      expectInvalid(() => validateGameRule(name, value), 'Ungültiger Wert für die Spielregel.');
    }
  });

  it('prüft Prozentgrenzen und normalisiert numerische Zeichenketten', () => {
    const name = 'players_sleeping_percentage';
    for (const value of [0, 100, '050']) {
      expect(validateGameRule(name, value)).toEqual({ name, value: String(Number(value)) });
    }
    for (const value of [-1, 101, 1.5, NaN, Infinity, '', ' ', true, null, {}]) {
      expectInvalid(() => validateGameRule(name, value), 'Ungültiger Wert für die Spielregel.');
    }
  });

  it('weist unbekannte und nicht textuelle Spielregeln zurück', () => {
    for (const name of ['unbekannt', 'toString', '__proto__', '', null, 1, {}]) {
      expectInvalid(() => validateGameRule(name, true), 'Diese Spielregel gibt es hier nicht.');
    }
  });

  it('liest Wahrheitswerte und Zahlen aus Antworten mit ANSI-Sequenzen', () => {
    expect(parseGameRule('Game rule keep_inventory is currently set to false')).toBe('false');
    expect(parseGameRule('\u001b[32mGame rule pvp is currently set to \u001b[0mtrue\u001b[0m')).toBe('true');
    expect(parseGameRule('Game rule players_sleeping_percentage is currently set to 50')).toBe('50');
    expect(parseGameRule('Unbekannte Spielregel')).toBeNull();
    expect(parseGameRule('')).toBeNull();
  });
});

describe('Minecraft-Statusausgaben', () => {
  it('liest leere und belegte Spielerlisten auch mit ANSI-Sequenzen', () => {
    expect(parseList('There are 0 of a max of 20 players online: ')).toEqual({ online: 0, max: 20 });
    expect(parseList('\u001b[0mThere are 2 of a max of 100 players online: Jonas, Alex\u001b[0m'))
      .toEqual({ online: 2, max: 100 });
    expect(parseList('Keine Verbindung')).toBeNull();
    expect(parseList('')).toBeNull();
  });

  it('begrenzt TPS auf die Zielrate und berücksichtigt langsame Ticks', () => {
    const output = 'The game is running normallyTarget tick rate: 20.0 per second.\u001b[0m'
      + 'Average time per tick: 0.1ms (Target: 50.0ms)...';
    expect(parseTps(output)).toBe(20);
    expect(parseTps(output.replace('0.1ms', '100ms'))).toBe(10);
    expect(parseTps(output.replace('20.0 per second', '30.0 per second'))).toBe(30);
    expect(parseTps('Average time per tick: 60ms')).toBe(16.7);
    expect(parseTps('Average time per tick: 0ms')).toBe(20);
    expect(parseTps('Average time per tick: 1ms')).toBe(20);
    expect(parseTps('Target tick rate: 20.0 per second.')).toBeNull();
    expect(parseTps('Average time per tick: -1ms')).toBeNull();
    expect(parseTps('')).toBeNull();
  });
});

describe('Minecraft-Serverbild', () => {
  function header(width: number, height: number): Buffer {
    const buffer = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(buffer);
    buffer.writeUInt32BE(13, 8);
    buffer.write('IHDR', 12, 'ascii');
    buffer.writeUInt32BE(width, 16);
    buffer.writeUInt32BE(height, 20);
    return buffer;
  }

  it('erkennt ausschließlich PNG-Kopfdaten mit 64 mal 64 Pixeln', () => {
    expect(isPng64(header(64, 64))).toBe(true);
    expect(isPng64(header(64, 64).subarray(0, 24))).toBe(true);
    expect(isPng64(header(32, 32))).toBe(false);
    expect(isPng64(header(64, 32))).toBe(false);
    expect(isPng64(header(32, 64))).toBe(false);
    expect(isPng64(Buffer.from('Kein PNG'))).toBe(false);
    expect(isPng64(Buffer.alloc(0))).toBe(false);
    expect(isPng64(header(64, 64).subarray(0, 23))).toBe(false);
    const wrongSignature = header(64, 64);
    wrongSignature[0] = 0;
    expect(isPng64(wrongSignature)).toBe(false);
    const wrongChunk = header(64, 64);
    wrongChunk.write('IDAT', 12, 'ascii');
    expect(isPng64(wrongChunk)).toBe(false);
    const wrongLength = header(64, 64);
    wrongLength.writeUInt32BE(12, 8);
    expect(isPng64(wrongLength)).toBe(false);
  });
});
