# Changelog

## Unreleased

### Zuno downloads

- The Zuno page shows the download queue: songs waiting, loaded today, songs per minute, time left and the running links with who started them

### Zuno page

- **New section "Zuno" (under "Mehr" on phones) shows the music server on this machine**: whether it runs and answers, since when, songs, artists, albums and size of the library, plays today and in the last 7 days, playlists and accounts, free space on the music disk and the last nightly database backup
- Read only: Mainframe asks systemd and Zuno's health check, and opens Zuno's database read-only for counts. No song titles or names leave Zuno, nothing is changed
- Warns when the music disk gets full (under 60 GB, critical under 20 GB) or the last backup is older than two days. On a machine without Zuno the page says so

### Fix: the bottom bar fits the phone again

- **The bar on phones shows four sections plus "Mehr"** (Übersicht, Dienste, Minecraft, Dateien). "Mehr" opens a sheet from the bottom with the rest (Aktivität, Apps, Einstellungen) and is highlighted while one of those pages is open. The sidebar on larger screens is unchanged
- With seven entries every column was at least 60 px wide, 420 px in total, so "Einstellungen" was pushed off the screen on an iPhone. Columns now always share the available width, and the labels are larger
- New sections land in "Mehr" automatically, so the bar never grows past five slots

### Fix: centered server description in Discord

- **The Minecraft status card in Discord now keeps a centered description (MOTD) centered.** Minecraft has no centering, so the padding spaces fit its narrow game font and pushed the lines far to the right in Discord's monospace block. Lines are now re-centered on the longest line; a left-aligned description stays left-aligned, colors stay as they are

### Network share: the whole disk

- **Drive `M:` now shows the whole disk**, read and write, instead of only the `Mainframe` folder (`MAINFRAME_SHARE_ROOT` defaults to `/mnt/hdd`). A share that is already on moves over at the next Mainframe start, no new password needed
- **Explorer deletes go to `Papierkorb`** on the disk (Samba recycle, folder structure and versions kept) instead of being gone at once
- Dateien in Mainframe can now change everything on the disk too; Minecraft backups stay in `Mainframe/Minecraft-Backups`

### Files: folders as ZIP

- **Download a whole folder** in Dateien with the new ZIP button on each folder row, also in the read-only folders. The ZIP is streamed without compression (photos and videos are already packed), so it starts at once and runs as fast as the disk; links and Mainframe's own trash are left out

### Files: the whole disk

- **Dateien now opens the whole disk** (`MAINFRAME_FILES_ROOT` defaults to `MAINFRAME_SHARE_MOUNT`): the older folders next to the share can be opened and every file downloaded. They stay read-only (lock, "Nur lesen"); uploads, new folders, rename and delete still only work inside the share folder

### Fix: the server shows up under "Netzwerk" in the Windows Explorer

