import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../src/config.ts';

const dir = path.join(repoRoot, 'scripts', 'linux');
const scripts = fs.readdirSync(dir).filter((f) => f.endsWith('.sh'));
const hasBash = spawnSync('bash', ['--version']).status === 0;
const setup = fs.readFileSync(path.join(dir, 'setup-server.sh'), 'utf8');

describe('Linux-Skripte', () => {
  it.skipIf(!hasBash).each(scripts)('%s hat gültige bash-Syntax', (f) => {
    execFileSync('bash', ['-n', path.join(dir, f)]);
  });

  it('formatiert nie eine Platte und richtet kein sudo ohne Passwort ein', () => {
    expect(setup).not.toMatch(/\bmkfs|\bparted\b|\bfdisk\b|\bwipefs\b|NOPASSWD/);
  });

  it('macht Monitor und Firewall nur auf Wunsch', () => {
    expect(setup).toMatch(/^WITH_MONITOR=0$/m);
    expect(setup).toMatch(/^WITH_FIREWALL=0$/m);
  });

  it('kennt alle Schritte des Handbetriebs', () => {
    for (const step of ['grow_root', 'setup_ssh', 'setup_docker', 'setup_node', 'setup_tailscale', 'setup_mainframe', 'setup_hdd', 'setup_samba', 'setup_wol']) {
      expect(setup).toMatch(new RegExp(`^${step}\\(\\)`, 'm'));
    }
  });

  // Ohne NetBIOS findet Windows den Server unter „Netzwerk“ nur per WS-Discovery (wsdd).
  it('macht den Server im Windows-Explorer sichtbar, nur im Heimnetz und nur mit der Freigabe', () => {
    const samba = setup.slice(setup.indexOf('setup_samba() {'), setup.indexOf('\n}\n', setup.indexOf('setup_samba() {')));
    expect(samba).toMatch(/^\s+setup_wsdd$/m);
    expect(setup).toMatch(/^setup_wsdd\(\)/m);
    expect(setup).toMatch(/apt-get install -y -qq wsdd\b/);
    // An smbd gebunden: startet und stoppt mit der Freigabe-Schaltung in Mainframe.
    expect(setup).toMatch(/^BindsTo=smbd\.service$/m);
    expect(setup).toMatch(/^WantedBy=smbd\.service\b/m);
    // Nur die Heimnetz-Karte, nie Tailscale oder Docker; kein root.
    expect(setup).toMatch(/^ExecStart=\/usr\/bin\/wsdd .*-i \$iface$/m);
    expect(setup).toMatch(/^DynamicUser=yes$/m);
    // Firewall: WS-Discovery nur aus dem Heimnetz.
    expect(setup).toMatch(/ufw allow from "\$cidr" to any port 3702 proto udp/);
    expect(setup).toMatch(/ufw allow from "\$cidr" to any port 5357 proto tcp/);
    expect(setup).not.toMatch(/tailscale0 to any port (3702|5357)/);
  });

  it('schaltet SSH nur auf Schlüssel, wenn ein Schlüssel hinterlegt ist', () => {
    expect(setup).toMatch(/authorized_keys/);
    expect(setup).toMatch(/sshd -t/);
  });
});
