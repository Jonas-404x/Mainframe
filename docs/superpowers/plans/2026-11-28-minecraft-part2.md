# Minecraft Part 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Minecraft tab with its own grouped sidebar plus Appearance (MOTD, icon), Properties + game rules, Software (incl. delete), Worlds (new world) and a richer Overview.

**Architecture:** Server: pure helpers in `apps/server/src/minecraft/props.ts` (properties file, MOTD, PNG check, RCON parsers), routes added to `minecraft/routes.ts`, world handling in `minecraft/worlds.ts`. Web: `pages/minecraft/` with a layout component (sub-nav + header) and one component per page, routed under `/minecraft/*`.

**Spec:** `docs/superpowers/specs/2026-11-28-minecraft-part2-design.md`

## Global Constraints

- Game rule names (26.x): `pvp, keep_inventory, advance_time, advance_weather, mob_griefing, spawn_monsters, fall_damage, immediate_respawn, show_death_messages, tnt_explodes` (bool), `players_sleeping_percentage` (int 0–100).
- Editable properties: `motd` (string), `max-players` 1–100, `gamemode` survival|creative|adventure|spectator, `difficulty` peaceful|easy|normal|hard, `hardcore`, `white-list`, `allow-flight` (bool), `view-distance` 2–32, `simulation-distance` 2–32, `spawn-protection` 0–64, `pause-when-empty-seconds` 0–86400.
- Keep comments, order and unknown keys when writing `server.properties`; write atomically, refuse symlinked targets, lchown to data dir owner on Linux.
- Never delete a world on "new world"; rename to `<level>-alt-YYYY-MM-DD-HHmm`.
- Public repo rules, German UI, English docs.

## Review Focus

1. MOTD with `§`, umlauts, `=`/`:` and a line break round-trips through the file unchanged (Task 1).
2. Properties PUT with unknown key or out-of-range value → 400, file untouched (Task 2).
3. Game rule change while server stopped → 409 (Task 2).
4. New world while running → stopped, renamed, seed set, started again; while stopped → stays stopped (Task 3).
5. Deep link `/minecraft/eigenschaften` without installed server → setup card (Task 4).

---

### Task 1: Pure helpers (`props.ts`) — Codex

`parseProperties(text): Map<string,string>`, `updateProperties(text, changes: Record<string,string>): string`, `escapeValue/unescapeValue`, `EDITABLE_PROPERTIES` schema + `validateProperties(input): Record<string,string>` (throws MainframeError 400), `GAME_RULES` schema + `validateGameRule(name, value): string`, `parseGameRule(output): string|null`, `parseList(output): {online,max}|null`, `parseTps(output): number|null`, `isPng64(buf): boolean`. Tests in `test/minecraft-props.test.ts`.

### Task 2: Routes

`GET/PUT /api/minecraft/properties` (`{ values, restartNeeded }`; PUT sets an in-memory `restartNeeded` flag cleared on start/restart of minecraft), `GET/PUT/DELETE /api/minecraft/icon` (PNG body), `GET /api/minecraft/gamerules` → `Record<name, string>` (409 when not running), `PUT /api/minecraft/gamerules {name,value}`, `GET /api/minecraft/status` → `{ online, max, tps, startedAt, restartNeeded }` (online/max/tps null when not running). Tests in `test/minecraft-routes.test.ts`.

### Task 3: Worlds

`listWorlds(dataDir, levelName)` → `{ current: {name,size}, old: {name,size}[] }`; `POST /api/minecraft/world/new {seed?}`: stop if running (via engine.stop), rename dirs, set `level-seed`, start if it was running. Tests.

### Task 4: Web layout + pages

Routes `/minecraft/*`: `''` Übersicht, `konsole`, `mods`, `welten`, `aussehen`, `eigenschaften`, `software`. Layout: sub-nav with groups and disabled "Kommt bald" items, header with title + start/stop/restart, restart-needed banner. Pages reuse Console, ModsCard, fields. MOTD editor with code buttons, templates, preview (`renderMotd(text)` in `components/minecraft/motd.tsx`), icon upload with canvas resize to 64×64. Delete dialog in Software. Tests in `test/minecraft.test.tsx`.

### Task 5: Docs, checks, review, PR

README/CHANGELOG, `npm test`, `npm run typecheck`, contrast, browser check desktop + phone width, Codex review, PR.
