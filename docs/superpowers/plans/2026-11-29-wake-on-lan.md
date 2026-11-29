# Wake-on-LAN, restart and shutdown Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Wake the server from the Windows app / a PC script, restart and shut it down from Mainframe.

**Spec:** `docs/superpowers/specs/2026-11-28-server-move-design.md`, section 3.

## Global Constraints

- UI German, docs/commits English. No real MACs or IPs in the repo (examples `aa:bb:cc:dd:ee:ff`, `192.168.1.x`).
- Power actions: admin password + 2FA if on, rate limit 5/min, only on the Linux server (else 409 `not_server`).
- Commands via `execFile`, fixed arguments.

## Review Focus

- `ethtool` missing or failing → `wol: null`-like status, no 500.
- Power action on Windows dev → 409, never runs `systemctl`.
- Desktop: tray item disabled until a MAC is stored; invalid stored MAC never sends.
- Desktop: power info fetch fails (logged out, offline) → stored MAC kept.

---

### Task 1: Server power module

**Files:** Create `apps/server/src/power/wol.ts`, `apps/server/src/power/routes.ts`; modify `apps/server/src/app.ts` (`AppDeps.power?: PowerSystem`), `packages/shared/src/types.ts` (`PowerInfo`). Test `apps/server/test/power.test.ts`.

**Interfaces:**
- `parseEthtoolWol(text: string): { supported: boolean; enabled: boolean }` – supported = "Supports Wake-on:" contains `g`; enabled = "Wake-on:" line (not "Supports") contains `g`.
- `broadcastOf(ip: string, netmask: string): string`
- `interface PowerSystem { isServer(): boolean; lan(): { iface: string; ip: string; netmask: string; mac: string } | null; ethtool(iface: string): Promise<string | null>; run(cmd: string, args: string[]): Promise<void> }`, `createRealPowerSystem(config)`.
- `PowerInfo = { available: boolean; wol: { iface: string; mac: string; broadcast: string; supported: boolean; enabled: boolean } | null }`
- `registerPowerRoutes(app, { power: PowerSystem; db; events; delayMs?: number })`: `GET /api/system/power`, `POST /api/system/power`.

- [ ] Tests: parse `Supports Wake-on: pumbg` + `Wake-on: d` → `{supported:true, enabled:false}`; `Wake-on: g` → enabled; no lines → both false. `broadcastOf('192.168.1.23','255.255.255.0')` → `192.168.1.255`. Routes: GET without login 401; GET returns mac/broadcast; ethtool null → `supported:false, enabled:false`; POST wrong password → no run; POST ok reboot → 202 and after delay `run('systemctl',['reboot'])`, event „Server wird neu gestartet“; invalid action → 400; not server → 409 and no run; 6th try → 429.
- [ ] RED, implement, GREEN, commit `feat(power): wake-on-lan status, restart and shutdown api`.

### Task 2: Web System pane

**Files:** Create `apps/web/src/pages/settings/PowerGroup.tsx`; modify `System.tsx` (replace the disabled rows). Test `apps/web/test/power-group.test.tsx`.

- [ ] Tests: not server → „Nur auf dem Server“; WoL enabled → „An“ and MAC; disabled+supported → „Aus – Setup-Skript ausführen“; „Herunterfahren…“ → password dialog → POST body `{action:'poweroff', password}`.
- [ ] RED, implement, GREEN, full suite + typecheck + contrast, commit `feat(web): restart, shutdown and wake-on-lan status`.

### Task 3: Windows app + PC script

**Files:** Create `apps/desktop/wol.cjs` (`parseMac(s): Buffer|null`, `magicPacket(mac: Buffer): Buffer`, `sendWake(mac, broadcast, port=9): Promise<void>`), test `apps/desktop/test/wol.test.cjs`; modify `apps/desktop/main.cjs` (config `wake`, fetch after load, tray item), `apps/desktop/package.json` files list; create `scripts/windows/server-einschalten.cmd` + `.ps1`.

- [ ] Tests: packet is 102 bytes, 6×0xFF then MAC 16×; `parseMac('aa-bb-cc-dd-ee-ff')` ok, `'nope'` null; `sendWake` to a local UDP socket on 127.0.0.1 delivers the packet.
- [ ] RED, implement, GREEN (`npm test -w apps/desktop`), commit `feat(desktop): wake the server from the tray`.

### Task 4: Setup script, docs, deploy

- [ ] `setup_wol` in `setup-server.sh` + test name in `linux-scripts.test.ts`; docs `docs/wake-on-lan.md` (BIOS steps, PC, phone), CHANGELOG, README. Run on server twice; `ethtool` shows `Wake-on: g`. Commit, PR, deploy, manual test with the admin.
