<p align="center"><img src="assets/brand/logo-512.png" alt="Mainframe logo" width="120" /></p>

<h1 align="center">Mainframe</h1>

**The control center for your home server.** Mainframe turns a cheap second-hand PC into your own little data center, and lets you run it from any browser, on your desktop or on your phone.

- **Activity timeline**: one page with everything that happened (apps crashing or restarting, Minecraft players, backups, new devices, internet outages, services down and up, logins), grouped by day, filterable, updating live
- **Services at a glance**: every app and your own links (router page, NAS, anything with an address) checked every minute, with response time, 24 h / 7 day uptime and a bar for each half hour
- **Who is on your Wi-Fi**: a network scanner lists every device with name, maker, IP and MAC, lets you name them, and reports new ones in the event log
- **Internet watcher**: logs every outage with start and length, and runs a speedtest (download, upload, ping) on demand or on a schedule
- **Two-factor login** with any authenticator app, plus ten one-time recovery codes
- **Live dashboard**: CPU, RAM, disks, temperature, network, all updating in real time, with warning thresholds; click a card for a detail view with up to 7 days of history and the programs using the most CPU or RAM
- **Settings like a real app**: nine panes (general, account & security, appearance, overview, network, Docker, system, backup, about) with search, accent colors, signed-in devices, login history, a QR code to open Mainframe on your phone, export/import and reset
- **Feels like an app on the iPhone**: add it to the home screen for the Mainframe icon, full-screen view and a bottom tab bar
- **One-click apps**: install, start, stop and watch services like AdGuard Home, Uptime Kuma, Jellyfin, Navidrome, Vaultwarden, ntfy or Home Assistant, no terminal needed
- **Reach it from anywhere** with Tailscale (free): no open router ports, only your own devices get in
- **Network-wide ad blocking** with AdGuard Home, preconfigured out of the box
- **Minecraft panel like a paid host**: its own sidebar with overview (players, TPS, RAM, uptime, and charts of the last 24 hours), live console, drag-and-drop mods and plugins, server-list description with colour codes and templates, server icon, `server.properties` and game rules, new worlds (the old one is always kept), players with skins, stats, badges like [Admin], admin and prank buttons, and Fabric/Paper/version/RAM settings and a Discord bridge (status message, chat both ways with a [Discord] badge, events), backups to the USB disk with daily schedules (stats, disk usage bar, a 14-day history strip and one-click restore), scheduled chat messages, a leaderboard with podium, records, weekly risers, player comparison and an achievements feed, join notifications via Discord DM, crash explanations in plain words, a maintenance mode, and a file manager for the server folder
- **Knows when something is wrong**: a status overview shows at a glance whether everything runs and what needs you, and a diagnose button explains in plain words why an app or the whole system has a problem and how to fix it
- **Optional AI hints** (Google Gemini, free tier): a plain-language headline, a guess why an app keeps crashing, patterns like "restarts every night at 3" and what happened overnight; scrubbed of IPs and device names, capped per day, and without a key everything works as before
- **CPU, RAM and disk per app**, so you see which app eats your server
- **Windows app**: Mainframe in its own window with the logo in the taskbar (the phone keeps the web app)
- **Wake-on-LAN**: shut the server down in Mainframe and switch it on again from the Windows app or your phone ([setup](docs/wake-on-lan.md))
- **Network share**: one folder of the server's disk as a drive in the Windows Explorer, switched on with a wizard ([setup](docs/network-share.md))
- **Files**: browse the share folder in the browser, also on a phone: download, upload, new folder, rename, a trash with restore, and a storage bar per top-level folder of the disk ([details](docs/files.md))
- **Server monitor**: a screen on the server shows a full-screen terminal-style status view that flashes red when something breaks, watch only ([setup](docs/server-monitor.md))
- **Lino, the mascot**: a pixel penguin on the overview whose mood and animations follow the server's status, with a typing speech bubble (can be switched off)
- **Command palette**: hit `Ctrl+K` and do anything in a second
- **Zuno at a glance**: if the Zuno music server runs on the same machine, a page shows whether it is up, the size of the library, plays, free space on the music disk and the last backup (read only)
- **Built for a small box**: the whole thing is tuned to run next to a Minecraft server on an 8 GB machine

