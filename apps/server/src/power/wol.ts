import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { MainframeError } from '../errors.ts';

/** Systemzugriffe für Wake-on-LAN und Strom. Die echte Version läuft auf dem Linux-Server als root. */
export interface PowerSystem {
  isServer(): boolean;
  /** Netzwerkkarte im Heimnetz (nicht Docker, nicht Tailscale). */
  lan(): { iface: string; ip: string; netmask: string; mac: string } | null;
  /** Ausgabe von `ethtool <iface>`, null wenn ethtool fehlt oder scheitert. */
  ethtool(iface: string): Promise<string | null>;
  run(cmd: string, args: string[]): Promise<void>;
}

/** Liest "Supports Wake-on" und "Wake-on" aus der ethtool-Ausgabe. g = Magic Packet. */
export function parseEthtoolWol(text: string): { supported: boolean; enabled: boolean } {
  const supports = /Supports Wake-on:\s*(\S+)/.exec(text)?.[1] ?? '';
  const current = /^\s*Wake-on:\s*(\S+)/m.exec(text)?.[1] ?? '';
  return { supported: supports.includes('g'), enabled: current.includes('g') };
}

/** Karte der Standard-Route aus /proc/net/route (Destination 00000000), wie im Setup-Skript. */
export function defaultRouteIface(table: string): string | null {
  for (const line of table.split('\n').slice(1)) {
    const [iface, dest] = line.trim().split(/\s+/);
    if (iface && dest === '00000000') return iface;
  }
  return null;
}

const toInt = (ip: string) => ip.split('.').reduce((n, part) => (n << 8) + Number(part), 0) >>> 0;
const toIp = (n: number) => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');

export function broadcastOf(ip: string, netmask: string): string {
  return toIp((toInt(ip) | (~toInt(netmask) >>> 0)) >>> 0);
}

const isTailscale = (ip: string) => {
  const [a, b] = ip.split('.').map(Number);
  return a === 100 && b! >= 64 && b! <= 127;
};

export function createRealPowerSystem(isServer: boolean): PowerSystem {
  return {
    isServer: () => isServer,
    lan() {
      let preferred: string | null = null;
      try {
        preferred = defaultRouteIface(fs.readFileSync('/proc/net/route', 'utf8'));
      } catch {
        // Kein Linux: dann die erste passende Karte.
      }
      const all = Object.entries(os.networkInterfaces());
      all.sort(([a], [b]) => Number(b === preferred) - Number(a === preferred));
      for (const [iface, list] of all) {
        if (/^(docker|br-|veth|tailscale|lo)/.test(iface)) continue;
        for (const a of list ?? []) {
          if (a.family === 'IPv4' && !a.internal && !isTailscale(a.address)) return { iface, ip: a.address, netmask: a.netmask, mac: a.mac };
        }
      }
      return null;
    },
    ethtool: (iface) =>
      new Promise((resolve) => {
        execFile('ethtool', [iface], { timeout: 5000 }, (err, stdout) => resolve(err ? null : String(stdout)));
      }),
    run: (cmd, args) =>
      new Promise((resolve, reject) => {
        execFile(cmd, args, { timeout: 30_000 }, (err) => (err ? reject(new MainframeError('power_failed', `${cmd} ist fehlgeschlagen.`, 500)) : resolve()));
      }),
  };
}
