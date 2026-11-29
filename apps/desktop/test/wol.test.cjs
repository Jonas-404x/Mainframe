const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const { magicPacket, parseMac, sendWake } = require('../wol.cjs');

test('parseMac liest gängige Schreibweisen', () => {
  assert.deepEqual(parseMac('aa:bb:cc:dd:ee:ff'), Buffer.from([0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]));
  assert.deepEqual(parseMac('AA-BB-CC-DD-EE-FF'), Buffer.from([0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]));
  for (const bad of ['nope', 'aa:bb:cc:dd:ee', 'zz:bb:cc:dd:ee:ff', '', null, 42]) assert.equal(parseMac(bad), null);
});

test('magicPacket: 6 × 0xFF, dann 16 × die MAC', () => {
  const mac = parseMac('aa:bb:cc:dd:ee:ff');
  const p = magicPacket(mac);
  assert.equal(p.length, 102);
  assert.deepEqual(p.subarray(0, 6), Buffer.alloc(6, 0xff));
  for (let i = 0; i < 16; i++) assert.deepEqual(p.subarray(6 + i * 6, 12 + i * 6), mac);
});

test('sendWake schickt das Paket per UDP', async () => {
  const server = dgram.createSocket('udp4');
  await new Promise((r) => server.bind(0, '127.0.0.1', r));
  const got = new Promise((r) => server.once('message', r));
  await sendWake('aa:bb:cc:dd:ee:ff', ['127.0.0.1'], server.address().port);
  const msg = await got;
  server.close();
  assert.equal(msg.length, 102);
});

test('sendWake lehnt eine ungültige MAC ab', async () => {
  await assert.rejects(() => sendWake('kaputt', ['127.0.0.1'], 9));
});

test('sendWake überspringt ungültige Ziele und versucht die übrigen', async () => {
  const server = dgram.createSocket('udp4');
  await new Promise((r) => server.bind(0, '127.0.0.1', r));
  const got = new Promise((r) => server.once('message', r));
  await sendWake('aa:bb:cc:dd:ee:ff', ['', 'kein-host', '999.1.1.1', '127.0.0.1'], server.address().port);
  assert.equal((await got).length, 102);
  server.close();
});

test('sendWake ohne gültiges Ziel schlägt fehl', async () => {
  await assert.rejects(() => sendWake('aa:bb:cc:dd:ee:ff', ['', 'kein-host'], 9));
});
