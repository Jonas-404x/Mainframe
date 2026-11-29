import { execFile } from 'node:child_process';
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
      for (const [iface, list] of Object.entries(os.networkInterfaces())) {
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
