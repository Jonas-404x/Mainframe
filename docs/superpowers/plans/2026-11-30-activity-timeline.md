# Activity timeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new "Aktivität" page: one live, filterable, paged timeline of what happened on the server.

**Architecture:** A server-side feed merges per-category sources that read the existing stores
(no copies). Minecraft registers its own sources from its plugin; only joins/leaves get a new table.
Live updates are a debounced data-less `activity` WebSocket ping; the page refetches its first page.

**Tech Stack:** Fastify 5, node:sqlite, vitest; React 19, react-router, lucide-react, Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-30-activity-timeline-design.md`

## Global Constraints

- UI text German, GitHub texts English. No filler text.
- Public repo: test fixtures use placeholders only (`192.0.2.x`, `AA:BB:CC:…`, player `Steve`).
- `activity` must not be in `KIOSK_TYPES`.
- `limit` 1–100, default 50.

## Review Focus

- Two entries from different sources with the same `at` across a page boundary: neither lost nor doubled.
- Service whose link was deleted: its old checks must not produce entries with an empty name.
- Open internet outage: only the "weg" entry, no "wieder da".
- First network scan: devices found then are not "new".
- Unknown/garbage `cats` or `cursor` values: 400-free, ignored (treated as none).

---

### Task 1: Shared types + feed

**Files:** Modify `packages/shared/src/types.ts`; Create `apps/server/src/activity/feed.ts`; Test `apps/server/test/activity-feed.test.ts`

**Interfaces — Produces:**
- shared: `ActivityCategory`, `ActivityKind`, `ActivityEntry`, `ActivityPage`, `ACTIVITY_CATEGORIES`, WsMessage `{ type: 'activity' }`.
- `interface ActivitySource { category: ActivityCategory; list(untilAt: number, limit: number): ActivityEntry[] | Promise<ActivityEntry[]> }`
- `createActivityFeed(opts?: { debounceMs?: number }): ActivityFeed` with `register(s)`, `page({ cursor: string | null; limit: number; cats: ActivityCategory[] | null }): Promise<ActivityPage>`, `notify()`, `onChange(cb): () => void`.
- `parseCursor(s: unknown): { at: number; id: string } | null`

- [ ] Tests: merge-sorts two sources newest first; `cats` filters; paging with ties at the same `at` returns every entry exactly once (sort key `at` desc, then `id` desc); `next` null at end; a throwing source is skipped; `notify()` x3 → one `onChange` call after debounce.
- [ ] Implement, run `npx vitest run test/activity-feed.test.ts`, commit.

### Task 2: Core sources + route + live

**Files:** Create `apps/server/src/activity/sources.ts`, `apps/server/src/activity/routes.ts`; Modify `apps/server/src/app.ts` (decorate `activity`, register sources, wrap insights `addEvent`, hook `events.onAdd`, broadcast); Test `apps/server/test/activity.test.ts`

**Interfaces — Produces:** `app.activity: ActivityFeed`; `GET /api/activity?cursor&limit&cats`.

- [ ] Tests (seed tables via stores / `db.sql`, then call the route):
  - apps: `crash` with detail `1` → "Nginx ist abgestürzt (Code 1)", kind `app-crashed`, link `/apps`.
  - services: checks ok,fail,fail,ok → `svc-down` then `svc-up`; deleted target skipped.
  - internet: probes ok,fail,fail,ok → `net-down` + `net-up` "Internet wieder da (nach N Min.)"; open outage → only `net-down`.
  - devices: first-scan baseline excluded, later device included.
  - logins: ok + failed rows → `login-ok`, `login-failed`.
  - route needs login (401 without cookie); `cats=logins` only logins; bad cursor ignored.
  - live: `app.events.add(...)` → hub broadcasts `{ type: 'activity' }`; kiosk socket does not get it.
- [ ] Implement, run tests, commit.

### Task 3: Minecraft sources (backups, joins)

**Files:** Modify `apps/server/src/db.ts` (migration v7 `mc_joins (at, player, kind)` + index); Create `apps/server/src/minecraft/joins.ts` (store + follower); Modify `apps/server/src/minecraft/routes.ts` (register backups + joins sources on `app.activity`, start follower); Test `apps/server/test/minecraft-joins.test.ts`

**Interfaces — Produces:** `createJoinStore(db)` `{ add(at, player, kind), list(untilAt, limit), prune(before) }`; `createJoinFollower({ engine, store, onChange })` `{ sync(): Promise<void>, stop() }` reusing `parseMcLine`, `tail: 0` on first follow, re-follow on new `startedAt`.

- [ ] Tests: store add/list order; follower records join/leave from fed lines and calls `onChange`; does not re-follow for the same `startedAt`; backup source maps `listBackups` items to `backup` entries "Backup der Welt world (automatisch)".
- [ ] Implement, run, commit.

### Task 4: Web page + navigation

**Files:** Create `apps/web/src/pages/Activity.tsx`, `apps/web/src/pages/activity-days.ts`; Modify `App.tsx` (route `/aktivitaet`), `layout/Navigation.tsx` (item after Übersicht, icon `History`), `components/CommandPalette.tsx`, `styles/base.css` (6 columns + activity styles); Tests `apps/web/test/activity.test.tsx`, update `layout.test.tsx`.

- [ ] Tests: `dayLabel` → "Heute", "Gestern", "Montag, 23. November"; page renders day headings and linked rows; clicking chip "Anmeldungen" refetches with `cats=logins`; "Mehr laden" fetches with `cursor`; nav lists six items.
- [ ] Implement, run `npm test -w apps/web`, commit.

### Task 5: Docs, full checks, PR

- [ ] README feature list + CHANGELOG entry (English).
- [ ] `npm run typecheck`, `npm test` green; check page in the browser at desktop and 375 px.
- [ ] Push, PR, merge.
