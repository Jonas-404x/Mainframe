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

  it('schaltet SSH nur auf Schlüssel, wenn ein Schlüssel hinterlegt ist', () => {
    expect(setup).toMatch(/authorized_keys/);
    expect(setup).toMatch(/sshd -t/);
  });
});
