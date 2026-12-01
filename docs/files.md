# Files

The **Dateien** page is a file browser for the server's disk. By default it shows the whole disk
(`/mnt/hdd`): the folder the [network share](network-share.md) uses (`Mainframe`, drive `M:` on the
PC) can be changed, everything else on the disk can be opened and downloaded but not changed.

## What you can do

- Open folders, see size and date, download files (a click on the file).
- Download a whole folder as a ZIP (the archive button on the folder row), also in read-only
  folders. It is streamed without compression, so big folders start at once.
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
  Mainframe never touches. Those folders show a lock and "Nur lesen": you can open them and
  download every file, but not upload, rename or delete anything there.
- If the disk is not mounted, the page shows "Die Festplatte ist nicht angeschlossen." and writes
  nothing, so no file lands on the system SSD by mistake.
- New files and folders get the owner of the share folder, so Samba can keep writing them.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `MAINFRAME_FILES_ROOT` | `MAINFRAME_SHARE_MOUNT` | Root folder of the page |
| `MAINFRAME_SHARE_ROOT` | `/mnt/hdd/Mainframe` | The only writable folder on the disk |
| `MAINFRAME_SHARE_MOUNT` | `/mnt/hdd` | Mount point of the disk |