- NetBIOS is off on purpose, so Windows had no way to discover the server: the share only worked when typed in by hand or mapped as a drive, and the server never appeared under "Netzwerk"
- The setup script now installs `wsdd` and its own unit `mainframe-wsdd` (Ubuntu 24.04's package ships none). It answers only on the home network card, never on Tailscale or Docker, and starts and stops together with Samba, so it follows the share switch in the settings
- With `--with-firewall`, the home network may also reach WS-Discovery (3702/udp, 5357/tcp)
- The network share guide explains how to keep the drive letter (`net use … /persistent:yes`) and what to check when the server is missing under "Netzwerk"

### Fix: Minecraft chat reaches Discord again

- Minecraft 26 logs system messages with a `System chat:` prefix, and player badges (team prefixes like `[Admin]`) now show up in front of the name, both in chat (`<[Admin] Steve> hi`) and in join, leave and death lines. The log reader didn't recognise these lines, so chat, joins, leaves and deaths no longer reached Discord, the join history stayed empty, and the "Chat aus Minecraft" switch seemed to do nothing
- The reader now accepts both forms and always passes on the bare player name; command feedback like `[Rcon: …]` is still ignored
- Tests cover the new log lines and that the chat switch turns forwarding off and on again

### Richer Minecraft backups page

- **Stats row**: number of backups, their total size, the last backup and when the next scheduled one runs (or "Aus" with a link to the schedules)
- **USB disk bar**: how much of the disk the backups take, how much other data uses and how much is free. Mainframe only reads the disk's numbers and never touches other folders on it
- **Last 14 days** as dots: green when a backup was made, red when it failed, grey when none ran. Mainframe now keeps a small per-day log next to the schedules (60 days), so days stay green after old automatic backups were cleaned up
- **Backup list** with date, size, kind (scheduled or by hand) and a "Zurückholen" button that asks first and adds the backup as its own world
- **Empty state** with "Jetzt sichern" and a link to the schedules instead of a single line of text

### Lino on every page

- Lino now sits on every page, right on the background without a card. With lots of empty space under the content he sits in the middle of it and waddles around from time to time; on full pages he sits in the free margin at the bottom right, and where there is no free space he stays away
- On the overview he says his own lines instead of repeating the status headline
- The Mainframe name in the sidebar, the status headline and Lino's speech bubble use the Mainframe font (the terminal look of the `>m_` logo)

### Activity timeline

- **New sidebar item "Aktivität"**: one timeline of everything that happened on the server, newest first and grouped by day (Heute, Gestern, then the date). Each entry has an icon, a short sentence, the time and a link to the right page
- Shows apps started, stopped, crashed or restarted by themselves, Minecraft players joining and leaving, backups, new devices on the network, internet outages and their end, services going down and up, and logins (also failed ones)
- **Filter chips** per category, more entries load while you scroll, and new entries appear live
- Reads the stores Mainframe already keeps (app history, service checks, internet probes, devices, login log, backup files), so older events show up right away. Only Minecraft joins are new: they are kept for 30 days. Nothing of it reaches the server monitor

### Lino, the Mainframe mascot

- **Lino**, a pixel penguin, sits on the overview and shows with his mood how the server is doing: happy when everything runs, stressed on warnings, sad on a problem, angry when several things break or an app keeps crashing
- Several hand-tuned animations per mood (he sits or stands, grins, waves, hops, sweats, cries under a rain cloud, tears his feathers, throws himself on the floor) and a happy jump with hearts when you click him
- A speech bubble types the AI headline (✦) with the same cursor as the status, otherwise the status or a friendly line
- Can be switched off under Settings → Appearance; with reduced motion he holds still

### Files page

- **New "Dateien" item in the sidebar**: a file browser for the disk folder the network share uses (`MAINFRAME_FILES_ROOT`, default the share folder). Lists folders and files with size and date; download, upload (several files, with progress, also from a phone or by dragging files onto the card), new folder and rename
- **Trash**: deleting moves items into a hidden trash folder inside the share. Restore puts them back (as "Name (wiederhergestellt)" if the name is taken); deleting for good always asks first
- **Speicherplatz**: used and free space of the disk, broken down by top-level folder. The breakdown is counted in the background and cached for 6 hours (used and free stay live)
- **Safe by design**: login required; `..`, absolute paths, backslashes and links on the way are refused; data on the disk outside the share folder is read-only; nothing is written while the disk is not mounted; new files get the disk owner, so Samba can still write them
- The phone tab bar now fits six items

### Mainframe channels in Discord

- **Systemstatus**: a card about the home server itself: uptime, temperature, every service with a traffic light (and why it is down), free space per disk
- **Live-Werte**: CPU, RAM, network, temperature and Minecraft players, updated every minute. Values are rounded so the card is only edited when something visibly changes
- **Meldungen**: warnings and errors from Mainframe as messages, as soon as something is wrong
- **Protokoll**: everything Mainframe does, collected every 30 seconds into one message
- Found by channel name like the other cards (for example `systemstatus`, `live-werte`, `meldungen`, `protokoll`), or picked on the Discord page. Cards that did not change are no longer re-sent

### Desktop app feels like an app

- Dragging or double-clicking no longer highlights text in the Windows app; inputs, consoles and code stay selectable, and copy buttons work as before

### Discord achievements again

- **Achievements reach Discord again**: Minecraft 26 no longer writes them to the log, so Mainframe now checks the world's advancement files once a minute and posts new ones ("Steve hat die Herausforderung [Alle Effekte] geschafft") with the German name. Older achievements are not posted again after a Mainframe restart

### Colour gradients for the server list

- **Farbverlauf on the Aussehen page**: type a text, pick line 1 or 2 and bold, then click one of eight gradients (sunset, fire, ocean, forest, neon, rainbow, ice, silver). The letters are spread evenly over Minecraft's colours, like MiniMOTD, and each button shows a live preview

### Achievements feed

- **Neueste Erfolge on the Bestenliste page**: who got which advancement and when, newest first, with challenges and goals marked. Read from the world's advancement files (Minecraft 26 no longer writes them to the log), with the German names from Mojang's language file, cached next to the server folder

### Maintenance mode

- **Wartungsmodus on the Minecraft overview**: only admins (OPs) and players on the whitelist can join. Everyone else is kicked right away with your note, and the server list shows "⚒ Wartung" with the note (after the next restart; the card offers one)
- Mainframe remembers the old description and whitelist settings and puts them back when maintenance ends

### Fixes

- **No more `[Rcon: …]` lines in the chat**: Mainframe sets `broadcast-rcon-to-ops=false`, so admins no longer see every command Mainframe sends (for example the badge teams after each start). Takes effect with the next server start

### Leaderboard upgrade

- **Podium for the top 3** with the first place in the middle under a crown, the rest listed below
- **Records**: the best player per category at a glance; a click opens that category
- **Server totals**: players, play time, blocks, distance, mobs and deaths of everyone together
- **"Du bist"**: pick yourself once per device, your row is highlighted and the page tells you your place
- **Risers**: who gained most in the open category since a week ago. Mainframe keeps one snapshot of the stats per day (9 days, next to the server folder); until the first older snapshot exists the card says so
- **Comparison**: two players side by side in every category, the better value in bold

### Polish

- **Mouse back button** in the desktop app goes back one step, everywhere. Folders in the file manager, the open player and the tabs on Spieler and Bestenliste are now steps in the history (and in the address), so back leaves the folder or the player instead of the whole page
- **Discord cards in new channels**: a channel created, renamed or deleted while Mainframe runs is picked up within a few seconds, so a new `🏆𝗕𝗘𝗦𝗧𝗘𝗡𝗟𝗜𝗦𝗧𝗘` channel gets its card without a restart
- The Befehle card writes placeholders as `<Name>`
- **Chat messages look nicer**: a gold bar, the start up to `:` or `!` in bold gold, and links underlined and clickable (Discord links in Discord blue). The Zeitpläne page shows a preview of how each message looks in the game
- Discord status says "Läuft seit einer Stunde" instead of "vor einer Stunde"

### Crash explanations

- **Mainframe explains Minecraft crashes in plain German** at the top of the Minecraft tab: what happened, who is to blame and what helps. It reads the newest crash report of the last 24 hours, and the log when the server does not start
- Knows common causes: too many entities (for example 18,546 TNT at once), a server that hung for over 60 seconds, out of memory, a mod named in the report or in the stack trace, a missing or wrong mod dependency, a mod for another Minecraft version, duplicate mods, a too new Java, a missing EULA and a taken port. A mod is only named when the report clearly names it
- Each new crash report also shows up in Mainframe's events. The note links to the crash report in the file manager and can be hidden

### History charts

- **Verlauf on the Minecraft overview**: players, TPS and RAM over the last 6 or 24 hours, measured once a minute while the server runs. The TPS chart marks 15 as the line below which the server lags, the RAM chart goes up to the RAM the server gets
- Kept for 24 hours and saved next to the server folder, so a Mainframe restart does not wipe the curve. Times when the server was off show as a gap

### Join notifications

- **New Discord command `/bescheid Name`**: the bot sends you a direct message when that player joins the server. Run it again to turn it off, or without a name to see your list. Only you see the answer
- Works even when join messages in the chat channel are off, at most one message every 10 minutes per player, and up to 10 players per person

### Scheduled chat messages

- **Nachrichten im Chat** on the Zeitpläne page: up to 10 short messages the server posts in the game chat every 15 minutes up to every 4 hours, for example a Discord invite. Each one can be switched off or sent once right away to try it
- Messages only go out while someone is playing, and never more than one every 2 minutes, so the chat stays readable

### Leaderboard

- **New Bestenliste page** in the Minecraft tab: all players ranked by play time, mined blocks, mob kills, distance, jumps, deaths or PvP kills, with heads and a bar for each
- **Discord card "Bestenliste"** for a channel named `bestenliste` (or `leaderboard`, `rangliste`, `top`): top 5 in play time, mined blocks and mob kills, updated by itself when someone leaves the server

### File manager

- **New Dateien page** in the Minecraft tab: browse the server folder, open and edit text files (configs, `.properties`, `.json`, logs up to 1 MB) in place, download any file, upload files (up to 200 MB, asks before replacing), create folders, rename and delete
- Safe by design: paths never leave the server folder, links are shown but never opened, saving notices when the server changed the file in the meantime, and worlds, `server.properties` and `eula.txt` cannot be deleted. Folders are only deleted when empty

### Backups and schedules

- **Backups on the USB disk**: "Jetzt sichern" on the new Backups page saves the current world as a .zip into the network drive folder `Minecraft-Backups`, so it can also be opened on the PC. The server keeps running; Mainframe pauses saving for the moment of the copy (`save-off` / `save-on`)
- Nothing is written when the disk is not mounted, so a backup never fills the system disk by accident
- **Restore** puts a backup next to the other worlds as its own world; the current world stays as it is, and "Spielen" switches to it when you want
- **Zeitpläne page**: a daily backup at a chosen time (keeps the last 3, 7, 14 or 30 automatic ones; your own backups are never removed) and an optional daily restart with a chat warning one minute before. A stopped server is never started by a schedule

### Badges for players

- **Badges like [Admin]**: create them on the Spieler page (tab "Badges") with name, Minecraft colour and bold, and give one to a player in the player detail. In the game the badge stands in front of the name in chat, the tab list and above the head, done with scoreboard teams, so no plugin is needed
- Works while the server is off too: Mainframe sets the teams again after every start and world switch, and only touches its own teams (`mf_…`)
- **Discord chat** shows the badge in front of the player name
- The centred server description now sits where big servers put it (a few pixels left of the exact middle)

### Start from Discord, offline note in the server list

- **New `/start` command** in Discord: starts the Minecraft server when it is off. A switch on the Discord page turns it off; then the bot says that the owner switched it off
- **Offline note**: while the server is stopped, Mainframe answers the server list itself. Players see the first line of the description with a red "● Offline" and how to start it, and a clear message instead of "connection refused" when they try to join. Mainframe frees the port before every start

### Worlds: upload and switch

- **Upload a world as .zip** on the Welten page, with a progress bar. Mainframe checks the archive (no paths outside the folder, no links, size limits, Java world only) and unpacks it into its own folder next to the others
- **Play any world**: every world folder is listed with its in-game name and size; "Spielen" switches `level-name` and restarts the server briefly
- Nothing is deleted or overwritten: an upload with a name that already exists gets a free name, and the previous world stays in the list

### Centred server description

- **Linksbündig or Zentriert** on the Aussehen page: centred lines get the right number of spaces in front, measured with Minecraft's own letter widths (bold letters count wider), like on big servers such as GommeHD
- A saved centred description is recognised again; the editor shows it without the spaces
- Note when a line is wider than the server list, because Minecraft cuts off the rest

### Fixes

- **Info cards found channels with fancy names**: channel names in bold Unicode letters (like `𝗪𝗜𝗟𝗟𝗞𝗢𝗠𝗠𝗘𝗡`) are now recognised, so Willkommen, Regeln, Befehle, Serveradresse and Updates get their card
- **New Screenshots card** for a channel named `screenshots` (or `bilder`, `fotos`, `clips`): what the channel is for and how to take a screenshot

### Public address with playit.gg

- **New page Internet** in the Minecraft tab: paste the key of a playit.gg agent once, Mainframe checks it with playit.gg and starts the agent as its own container
- **The address for friends** shows up as soon as the tunnel exists on playit.gg, with a copy button and a button that puts it into the Discord address card
- No port forwarding on the router, and your real IP stays hidden
- The key stays on the server: it is never shown again, not on the Apps page either
- Notes when the key is wrong, playit.gg cannot be reached, or a tunnel points to the wrong port

### New Spieler page

- **Overview**: tiles for online players, all players, whitelist and bans; tabs for Alle, Online, Whitelist, Operatoren, Gebannt and Gebannte IPs; search by name or UUID and sorting; every player is a card with head, name and status
- **Player detail**: health, hunger and XP as hearts, drumsticks and a bar (live while the player is online, otherwise from the player file the server saved last), game mode and dimension, statistics, and the player's chat from the server logs with a search
- **Actions grouped**: Operator and Whitelist as switches, kick, ban, unban and IP ban (with a question first), game mode buttons, heal, feed, send a private message, teleport, and the pranks
- **Banned IPs** can be listed and unbanned
- Rights and bans also work for players who are offline; everything else needs the player online

### Info cards in every Discord channel

- **Every channel gets its own card** that says what it is for: Willkommen (greeting with links to all channels and the address), Regeln (your rules, one per line, with sensible defaults), Befehle (all commands, so nobody has to guess `/hilfe`), Serveradresse, Updates, Server-Status and Minecraft-Chat
- **Channels are found automatically** by their name (`willkommen`, `regeln`, `befehle`, `serveradresse`, `updates`, also with emojis in front); on the Discord page each card can be moved to another channel or switched off
- The two fixed fields for the commands and address channel are replaced by this; values already saved are kept
- Cards that are switched off or moved are removed again, and channel names match whole words only (`new-seeds` is not `news`)

### Discord commands and info cards

- **Slash commands** for everyone on the Discord server, answered as cards: `/status`, `/online`, `/spielzeit Name`, `/stats Name` (play time, deaths, kills, mined blocks, distance, jumps, with the player's skin), `/top` (leaderboards for play time, deaths, mob kills, mined blocks, distance or jumps), `/adresse`, `/version` and `/hilfe`. Player names are suggested while typing
- **Info cards**: one short pinned card per channel that says what the channel is for: the chat channel, an optional commands channel (all commands) and an optional address channel (address, version and how to join). Cards are edited in place, never posted twice
- **Server address** setting on the Discord page, used by `/adresse` and the address card
- The Discord page shows notes when something is missing, for example when the bot was invited without `applications.commands` or cannot pin a card

### Fixes

- **Discord shows the real skin**: chat messages and event cards now load the player's head by UUID instead of by name (by name, the image service often returned Steve). New players are looked up in `usercache.json`; messages keep their order.

### Nicer Discord messages

- **New status card** in Mainframe orange (grey-brown when the server is off): server name, the server description in its real colours, the server icon, players, version, "running since" (Discord counts it live), who is online, and "last online" when it is off
- **Events as small cards** with the player's head and a coloured edge: green for joins, gold for advancements, red for deaths (with the reason), grey for leaves
- **Choose what gets posted**: chat from Minecraft, chat from Discord, joins, leaves, deaths, advancements, start and stop each have their own switch on the Discord page
- **Server name** for the status card can be set on the Discord page
- The status message is only edited when something really changed

### Discord bridge for Minecraft

- **New "Discord" page** in the Minecraft panel: enter the bot token (stays on the server, never shown again) and the server and channel IDs, switch it on, see whether it is connected
- **Status message** in your status channel, always the same pinned message that gets edited: online or offline, players, names, version
- **Chat bridge**: Minecraft chat shows up in Discord with the player's name and head, Discord messages show up in the game with a blue **[Discord]** badge in front
- **Events** in the chat channel: joins, leaves, deaths, advancements, server start and stop
- The bridge module was written with ChatGPT against a fixed interface and reviewed here; nobody can ping `@everyone` through it

### Minecraft players

- **New "Spieler" page** in the Minecraft panel: everyone who has ever joined, with their skin's head, badges (online, OP, whitelist, banned) and when they were last on. Mainframe fetches skins from Mojang itself, so your browser never talks to a third party
- **Stats per player**, also while the server is off: play time, deaths, mobs and players beaten, distance, jumps and blocks mined
- **Manage players**: OP, whitelist, kick and ban (both ask first), unban
- **Prank buttons** for players who are online: lightning, creeper hiss right behind them, ghast scream, three seconds of floating, teleport to another player

### Own dropdowns and a wider Minecraft panel

- **Dropdowns and expandable sections in Mainframe's own style** instead of the browser's: a new `Select` (keyboard: arrows, Enter, Escape, type to jump; long lists like the time zone get a search field) and `Disclosure` (smooth open and close). Used for Minecraft version, RAM, game mode, difficulty, the time zone and the AdGuard router guide
- **Minecraft panel uses the full width**: the Minecraft sidebar sits at the left edge, the page itself is centered in the free space, also on large monitors

### Wake-on-LAN, restart and shutdown (server move, part 3)

- **Restart and shut down the server** in Settings › System › Gerät, with your password (and the 2FA code if on). Mainframe answers first, then the server goes down a second later
- **Wake-on-LAN status** with the MAC address in the same place
- **"Server einschalten" in the Windows app**: right-click the tray icon. The app remembers the server's MAC address while the server runs and sends the wake signal to your home network
- **`scripts/windows/server-einschalten.cmd`**: the same by double-click
- The setup script turns Wake-on-LAN on at every boot (`mainframe-wol.service`). BIOS steps and phone apps in `docs/wake-on-lan.md`

### Server setup script (server move, part 2)

- **One command sets up a fresh Ubuntu Server 24.04**: `sudo bash scripts/linux/setup-server.sh --hdd-uuid <UUID>` grows the root volume, turns SSH to key-only (only if you already have a key), installs Docker, Node 24 and Tailscale, mounts the NTFS disk (never formats it) with USB power saving off, prepares Samba and installs Mainframe as a service on port 80
- **Safe to run again**: every step checks first; a second run changes nothing. Running it again also updates Mainframe
- Server monitor (`--with-monitor`) and firewall (`--with-firewall`) only when you ask for them. See `docs/server-setup.md`

### Minecraft server, part 2 (panel with its own sidebar)

- **The Minecraft tab has its own sidebar** like a paid host: Server (Übersicht, Konsole), Welt (Welten), Inhalte (Mods), Einstellungen (Aussehen, Eigenschaften, Software). Coming parts (Spieler, Backups, Zeitpläne, Dateien, Discord) are shown greyed out. Every page has its own address (`/minecraft/eigenschaften`, …); on a phone the sidebar becomes a swipeable row. Start, stop and restart sit at the top of every page
- **Übersicht**: the entry as it looks in the game's server list (icon, description in colour, players), the address with copy button and tiles for players, TPS, RAM and uptime
- **Aussehen**: edit the description (MOTD) with buttons for the 16 colours and bold/italic/underline/strikethrough/reset, typed as `&` and stored as `§`, live preview, six templates, max. two lines of 120 characters. Server icon: drop or pick any image, the browser crops it square and scales it to 64 × 64 PNG; the server only accepts a real 64 × 64 PNG up to 256 KB
- **Eigenschaften**: max. players, game mode, difficulty, hardcore, whitelist, allow flight, view and simulation distance, spawn protection and pause-when-empty, written straight into `server.properties` (comments, order and unknown keys stay; unknown keys or values out of range are rejected and the file is left alone). A bar says when a restart is needed
- **Spielregeln** (while the server runs, applied at once via RCON): PvP, keep inventory, day-night cycle, weather, mob griefing, monster spawning, fall damage, instant respawn, death messages, TNT, sleeping players percentage
- **Welten**: current world with size, "Neue Welt erzeugen" with an optional seed. The old world is never deleted: it is renamed to `world-alt-<date>` (with Nether and End) and listed; a running server is stopped and started again
- **Software**: type, version, RAM and perf mods as a page instead of a dialog, plus a danger zone to delete the server. Deleting the world as well needs an extra tick and typing `LÖSCHEN`
- Files in the container-owned data folder are written through one helper (no symlinked folder, random temp file, rename, owner set to the folder's owner)

### Network share (server move, part 1)

- **The server's disk in the Windows Explorer**: Settings › Netzwerk › Netzwerkfreigabe shares one folder, `/mnt/hdd/Mainframe`, as `\\<server>\Mainframe`. Your other folders on the disk stay invisible
- **Switched on with a small wizard** and its own share password (only handed to Samba, never stored or logged); the done screen shows the `net use M: …` command for the PC. Changing the password uses the same wizard
- **Hard to switch off by accident**: turning it off asks for your Mainframe password (and the 2FA code if on). Files stay on the disk
- **Safe defaults**: own `mainframe-share` account without login or sudo, SMB 3 only, no guests, only the LAN subnet and Tailscale, no connection while the disk is not mounted, symlinks not followed
- **New `scripts/linux/setup-server.sh`** (first step: Samba). See `docs/network-share.md`

### Fixes

- **Disk list shows only real drives.** Internal Linux, Docker and Snap file systems (`/sys/firmware/efi/efivars`, Docker overlay mounts, `/boot`, `/run`, snaps) no longer appear in the overview, the server monitor or the disk warnings; `/`, mounted drives such as `/mnt/hdd` and Windows drives stay
- **Version number**: Mainframe showed "Version 0.0.0" because it read the root `package.json`, which has none; it now reads the server's version
- **Server monitor**: a very long drive name is cut off instead of running into the bar

### Minecraft server, part 1 (setup, console, mods)

- **The Minecraft tab is now a real server panel.** Set up a Java server with **Fabric or Paper**, pick the version (list of all releases from Mojang, newest preselected), RAM (2–6 GB, default 4 GB) and tick the Minecraft EULA yourself. Runs as the catalog app `minecraft` with `itzg/minecraft-server`, so start/stop, crash detection, status, diagnose and the server monitor work like for every other app
- **Perf mods with one tick** (Fabric): Fabric API, Lithium, FerriteCore and Krypton are downloaded from Modrinth by the image. Mainframe first checks which of them exist for the chosen version and shows the ones that are missing
- **Live console**: the server log in real time and a command line (`rcon-cli` inside the container, the RCON port is never published), command history with arrow up/down
- **Own mods and plugins**: drag `.jar` files onto the card or pick them, see the list and delete them; a hint offers a restart because changes need one. Only plain `.jar` names are accepted, never a path
- **Change settings later**: type, version, RAM and perf mods; the container is recreated and the world stays. Older versions are not offered and are rejected by the server, a server you stopped stays stopped
- **Address to join** in your home network (`<LAN IP>:25565`) with a copy button
- Stopping gives the server 90 s to save the world
- Engine: generic `prepare` hook, `reconfigure()` and `exec()` for catalog apps
- Copy buttons (Minecraft address, credentials, monitor link, 2FA codes) now also work over plain `http://<IP>`, where browsers hide the clipboard API
- Mod upload hardened against symlinks in the container-owned mod folder; a version change needs the Mojang list (no unchecked downgrades); perf mods count only release builds; settings changes run one after another

### Server monitor (screen on the server)

- **New full-screen view `/monitor`** for a screen plugged into the server: terminal look on pure black, htop-style boxes with character bars for CPU (total and per core), RAM, temperature and disks, a `docker ps`-like app table with live LEDs, network with sparkline, internet status and a journal-like log. The clock is white, everything else green, orange and red
- **Loud when something breaks**: a new app crash, failed healthcheck or unreachable service flashes the whole screen red three times (about 2.4 s), then `[ FAIL ]` blinks with the name and reason. Problems that were already there when the monitor starts do not flash, and a short Docker hiccup does not flash again
- **Alive when all is fine**: a green heartbeat dot before `[ OK ]` blinks once per second while live values arrive, and running apps flicker like disk LEDs
- **Watch only**: a random key in `<data>/kiosk-key` (root only, only its hash in the database) gives the monitor its own cookie that opens only `/api/kiosk/snapshot` and the live connection; settings, app logs and every admin action stay closed. A new key can be made in Settings › System (asks for your password, shows the new link once)
- **Install with one command** on Ubuntu Server 24.04: `sudo ./scripts/linux/mainframe-monitor.sh` sets up Ubuntu Frame and Chromium to show the monitor after every boot. See `docs/server-monitor.md`
- The AI headline is no longer fetched just because a monitor is open; only open admin views count

### AI hints in the status overview (web part)

- **New settings area "KI"**: enter or remove your Gemini API key (a password field that is cleared right after saving; the key is never shown again), turn the AI hints on or off, send log lines or not, model name, daily cap or "ohne Grenze" (with the warning that this is only safe without a billing account), today's request count, last answer or error, and a "Jetzt testen" button. A short guide links to Google AI Studio and says not to link a billing account
- **Overview**: the AI headline and card texts replace the fixed ones when they are there, marked with a small orange ✦; without them the fixed texts stay. AI texts are always rendered as plain text
- **Hints** from night spikes and past incidents get an "Ausblenden" button
- **Pop-up** for critical incidents (Docker, full drive, temperature, AdGuard), once per incident; "Verstanden" marks it as seen
- New texts arrive live over the WebSocket, no reload needed

### AI hints in the status overview (server part)

Rules still decide what exists, how urgent it is and which buttons a card has; the optional AI (Google Gemini, free tier) only phrases the text. Without a key, without internet or over the daily cap everything looks exactly like before. The UI for this comes in a later step.

- **New history** in the local database: app events (restarts, crashes, your own start/stop) for 14 days, CPU and RAM per app every 5 minutes for 7 days, disk usage per drive every hour for 30 days. Your own restarts never count as a crash
- **Patterns**: an app restarting in the same 1-hour window on at least 3 of 7 days, the daily RAM average rising 3 days in a row by at least 10 points, a drive that will be full in under 14 days at the 7-day rate. They show up as grey hints in `GET /api/status`
- **Night spikes**: at 07:00 Mainframe looks at 00:00–07:00 for at least 10 minutes over a threshold (CPU fixed at 90 %, RAM and temperature use your warning thresholds) and adds a hint like "Um 02:40 war der Prozessor 20 Minuten bei bis zu 98 %, vor allem Jellyfin." until you dismiss it, at most 24 hours
- **Critical incidents** (pop-up list): Docker down, a drive at 95 % or more, temperature 10 °C above the warning threshold, AdGuard not running or not answering (not when you stopped it yourself). Stored in the database, one pop-up per incident for all browsers; an incident that is over before you look becomes a hint instead
- **Gemini provider** behind a small `summarize(facts)` interface; default model `gemini-3.5-flash-lite` (a setting). The key is sent only in the `x-goog-api-key` header, answers are requested as JSON with a schema and validated again on the server (lengths 120/60/200, unknown ids, urgency or button fields are dropped)
- **What leaves the house is scrubbed**: IPs, MACs, e-mail addresses, URLs with credentials, credential assignments (`password=…`, `Bearer …`), token-like strings, user names in paths, every name/hostname/IP/MAC from the device scanner, the server's own hostname, your login name, the AI key, secret app values (e.g. generated passwords) and Minecraft player names. Cards and hints go out with neutral ids (`c1`, `h1`), drive paths are reduced to a letter, your own links are never sent. Log lines (at most 5 per app, 300 characters each) can be switched off
- **Cost brakes**: at most 50 requests per day by default (1–1000 or unlimited), counted in the database before each request so a restart or a bug cannot get around it; one request for the headline and all cards, only when the fingerprint of the cards changes, after 2 minutes of quiet; texts expire after 6 hours; 10 minutes pause after an error or HTTP 429; patterns and night spikes at most every 6 hours
- **Headline also when everything runs**: while the overview is open, the AI may write a friendly headline from harmless numbers (uptime, running apps, rough load, Minecraft player count – never names). Asked only when that changes or the last one is older than 1 hour; until then the fixed "Alles läuft" stays
- **`GET /api/status` never waits on the AI**: it adds `ai` texts to cards, `aiSummary` (headline), hint items and unseen `incidents` only from what is already cached and still matches; new texts are pushed to open browsers as a `status` WebSocket message
- **New endpoints**: `GET/PATCH /api/ai/settings`, `PUT/DELETE /api/ai/key` (the key is never returned, logged, exported or put into prefs), `POST /api/ai/test`, `POST /api/status/incidents/:id/seen`, `POST /api/status/hints/:id/dismiss`

### New look: "Instrument"

- **Warm graphite palette** with depth from lighter surfaces instead of borders; light mode follows the system as a neutral warm white
- **Orange is the new default accent**, used only where something is active or live (main buttons, the active page, focus, the selected range). If you kept the old blue, it stays blue; switch in Settings › Appearance
- **Overview headline**: the status is now one large sentence with "Last checked at HH:MM" above it
- **Metrics as an instrument panel**: the tiles share edges, numbers are bigger and tabular, the bars got a tick every 10 % and a small marker at your warning threshold (RAM, disks); "of" values like "/ 999 GB" are set smaller so they no longer wrap
- **Refined detail view**: big live value, a taller chart with a dashed warning-threshold line (RAM, temperature) and min/average/max as one row
- **Navigation rail**: the active page sits on a raised surface with a short accent bar
- Windows app: the offline page uses the same colours
- **Logo recoloured**: warm graphite tile, cream `>m` and an orange cursor, everywhere (browser tab, home-screen icon, Windows app); in the interface it gets a fine edge so it stands out from the graphite background
- **New login and setup screen**: a fine dot grid and instrument rulers come in from two corners (with one orange mark each), the card is roomier, the time and date sit quietly underneath; nothing about the system is shown before you sign in. The setup heading is now "Mainframe einrichten"

### Polish

- **Buttons give a little when pressed** (scale to 97 %), so clicks feel physical
- **Dialogs and new status entries appear softly** from 97 % size instead of popping in; the backdrop fades in
- **Wrong login is obvious**: the form shakes briefly and the password field turns red until you type again
- **Lines blend in**: borders and dividers are now translucent, so they sit well on every surface in dark and light mode
- Login page: dropped the sentence that only repeated the field labels
- Everything respects "reduce motion" in the system settings
- **Lists appear row by row** (30 ms apart) the first time you open the Apps page or the status overview
- Catalog: "Install" buttons are now neutral, so the blue accent stays reserved for the one main action on a screen

### Part 3.1: Status, diagnose and a Windows app

- **Status overview** at the top of the overview page: "Everything is running" or how many things need you, with each problem, warning and hint, a link to where you fix it and a diagnose button; refreshes every 15 seconds
- **Diagnose button** for every app and for the whole system: checks Docker, the container, crashes and exit codes, errors in the log, the open port, the web interface, disk space and RAM (system: every app, your links, internet, DNS, disks, RAM, temperature), explains each result in one sentence and offers a fix ("Restart", or a link to the right page)
- **CPU, RAM and disk per app** on the Apps page (every 5 seconds) and in the CPU and RAM detail views
- **Stricter service check**: "reachable" now means "working": a 404 or 502 counts as down and the tile says why ("Antwortet mit Fehler 404", "Zeitüberschreitung", "Verbindung abgelehnt"); a login page (401/403) still counts as working; an app whose container keeps restarting or reports "unhealthy" counts as down right away
- **Crash detection**: an app you did not stop yourself but whose container exited (a crash, or it did not come back after a reboot) now shows up as a problem instead of "stopped"; AdGuard Home now restarts on its own like the other apps (`restart: unless-stopped`, new installs)
- **RAM warning** in the event log when memory crosses its threshold (disk and temperature already had one)
- **Windows app** (`apps/desktop`, Electron): Mainframe in its own window with the logo in the taskbar and a tray icon, a German offline page with automatic retry, and an address switch for the future server; build the installer with `npm run desktop:dist`

### Part 3: Services and network

- **New "Services" tab** with three sections: Services, Devices and Internet
- **Uptime checks**: every installed app and every link you add (http, https or `tcp://host:port`) is checked on a timer (30 s, 1 min or 5 min); each tile shows reachable / unreachable / stopped, response time, uptime for 24 hours and 7 days and 48 half-hour bars; going down and coming back is written to the event log once
- **Network scanner**: finds the devices on your home network (name, maker from the IEEE list, IP, MAC, online/offline), marks phones with a private random address, lets you add a name and a note, and logs "New device on the network" after the first scan; runs automatically every 15 min, 1 h or 6 h, or on demand
- **Internet watcher**: checks the connection every minute, lists outages with start, end and length (a single lost packet is not an outage), and logs when the internet goes down and comes back
- **Speedtest** via Cloudflare's free speed test, on demand or every 6 hours / daily, with a chart for 24 hours or 7 days
- **Two-factor login** (TOTP) in Settings › Account & security: scan a QR code with any authenticator app, confirm with a code, get ten recovery codes that work once each; turning it off needs password and code; the login asks for the code only when it is on
- Settings › Network: new "Monitoring" group for the check interval, automatic scan and speedtest schedule
- Command palette: jump straight to Services, Devices, Internet and Minecraft

### Part 2.1: Details, more apps and remote access

- **Detail view**: click a card (CPU, RAM, temperature, network) for a large chart with its own range switch (15 min up to 7 days), min/average/max, a readout under your finger or mouse, per-core load, CPU info, RAM breakdown and network adapters
- **Process list**: see which programs use the most CPU or RAM right now (grouped by name, e.g. "brave ×20")
- **Temperature history** like CPU and RAM (on Windows the CPU usually does not report a temperature; the Linux server will)
- History is now stored for **7 days** in the database and survives restarts; the small card charts default to the last minute (still adjustable)
- **Warnings**: a disk that is almost full shows a notice on the overview, and crossing a threshold (disk, temperature, RAM) is written to the event log once
- Overview cleaned up: cards no longer stretch, AdGuard moved to its own "Services" section
- **Six new apps** in the catalog: Uptime Kuma, Jellyfin, Navidrome, Vaultwarden, ntfy, Home Assistant
- **Minecraft tab** is back with "Coming soon" and what is planned
- **Phone feels more like an Android app**: a pill behind the active tab, a ripple when you tap, smoother page and settings transitions (all off with "Reduce motion")
- **Remote access with Tailscale**: Settings › Network shows a second QR code for the Tailscale address, so Mainframe works from anywhere without opening router ports
- Settings › Overview: new "Detail view" default range and a "1 min" option for the card charts

### Part 2: Settings, design and phone

- **Settings** in nine panes with search (`Ctrl+,` opens them): device name, start page, time zone; username, password, signed-in devices (sign out one or all others), how long you stay signed in, login history; accent color (six colors), density, live update rate, GB/GiB and MB/s vs. Mbit/s; overview cards (show/hide, reorder), warning thresholds, chart range; network addresses with a QR code for your phone; Docker version, disk usage and clean-up; system info and live event log; settings export/import and full reset (password required)
- Every setting saves instantly and applies live on all open devices
- On the phone, settings work like iOS: list → pane → back
- **Overview**: cards show up immediately at full size with an animated loading bar, so nothing pops in; history charts for CPU, RAM and network (last 15 min, 1 h or 6 h, kept by the server); "High"/"Critical" labels from your thresholds; a clear message if no values arrive
- The overview remembers how many disk cards there are, so the next load keeps the same layout
- Home screen icon on the iPhone is now the Mainframe logo, and it opens full screen like an app
- Navigation shows only what exists (no placeholder pages); short, subtle page transitions that respect "Reduce motion"
- Server: settings stored as one validated object, signed-in device list, login history (last 50), history of live values, event log, Docker usage and clean-up, export/import/reset endpoints

### Windows

- Login now asks for a **username and password**; "Stay signed in" (on by default) keeps you logged in for 30 days, browsers can save the login
- `start-mainframe.cmd`: double-click to start Mainframe on Windows and open it in the browser
- Windows background mode: `scripts/windows/autostart-an.cmd` runs Mainframe without a window and starts it automatically at sign-in; `stoppen.cmd` and `autostart-aus.cmd` stop it or turn it off
- Windows background mode also starts Docker Desktop quietly (no window) and first moves aside leftover socket files that made Docker crash after a restart
- The overview checks every few seconds whether Docker is up and refreshes on its own, no page reload needed

## Part 1: Foundation

- **Security:** closed a login bypass via URL-encoded paths (e.g. `/%61pi/...`); the auth check now uses the matched route
- **Security:** password changes are rate-limited; live connections are cut on logout and password change; app ids and the AdGuard protection switch are strictly validated
- App login details: a key button shows an app's username and password (hidden until you reveal it), and it opens automatically after installing
- A failed install (e.g. port already in use) is rolled back completely, so you can just fix the port and try again
- AdGuard: filter lists now load reliably on Windows (work data in a Docker volume); reinstalling keeps settings and updates the login
- App links ("open") use the address you opened Mainframe with
- New logo (`>m_` with an ice-blue cursor): browser tab icon, home-screen/app icon (web app manifest), sidebar and login screen; Windows `.ico` ready in `assets/brand/`
- Command palette: press Ctrl+K (⌘K on Mac) or tap the search button to jump to pages and start, stop or restart apps
- Apps page: install apps from the catalog, start/stop/restart them, watch live logs, remove them (optionally with their data)
- Renamed the project from Homebase to **Mainframe**
- Live system stats (CPU, RAM, disks, temperature, network) streamed over WebSocket, measured only while someone is watching
- Login with a single admin password, secure session cookie and brute-force protection (5 attempts per minute)
- Config and local SQLite storage
- Project set up: monorepo with server (Node/TypeScript) and shared types
