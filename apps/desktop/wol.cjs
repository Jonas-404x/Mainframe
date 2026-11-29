const dgram = require('node:dgram');
const net = require('node:net');

/** "aa:bb:cc:dd:ee:ff" oder "AA-BB-…" → 6 Bytes, sonst null. */
function parseMac(value) {
  if (typeof value !== 'string') return null;
  const m = /^([0-9a-f]{2})[:-]([0-9a-f]{2})[:-]([0-9a-f]{2})[:-]([0-9a-f]{2})[:-]([0-9a-f]{2})[:-]([0-9a-f]{2})$/i.exec(value.trim());
  return m ? Buffer.from(m.slice(1).map((h) => parseInt(h, 16))) : null;
}

/** Wake-on-LAN-Paket: 6 × 0xFF, dann 16 × die MAC. */
function magicPacket(mac) {
  return Buffer.concat([Buffer.alloc(6, 0xff), ...Array.from({ length: 16 }, () => mac)]);
}

/** Schickt das Weck-Signal an alle Adressen (Broadcast im Heimnetz und 255.255.255.255). */
async function sendWake(macText, addresses, port = 9) {
  const mac = parseMac(macText);
  if (!mac) throw new Error('Ungültige MAC-Adresse.');
  const packet = magicPacket(mac);
  const socket = dgram.createSocket('udp4');
  try {
    await new Promise((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(0, () => {
        socket.setBroadcast(true);
        resolve();
      });
    });
    // Nur echte IPv4-Adressen (kein DNS, kein leerer Wert, der auf localhost ginge). Jede Adresse
    // wird versucht; ein Fehler nur, wenn keine geklappt hat.
    const targets = addresses.filter((a) => net.isIPv4(a));
    let sent = 0;
    for (const address of targets) {
      try {
        await new Promise((resolve, reject) => socket.send(packet, port, address, (err) => (err ? reject(err) : resolve())));
        sent++;
      } catch {
        // nächstes Ziel
      }
    }
    if (sent === 0) throw new Error('Das Weck-Signal ließ sich an keine Adresse schicken.');
  } finally {
    socket.close();
  }
}

module.exports = { parseMac, magicPacket, sendWake };
