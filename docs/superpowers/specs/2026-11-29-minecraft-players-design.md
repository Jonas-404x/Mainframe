# Minecraft players page (design)

Approved by Jonas on 2026-11-29 ("Passt, bau es").

## Intent

The "Spieler" item in the Minecraft panel sidebar becomes a real page: who plays on the server, how much, and quick buttons to manage and prank them.

## What it does

- **List**: everyone who was ever on the server (`usercache.json`), plus ops, whitelist and bans. Online players come from `rcon list uuids`. Each row shows the player's head (skin), name, badges (online, OP, whitelist, banned) and when they were last seen (mtime of `<world>/playerdata/<uuid>.dat`).
- **Skins**: the Mainframe server looks up the skin at Mojang by the player's UUID (`sessionserver.mojang.com` → texture URL on `textures.minecraft.net`); offline-mode UUIDs (version 3) get no skin, so nobody shows a stranger's skin. It caches the PNG in memory for 6 hours. The browser only talks to Mainframe. The head is cut out of the skin with CSS (face plus hat layer, pixelated). Unknown players get a neutral placeholder.
- **Stats** (also while the server is off): from `<world>/stats/<uuid>.json`: play time, deaths, mob kills, player kills, distance (sum of all `*_one_cm`), jumps, blocks mined.
- **Manage** (server must run): OP / de-OP, whitelist add / remove, kick, ban, pardon. Kick and ban ask for confirmation.
- **Pranks** (only online players): lightning, creeper hiss behind the player, ghast scream, levitation for 3 s, teleport to another online player.

## Approaches

1. **RCON commands + reading the server's JSON files (chosen)**: no plugin or mod needed, works on Fabric and Paper, same building blocks as the rest of the panel.
2. A server-side mod/plugin with its own API: more data (live position, inventory), but one more thing to install and keep in sync per version. Not worth it for this page.
3. Browser loads skins straight from a public head service: less code, but every viewer leaks player names to a third party. Rejected.

## Rules

- Player names must match `^[A-Za-z0-9_]{1,16}$`, UUIDs the standard format, before they go into a command or a path.
- Actions are a fixed list on the server; the client never sends a raw command.
- Actions carry the player's UUID; the server refuses when the name does not uniquely belong to that UUID (renamed players).
- A command that Minecraft answers with an error ("No player was found", "Nothing changed" …) is reported as an error, not as success.
- Skin download: only `https://textures.minecraft.net/` URLs, PNG up to 64 KB, 5 s timeout.
- "Teleport to spawn" was dropped: vanilla has no command for it without reading `level.dat`.

## Left to the builder

Layout details, wording, test cases.
