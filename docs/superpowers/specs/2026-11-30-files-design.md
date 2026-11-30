# Files ("Dateien") — design

## Intent

A new top-level page **Dateien** in Mainframe: a file browser for the folder on the server's USB
disk that the Samba share `Mainframe` already exposes. It lets the owner reach those files from any
browser, including a phone, without the Windows share: list, download, upload, new folder, rename,
delete into a trash, and see how full the disk is.

## Goals

- List folders and files (name, size, date) of a configurable root, default = the share folder
  (`MAINFRAME_FILES_ROOT`, default `shareRoot`, i.e. `/mnt/hdd/Mainframe`).
- Download files, upload files (multiple, with progress, works from a phone file picker).
- Create folders, rename items.
- Delete moves items into a trash (`<root>/.mainframe-trash`). The trash view can restore items or
  delete them for good; deleting for good always asks first.
- A storage bar: used and free on the disk, broken down by top-level folder of the disk.

## Non-goals

- No text editor, no previews, no search, no sharing links, no drag-and-drop between folders (move).
- No access for anyone but a logged-in Mainframe user (the global `/api` auth guard covers it).

## Anti-goals / hard rules

- Nobody escapes the root: `..`, absolute paths (`/etc`, `C:\`, `\\host\x`), backslashes, null
  bytes and symlinks anywhere on the path are rejected. Links are listed but never followed, opened,
  renamed through or deleted through. Tests cover each case.
- The existing data on the disk outside the share folder (the backups at the disk's top level) is
  never written. If the root is ever set to the whole disk, every top-level entry except the share
  folder and the trash is read-only: listed, browsable and downloadable, but no upload, mkdir,
  rename or delete inside or on it. The server enforces this; the UI only hides the buttons.
- If the disk is not mounted, every write is refused (otherwise files would land on the SSD).
- New files and folders get the owner of the root folder (Mainframe runs as root; ntfs3 would
  otherwise give them to root and Samba could no longer write there).

## Approaches

1. **Reuse the Minecraft file-browser primitives (picked).** `splitPath`, `checkName`, `listDir`,
   `openForDownload`, `uploadFile`, `makeDir` and the symlink checks already exist and are tested.
   A new `files/` module adds trash, a generic rename, read-only rules, mount check and the usage
   scan. Low risk, consistent behaviour.
2. Copy and adapt the Minecraft code into a new module. More freedom, but two copies of the
   security-critical path checks to keep in sync. Rejected.
3. A generic library (e.g. a WebDAV server). Big dependency, its own auth and path rules to audit,
   doesn't fit the existing card UI. Rejected.

## Design

Server (`apps/server/src/files/`):

- `config.ts` gets `filesRoot`.
- `service.ts`: `createFilesService({ root, mount, shareRoot, sys })` where `sys` gives
  `isMounted(mount)` and `statfs(mount)` (fakeable in tests). Functions: `list`, `download`,
  `upload`, `mkdir`, `rename`, `trash`, `trashList`, `restore`, `purge`, `emptyTrash`, `usage`.
- Read-only rule: resolve `path.join(root, first part)`; it is read-only when it sits directly under
  the mount and is not the share folder (and not the trash). Each listed entry carries `readOnly`.
- Trash: `<root>/.mainframe-trash/<id>` (the moved item) plus `<id>.json`
  (`{ name, from, deletedAt, type, size }`). Restore renames back; if the name is taken, it becomes
  `Name (wiederhergestellt)`. Purge checks with `lstat` and removes with `fs.rm` (which unlinks links,
  never follows them).
- Usage: `statfs` gives used/free at once. A background walk (lstat only, no links, one file system)
  sums each top-level folder of the disk; cached for 10 minutes, `computing: true` until ready.
- Upload limit for this route: 20 GB per file, and never more than the free space.
- Routes: `GET /api/files`, `GET /api/files/download`, `PUT /api/files/upload`,
  `POST /api/files/mkdir`, `POST /api/files/rename`, `DELETE /api/files` (→ trash),
  `GET /api/files/trash`, `POST /api/files/trash/restore`, `DELETE /api/files/trash` (one id, or all
  with `all=1`), `GET /api/files/usage`. Each writes an event log line.

Web (`apps/web/src/pages/Files.tsx`):

- Nav item "Dateien" (lucide `FolderOpen`) before Einstellungen, route `/dateien`, command palette
  entry.
- Storage card on top (segmented bar per top-level folder, legend with sizes, free space), then the
  browser card with breadcrumbs, "Neuer Ordner", "Hochladen", rows with download / rename / delete,
  a lock badge on read-only items, then a collapsible "Papierkorb" card.
- German texts, existing card/button/dialog classes, ui-polish pass.

## Calls made by the builder (not asked)

- The default root does not contain the backup folders, so they never show up in the browser by
  default; they show up read-only in the storage breakdown. Setting the root to the whole disk makes
  them visible and read-only in the browser too.
- Trash lives inside the root (same file system, so a plain rename works) and is hidden by the
  existing `.mainframe-` rule (also from rename targets).
- Upload limit 20 GB per file.
