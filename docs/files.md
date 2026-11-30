# Files

The **Dateien** page is a file browser for one folder on the server's disk. By default it is the
same folder the [network share](network-share.md) uses (`/mnt/hdd/Mainframe`), so what you see on
the PC as drive `M:` is what you see here, also on a phone.

## What you can do

- Open folders, see size and date, download files (a click on the file).
- Upload one or many files (button, or drag them onto the card). A file with the same name asks
  before it is replaced. Up to 20 GB per file, never more than the free space.
- Create folders and rename items.
- Delete: the item moves into the trash (a hidden `.mainframe-trash` folder inside the share).
  In **Papierkorb** you can restore it or delete it for good. Deleting for good always asks first.
- **Speicherplatz** shows used and free space of the disk and how much each top-level folder of the
  disk takes. Counting a big disk takes a few minutes the first time; the split is kept for
  6 hours (used and free are always live).

## Safety

- Every route needs a Mainframe login.
- Paths are relative to the root. `..`, absolute paths (`/etc`, `C:\`), backslashes and links on
  the way are refused. Links are listed but never opened.
- Everything on the disk outside the share folder is read-only. That is where older data lives that
  Mainframe never touches. It shows up in the storage breakdown with "Nur lesen". If you point the
  root at the whole disk (see below), those folders can be opened and downloaded, but not changed.
- If the disk is not mounted, the page shows "Die Festplatte ist nicht angeschlossen." and writes
  nothing, so no file lands on the system SSD by mistake.
- New files and folders get the owner of the share folder, so Samba can keep writing them.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `MAINFRAME_FILES_ROOT` | `MAINFRAME_SHARE_ROOT` | Root folder of the page |
| `MAINFRAME_SHARE_ROOT` | `/mnt/hdd/Mainframe` | The only writable folder on the disk |
| `MAINFRAME_SHARE_MOUNT` | `/mnt/hdd` | Mount point of the disk |
