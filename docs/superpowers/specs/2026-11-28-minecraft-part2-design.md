# Minecraft-Server, Teil 2: eigener Bereich, Aussehen, Eigenschaften, Welten

Stand: 2026-11-28. Baut auf Teil 1 auf (`2026-11-28-minecraft-server-design.md`).

## Worum es geht

Jonas will ein Panel wie bei einem bezahlten Hoster (Vorbild: Falix). Teil 1 hatte nur drei Karten auf einer Seite; mit mehr Funktionen wird das unübersichtlich. Teil 2 gibt dem Minecraft-Tab eine eigene zweite Seitenleiste mit Gruppen (Entwurf A, von Jonas gewählt) und bringt die Einstellungen, die man von Hostern kennt: Beschreibung und Icon in der Serverliste, Server-Eigenschaften, Spielregeln, neue Welt, Server löschen.

## Ziele

1. **Zweite Seitenleiste** im Minecraft-Tab (nur wenn ein Server eingerichtet ist). Oben Icon, Name „Minecraft-Server“, Status und Spieler online/max. Gruppen:
   - Server: Übersicht, Konsole, Spieler*
   - Welt: Welten, Backups*, Zeitpläne*
   - Inhalte: Mods, Dateien*
   - Einstellungen: Aussehen, Eigenschaften, Software, Discord*
   (* = ausgegraut mit „Kommt bald“, nicht klickbar.) Jede Seite hat eine eigene Adresse (`/minecraft`, `/minecraft/konsole`, …). Am Handy wird die Leiste zu einer waagerecht wischbaren Reihe oben.
   Start/Stopp/Neustart sitzen oben rechts auf jeder Seite.
2. **Übersicht**: Serverlisten-Vorschau (Icon + Beschreibung so gerendert wie im Spiel), Adresse mit Kopieren, Kacheln Spieler (online/max), TPS, RAM, läuft seit; „Neustart nötig“-Hinweis, wenn Eigenschaften/Aussehen geändert wurden.
3. **Konsole** und **Mods**: wie Teil 1, je eine eigene Seite.
4. **Aussehen**:
   - Beschreibung (MOTD), zwei Zeilen. Knöpfe für die 16 Farben und Fett/Kursiv/Unterstrichen/Durchgestrichen/Zurücksetzen fügen `§`-Codes ein; Eingabe zeigt sie als `&` (lesbar, tippbar), gespeichert wird `§`. Live-Vorschau. Fertige Vorlagen (mind. 6, z. B. „Gold“, „Neon“, „Ruhig“, „Wartung“). Max. 2 Zeilen, max. 120 sichtbare Zeichen pro Zeile.
   - Server-Icon: Bild wählen oder reinziehen, der Browser schneidet es quadratisch und verkleinert es auf 64×64 PNG; Entfernen möglich.
   - Ehrlicher Hinweis: echte Variablen (z. B. Spieler online) kann Vanilla nicht.
5. **Eigenschaften** (`server.properties`), Formular: max. Spieler (1–100), Spielmodus, Schwierigkeit, Hardcore, Whitelist an, Fliegen erlauben, Sichtweite (2–32), Simulationsweite (2–32), Spawn-Schutz (0–64), Pausieren wenn leer (Sekunden, 0 = aus). Speichern schreibt die Datei; wirksam nach Neustart (Hinweis + Knopf).
   **Spielregeln** (sofort wirksam per RCON, nur wenn der Server läuft): PvP, Inventar behalten, Tag-Nacht-Zyklus (`advance_time`), Wetterwechsel (`advance_weather`), Mob-Griefing, Monster spawnen, Fallschaden, Sofort-Respawn, Todesnachrichten, TNT explodiert, Schlafende Spieler in % (0–100). Namen in 26.x sind snake_case (auf dem Server geprüft).
6. **Software**: Typ, Version, RAM, Spar-Mods (bisheriger Dialog als Seite). Darunter **Gefahrenzone**: „Server löschen“ mit Dialog; Haken „Welt und alle Daten löschen“ (Standard aus). Danach zurück zum Einrichten.
7. **Welten**: aktuelle Welt (Name, Größe, Seed falls bekannt). „Neue Welt erzeugen“ mit optionalem Seed: Server stoppen, `world`, `world_nether`, `world_the_end` (bzw. `<level-name>…`) in `<level-name>-alt-<JJJJ-MM-TT-HHmm>` umbenennen, `level-seed` setzen, wieder starten (wenn er lief). Nichts wird gelöscht; alte Welten werden aufgelistet.

## Nicht-Ziele (eigene PRs danach)

playit.gg; Spieler (Skins, Statistiken, Troll-Knöpfe); Backups auf die HDD (`/mnt/hdd/minecraft-backups`) und Zeitpläne; Welt hochladen/wechseln; Dateimanager; Discord (Status-Kanal, Chat-Brücke); dynamische MOTD per Mod; 3D-Weltansicht (Jonas: braucht er nicht).

## Anti-Ziele

- Eine Welt geht verloren (neue Welt löscht nie, Löschen nur mit ausdrücklichem Haken).
- Mainframe schreibt kaputte `server.properties` (Kommentare/Reihenfolge/unbekannte Schlüssel bleiben erhalten; Escapes korrekt).
- Dateien im Container-Ordner werden über Symlinks außerhalb geschrieben (wie Teil 1: lstat, exklusive Hilfsdatei, lchown).

## Bauweise (Claudes Calls)

- **`server.properties` ist die Quelle**, nicht Docker-Umgebungsvariablen: Mainframe liest/schreibt die Datei direkt (Java-Properties-Escapes: `\uXXXX`, `\n`, `\:`, `\=`, `\\`). itzg überschreibt nur Schlüssel, für die es eine Umgebungsvariable gibt; der Katalog setzt keine davon (auf dem Server geprüft: `motd=A Minecraft Server` kommt vom Spiel). Gilt dann auch für den späteren Dateimanager.
- Icon als Datei `/data/server-icon.png`; Server prüft PNG-Signatur und 64×64 im IHDR, max. 256 KB.
- Spielregeln/TPS/Spieler über `rcon-cli` (Teil 1). Antworten parsen: `Game rule <name> is currently set to <wert>`, `There are <n> of a max of <m> players online`, `Average time per tick: <x>ms` → TPS = min(20, 1000/x).
- Läuft seit: `startedAt` aus `engine.inspect`.
- Routen unter `/api/minecraft/…`, alle hinter Login.

## Dem Builder überlassen

Texte im Detail, genaue Vorlagen, Komponenten-Schnitt, Icons der Leiste (lucide).