> 🚧 Work in progress. See the [changelog](CHANGELOG.md) for what's new.

## Stack

Node 24 + TypeScript, Fastify, React, Docker Compose. Every service runs in its own container and keeps running even if Mainframe itself is down.

## Roadmap

1. **Foundation**: login, live dashboard, app catalog, AdGuard Home, command palette ✓
2. **Settings, design and phone**: settings panes, accent colors, history charts, home-screen app ✓
   - 2.1: detail views, process list, 7-day history, six new apps, Tailscale access, Android-style phone effects ✓
3. **Services and network**: uptime checks, network scanner and device inventory, internet watcher with speedtest, two-factor login ✓
   - 3.1: status overview, diagnose button, CPU/RAM/disk per app, stricter service check, Windows app ✓
4. **Server move**: Ubuntu setup script, network share visible in Windows Explorer, Wake-on-LAN, AdGuard for the whole network, HTTPS
5. **Minecraft**: server with live console and mods ✓, panel with appearance, properties, game rules and new worlds ✓, players with skins, stats and prank buttons ✓, Discord bridge ✓, playit.gg ✓, badges ✓, backups and schedules ✓, file manager ✓, leaderboard ✓, scheduled chat messages ✓, join notifications ✓, history charts ✓, crash explanations ✓, maintenance mode ✓
6. **Notifications and backups**: push via ntfy and Discord, automatic backups
7. **Discord bot**, 8. **more apps**, 9. **Claude on the server** (assistant inside Mainframe), 10. **AI farm** (agents that work on projects on their own)

## Install on a server

On Ubuntu Server 24.04: clone to `/opt/mainframe` and run `sudo bash scripts/linux/setup-server.sh`. Details in [docs/server-setup.md](docs/server-setup.md).

## Development

Requires **Node 24** and **Docker Desktop** (on Windows with WSL 2: run `wsl --install` once as admin and restart).

```bash
npm install
npm run dev          # server on :8787 + web UI with hot reload on http://localhost:5173
```

On first start Mainframe asks you to choose a username and password.

### Windows app

```bash
npm run desktop:dist   # builds apps/desktop/dist/Mainframe Setup <version>.exe
```

Install it once; it opens Mainframe at `http://localhost:8787` in its own window. Right-click the tray icon › **Adresse ändern …** to point it at the home server later. Details in [apps/desktop/README.md](apps/desktop/README.md).

### Remote access (Tailscale)

1. Install [Tailscale](https://tailscale.com/download) on the Mainframe PC and on your phone and sign in with the same account (free for personal use).
2. On Windows, allow port 8787 from Tailscale addresses only (once, as admin):
   `New-NetFirewallRule -DisplayName "Mainframe (Tailscale)" -Direction Inbound -Protocol TCP -LocalPort 8787 -RemoteAddress 100.64.0.0/10 -Action Allow`
3. Open Settings › Network: under "From anywhere" there is a QR code with the `100.x` address. It works wherever the Tailscale app on your phone is connected.

On Windows you can also just double-click `start-mainframe.cmd`.

To run it in the background on Windows instead (no window, starts automatically when you sign in to Windows), double-click `scripts/windows/autostart-an.cmd`. `scripts/windows/stoppen.cmd` stops it, `scripts/windows/autostart-aus.cmd` turns autostart off. It also starts Docker Desktop quietly in the background. Output goes to `.data/mainframe.log`.

| Command | What it does |
| --- | --- |
| `npm test` | All unit and component tests |
| `DOCKER_IT=1 npm test` | Also runs the integration test against real Docker (starts and removes a tiny `whoami` container) |
| `npm run typecheck` | TypeScript checks for all packages |
| `npm run build` | Typecheck and build the web UI into `apps/web/dist` |
| `npm start` | Run the server with the built UI on http://localhost:8787 (dev settings from `dev.env`) |
| `npm run preview` | `build` + `start` in one go |

The server runs TypeScript directly with Node's built-in type stripping, so there is no server build step.

In dev mode, app data lives in `.data/` (git-ignored) and AdGuard's DNS listens on port `1053` instead of `53`.

The interface is in German.
