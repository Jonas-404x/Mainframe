# Activity timeline ("Aktivität") — design

## Intent

One page that answers "what happened on my server?" without visiting five pages. Jonas wants more
detail instead of empty space, and no filler text. The timeline replaces nothing; it links to the
page where each thing lives.

## Goals

- New top-level navigation item **Aktivität** (`/aktivitaet`), between Übersicht and Dienste.
- One timeline, newest first, grouped by day (Heute, Gestern, then "Montag, 23. November").
- Each entry: icon, short German sentence, time, link to the right page.
- Categories: apps (started, stopped, crashed, restarted by itself), Minecraft (join, leave),
  backups, new devices, internet (gone, back), services (down, up), logins (ok, failed).
- Filter chips by category (server-side filter, so a filtered view never gets empty pages).
- Loads more when scrolling (cursor pagination).
- Live: new entries appear without reload, over the existing WebSocket.

## Non-goals / anti-goals

- No new copies of data that is already stored. No second event table for apps, logins, devices,
  services or internet.
- No tips, no explanatory filler text. An empty list says only that nothing happened.
- Nothing from the timeline reaches the read-only server monitor (kiosk): logins are private.

## Approaches

1. **Make the in-memory event log (`app.events`) persistent and read only that.** Simple query, but
   the log is free text, holds 500 entries and starts empty; history before the change is lost, and
   apps/logins would be stored twice. Rejected.
2. **Merge the existing stores at read time (chosen).** Every category already has a durable source:
   `app_events` (insights), `service_checks`, `net_probes` (+ `outages()`), `devices.first_seen`,
   `login_log`, backup zip files. A feed asks each source for one page and merge-sorts. History
   exists from day one; nothing is duplicated. Only Minecraft joins/leaves have no store, so they get
   a small table (migration v7). `app.events` is used as the live trigger, not as the history.
3. **Client-side merge of the existing endpoints.** No server work, but filters and paging cannot
   work across sources, and the browser would load whole histories. Rejected.

## Design (calls made by the builder are marked *call*)

### Shared types (`packages/shared`)

```ts
type ActivityCategory = 'apps' | 'minecraft' | 'backups' | 'devices' | 'internet' | 'services' | 'logins';
interface ActivityEntry { id: string; at: number; category: ActivityCategory; kind: ActivityKind; text: string; link: string | null }
interface ActivityPage { entries: ActivityEntry[]; next: string | null }
// WsMessage gets { type: 'activity' } — a ping without data.
```

`kind` picks the icon and colour: `app-started`, `app-stopped`, `app-crashed`, `app-restarted`,
`mc-join`, `mc-leave`, `backup`, `device-new`, `net-down`, `net-up`, `svc-down`, `svc-up`,
`login-ok`, `login-failed`.

### Server (`apps/server/src/activity/`)

- `feed.ts`: `createActivityFeed()` with `register(source)`, `page({ cursor, limit, cats })`,
  `notify()` and `onChange(cb)` (debounced 1 s). A source is `{ category, list(untilAt, limit) }`
  and returns up to `limit` entries with `at < untilAt` plus all entries with `at == untilAt`,
  newest first. The feed filters by the compound cursor `(at, id)`, merges, and keeps `limit`.
  Cursor is `"<at>:<id>"`; `next` is the cursor of the last entry, or `null` at the end.
- `sources.ts`: one builder per category, reading the existing tables with their own SQL:
  - apps: `app_events` (14 days), names from the engine, link `/apps`.
  - services: transitions in `service_checks` via `LAG(ok)`; same rule as the checker (a first
    failing check counts as down, a first passing one does not). Names from the services list;
    targets that no longer exist are skipped. Link `/dienste`. (7 days.)
  - internet: `outages(probes)` → a "weg" entry at `from` and a "wieder da (nach N Min.)" entry at
    `to` (none while still open). Link `/dienste/internet`. (7 days.)
  - devices: `first_seen` of devices, except the first-scan baseline (rows with the minimum
    `first_seen`), matching the scanner. Link `/dienste/geraete`.
  - logins: `login_log` (last 50), ok and failed, sentence with the device description. Link
    `/settings/account`.
- Minecraft (registered by the Minecraft plugin through `app.activity`):
  - backups: `listBackups()` of the backup folder (what still exists after rotation). Link
    `/minecraft/backups`.
  - joins/leaves: new table `mc_joins (at, player, kind)`, kept 30 days (*call*). Written by a small
    log follower that reuses `parseMcLine` and follows only new lines (`tail: 0`) so nothing is
    replayed after a restart. Link `/minecraft/spieler`.
- `GET /api/activity?cursor=&limit=&cats=apps,logins` (login required; limit 1–100, default 50).
- Live: `feed.notify()` on `events.onAdd` (services, internet, devices, logins, backups already write
  there), on every `app_events` insert and on every join/leave. Debounced broadcast of
  `{ type: 'activity' }`. Not in the kiosk message types.

### Web (`apps/web/src/pages/Activity.tsx`)

- Chips: Alle, Apps, Minecraft, Backups, Geräte, Internet, Dienste, Anmeldungen (single choice,
  *call*: one category at a time keeps it simple).
- Day headings, rows as links: icon (lucide), sentence, time `HH:MM`.
- Infinite scroll with an `IntersectionObserver` sentinel; a "Mehr laden" button as fallback.
- On `activity` ping: refetch the first page for the current filter and merge by `id`.
- Navigation: icon `History` (*call*; `Activity` is already used by Dienste). Mobile tab bar goes
  to 6 columns. Command palette gets the page.

## Left to the builder

Exact sentences, styling details within the existing card style, test layout.
