import { ChevronRight, Download, File, FileArchive, Folder, FolderPlus, HardDrive, Link2, Lock, Pencil, RotateCcw, Trash2, Upload } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import type { FileEntry, FilesUsage, TrashItem } from '@mainframe/shared';
import { api, errorText, uploadFile } from '../api/client.ts';
import { useUrlState } from '../api/useUrlState.ts';
import { Dialog } from '../components/Dialog.tsx';
import { Disclosure } from '../components/Disclosure.tsx';
import './files.css';

const num = (v: number, digits = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
/** „512 B“, „2,5 MB“, „1,5 TB“. */
export function bytes(b: number): string {
  if (b < 1000) return `${b} B`;
  if (b < 1e6) return `${num(b / 1e3)} kB`;
  if (b < 1e9) return `${num(b / 1e6)} MB`;
  if (b < 1e12) return `${num(b / 1e9)} GB`;
  return `${num(b / 1e12)} TB`;
}
const date = (iso: string) => new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const q = (p: string) => encodeURIComponent(p);
const parentOf = (p: string) => p.split('/').slice(0, -1).join('/');

type Ask = { kind: 'mkdir' } | { kind: 'rename'; entry: FileEntry } | { kind: 'delete'; entry: FileEntry };

export function Files() {
  // Ändert sich etwas, laden Papierkorb und Speicherplatz neu.
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);
  return (
    <section className="page">
      <h1>Dateien</h1>
      <StorageCard version={version} />
      <Browser onChange={bump} version={version} />
      <TrashCard version={version} onChange={bump} />
    </section>
  );
}

function StorageCard({ version }: { version: number }) {
  const [u, setU] = useState<FilesUsage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      api<FilesUsage>('/api/files/usage').then(
        (r) => {
          if (stop) return;
          setU(r);
          setError(null);
          // Die Aufteilung rechnet der Server im Hintergrund: so lange nachfragen.
          if (r.computing) timer = setTimeout(load, 3000);
        },
        (e) => !stop && setError(errorText(e)),
      );
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [version]);

  const total = u?.totalBytes ?? 0;
  const used = u?.usedBytes ?? 0;
  const known = (u?.folders ?? []).reduce((s, f) => s + f.bytes, 0);
  const rest = Math.max(0, used - known);
  const pct = (b: number) => (total > 0 ? `${(b / total) * 100}%` : '0%');

  return (
    <section className="card stack" aria-labelledby="fl-storage-title">
      <div className="fl-head">
        <h2 id="fl-storage-title">Speicherplatz</h2>
        {u?.mounted && u.totalBytes !== null && (
          <span className="secondary fl-num">
            {bytes(used)} von {bytes(total)} belegt · <strong className="fl-free fl-nowrap">{bytes(u.freeBytes ?? 0)} frei</strong>
          </span>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {u && !u.mounted && <p className="secondary">Die Festplatte ist nicht angeschlossen.</p>}
      {!u && !error && <div className="fl-bar fl-bar-loading" aria-hidden="true" />}
      {u?.mounted && total > 0 && (
        <>
          <div className="fl-bar" role="img" aria-label={`${bytes(used)} von ${bytes(total)} belegt`}>
            {u.folders.map((f) => (
              <span key={f.name} className={f.readOnly ? 'fl-seg fl-seg-locked' : 'fl-seg fl-seg-own'} style={{ width: pct(f.bytes) }} title={`${f.name}: ${bytes(f.bytes)}`} />
            ))}
            {rest > 0 && <span className="fl-seg fl-seg-rest" style={{ width: pct(rest) }} title={`Sonstiges: ${bytes(rest)}`} />}
          </div>
          <ul className="fl-legend">
            {u.folders.map((f) => (
              <li key={f.name}>
                <span className={f.readOnly ? 'fl-dot fl-seg-locked' : 'fl-dot fl-seg-own'} aria-hidden="true" />
                <span className="fl-legend-name">{f.name}</span>
                {f.readOnly && (
                  <span className="fl-lock secondary small">
                    <Lock size={12} aria-hidden="true" />
                    Nur lesen
                  </span>
                )}
                <span className="secondary fl-num">{bytes(f.bytes)}</span>
              </li>
            ))}
            {rest > 0 && (
              <li>
                <span className="fl-dot fl-seg-rest" aria-hidden="true" />
                <span className="fl-legend-name">Sonstiges</span>
                <span className="secondary fl-num">{bytes(rest)}</span>
              </li>
            )}
          </ul>
          {u.computing && <p className="hint">{u.folders.length ? 'Die Aufteilung wird gerade neu berechnet …' : 'Die Aufteilung nach Ordnern wird berechnet, das dauert bei einer großen Platte ein paar Minuten …'}</p>}
        </>
      )}
    </section>
  );
}

function Browser({ onChange, version }: { onChange: () => void; version: number }) {
  // Der Ordner steht in der Adresse (?pfad=…): Zurück führt in den Ordner davor.
  const [dir, setDir] = useUrlState<string>('pfad', '', (v) => !/^\/|\/$|\\|(^|\/)\.\.?(\/|$)/.test(v));
  const [entries, setEntries] = useState<FileEntry[] | null>(null);
  const [writable, setWritable] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [progress, setProgress] = useState<{ index: number; count: number; fraction: number } | null>(null);
  const [replace, setReplace] = useState<File[] | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback((d: string) => {
    api<{ path: string; writable: boolean; entries: FileEntry[] }>(`/api/files?path=${q(d)}`).then(
      (r) => { setEntries(r.entries); setWritable(r.writable); setError(null); },
      (e) => { setEntries([]); setError(errorText(e)); },
    );
  }, []);
  useEffect(() => { load(dir); }, [dir, load, version]);

  const go = (d: string) => { setMsg(null); setError(null); setEntries(null); setDir(d); };
  const crumbs = dir ? dir.split('/') : [];

  async function send(list: File[], overwrite: boolean) {
    let done = 0;
    for (const [index, f] of list.entries()) {
      setProgress({ index, count: list.length, fraction: 0 });
      try {
        await uploadFile(`/api/files/upload?path=${q(dir)}&name=${q(f.name)}${overwrite ? '&overwrite=1' : ''}`, f, {
          contentType: 'application/octet-stream',
          onProgress: (fraction) => setProgress({ index, count: list.length, fraction }),
        });
        done++;
      } catch (err) {
        setError(`${f.name}: ${errorText(err)}`);
        break;
      }
    }
    if (done) setMsg(done === 1 ? `${list[0]!.name} ist hochgeladen.` : `${done} Dateien sind hochgeladen.`);
    setProgress(null);
    onChange();
  }

  async function upload(files: FileList | File[] | null) {
    if (!files?.length) return;
    setMsg(null);
    setError(null);
    const all = Array.from(files);
    if (fileInput.current) fileInput.current.value = '';
    // Handys nennen Fotos oft gleich (image.jpg): vorher fragen statt überschreiben.
    const clash = all.filter((f) => entries?.some((e) => e.name === f.name));
    const fresh = all.filter((f) => !clash.includes(f));
    if (fresh.length) await send(fresh, false);
    if (clash.length) setReplace(clash);
  }

  const canDrop = writable && progress === null;
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (canDrop) void upload(Array.from(e.dataTransfer.files));
  };

  return (
    <section
      className={dragging ? 'card stack fl-browser fl-dragging' : 'card stack fl-browser'}
      aria-labelledby="fl-files-title"
      onDragOver={(e) => { if (canDrop && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={onDrop}
    >
      <h2 id="fl-files-title" className="sr-only">Ordner</h2>
      <div className="fl-head">
        <nav className="fl-crumbs" aria-label="Ordnerpfad">
          <button type="button" className="fl-crumb" onClick={() => go('')} aria-current={dir === '' ? 'page' : undefined}>
            <HardDrive size={16} aria-hidden="true" />
            Festplatte
          </button>
          {crumbs.map((c, i) => (
            <span key={i} className="fl-crumb-part">
              <ChevronRight size={14} aria-hidden="true" className="secondary" />
              <button type="button" className="fl-crumb" onClick={() => go(crumbs.slice(0, i + 1).join('/'))} aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{c}</button>
            </span>
          ))}
        </nav>
        {writable ? (
          <div className="fl-actions">
            <button type="button" className="button" onClick={() => setAsk({ kind: 'mkdir' })}>
              <FolderPlus size={16} aria-hidden="true" />
              Neuer Ordner
            </button>
            <button type="button" className="button button-primary fl-num" onClick={() => fileInput.current?.click()} disabled={progress !== null}>
              <Upload size={16} aria-hidden="true" />
              {progress === null ? 'Hochladen' : `${progress.count > 1 ? `${progress.index + 1}/${progress.count} · ` : ''}${Math.round(progress.fraction * 100)} %`}
            </button>
            <input ref={fileInput} type="file" multiple hidden onChange={(e) => void upload(e.target.files)} aria-label="Dateien hochladen" />
          </div>
        ) : (
          <span className="badge">
            <Lock size={14} aria-hidden="true" />
            Nur lesen
          </span>
        )}
      </div>
      {progress !== null && <div className="fl-progress" aria-hidden="true"><span style={{ width: `${progress.fraction * 100}%` }} /></div>}
      {msg && <p className="small success" role="status">{msg}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {entries === null && !error && <p className="hint">Wird geladen …</p>}
      {entries && entries.length === 0 && !error && (
        <p className="hint">{writable ? 'Der Ordner ist leer. Lade etwas hoch oder zieh Dateien hierher.' : 'Der Ordner ist leer.'}</p>
      )}
      {entries && entries.length > 0 && (
        <ul className="fl-files" aria-label="Dateien">
          {entries.map((e) => {
            const p = join(dir, e.name);
            const Icon = e.type === 'dir' ? Folder : e.type === 'link' ? Link2 : File;
            const label = (
              <>
                <Icon size={18} aria-hidden="true" className={e.type === 'dir' ? 'fl-icon-dir' : 'secondary'} />
                <span className="fl-name">{e.name}</span>
                {e.readOnly && <Lock size={12} aria-label="Nur lesen" className="secondary fl-row-lock" />}
              </>
            );
            return (
              <li key={e.name} className="fl-row">
                {e.type === 'dir' ? (
                  <button type="button" className="fl-main" onClick={() => go(p)}>{label}</button>
                ) : e.type === 'file' ? (
                  <a className="fl-main" href={`/api/files/download?path=${q(p)}`} download title={`${e.name} herunterladen`}>{label}</a>
                ) : (
                  <span className="fl-main fl-main-off" title="Verknüpfung: öffnet Mainframe aus Sicherheitsgründen nicht">{label}</span>
                )}
                <span className="secondary small fl-num fl-meta">{e.size !== null ? bytes(e.size) : ''}</span>
                <span className="secondary small fl-num fl-meta fl-date">{date(e.modified)}</span>
                <span className="fl-row-actions">
                  {e.type === 'file' && (
                    <a className="button icon-button" href={`/api/files/download?path=${q(p)}`} download aria-label={`${e.name} herunterladen`}>
                      <Download size={16} aria-hidden="true" />
                    </a>
                  )}
                  {e.type === 'dir' && (
                    <a className="button icon-button" href={`/api/files/zip?path=${q(p)}`} download aria-label={`${e.name} als ZIP herunterladen`} title="Als ZIP herunterladen">
                      <FileArchive size={16} aria-hidden="true" />
                    </a>
                  )}
                  {!e.readOnly && e.type !== 'link' && (
                    <button type="button" className="button icon-button" onClick={() => setAsk({ kind: 'rename', entry: e })} aria-label={`${e.name} umbenennen`}>
                      <Pencil size={16} aria-hidden="true" />
                    </button>
                  )}
                  {!e.readOnly && (
                    <button type="button" className="button icon-button" onClick={() => setAsk({ kind: 'delete', entry: e })} aria-label={`${e.name} löschen`}>
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {replace && (
        <Dialog title={replace.length === 1 ? `${replace[0]!.name} ersetzen?` : `${replace.length} Dateien ersetzen?`} onClose={() => setReplace(null)}>
          <div className="stack">
            <p className="secondary">
              {replace.length === 1 ? 'Eine Datei mit diesem Namen gibt es hier schon.' : `Diese Dateien gibt es hier schon: ${replace.map((f) => f.name).join(', ')}.`} Die alte Version ist danach weg.
            </p>
            <div className="dialog-actions">
              <button type="button" className="button" onClick={() => setReplace(null)}>Behalten</button>
              <button type="button" className="button button-primary" onClick={() => { const r = replace; setReplace(null); void send(r, true); }}>Ersetzen</button>
            </div>
          </div>
        </Dialog>
      )}
      {ask && <AskDialog ask={ask} dir={dir} onClose={() => setAsk(null)} onDone={(text) => { setAsk(null); setMsg(text); onChange(); }} />}
    </section>
  );
}

function AskDialog({ ask, dir, onClose, onDone }: { ask: Ask; dir: string; onClose: () => void; onDone: (msg: string) => void }) {
  const [name, setName] = useState(ask.kind === 'rename' ? ask.entry.name : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      if (ask.kind === 'mkdir') {
        await api('/api/files/mkdir', { method: 'POST', body: JSON.stringify({ path: dir, name: name.trim() }) });
        onDone(`Ordner ${name.trim()} ist angelegt.`);
      } else if (ask.kind === 'rename') {
        await api('/api/files/rename', { method: 'POST', body: JSON.stringify({ path: join(dir, ask.entry.name), name: name.trim() }) });
        onDone(`Heißt jetzt ${name.trim()}.`);
      } else {
        await api(`/api/files?path=${q(join(dir, ask.entry.name))}`, { method: 'DELETE' });
        onDone(`${ask.entry.name} liegt im Papierkorb.`);
      }
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  if (ask.kind === 'delete') {
    return (
      <Dialog title={`${ask.entry.name} löschen?`} onClose={busy ? () => {} : onClose}>
        <div className="stack">
          <p className="secondary">{ask.entry.type === 'dir' ? 'Der Ordner kommt mit allem, was drin ist,' : 'Die Datei kommt'} in den Papierkorb. Von dort kannst du sie zurückholen.</p>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="dialog-actions">
            <button type="button" className="button" onClick={onClose} disabled={busy}>Abbrechen</button>
            <button type="button" className="button button-destructive" onClick={() => void run()} disabled={busy}>
              <Trash2 size={16} aria-hidden="true" />
              {busy ? '…' : 'In den Papierkorb'}
            </button>
          </div>
        </div>
      </Dialog>
    );
  }
  const valid = name.trim() !== '' && !/[/\\]/.test(name) && (ask.kind !== 'rename' || name.trim() !== ask.entry.name);
  return (
    <Dialog title={ask.kind === 'mkdir' ? 'Neuer Ordner' : 'Umbenennen'} onClose={busy ? () => {} : onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (valid) void run(); }}>
        <label className="field">
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={255} autoComplete="off" />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose} disabled={busy}>Abbrechen</button>
          <button type="submit" className="button button-primary" disabled={busy || !valid}>{busy ? '…' : ask.kind === 'mkdir' ? 'Anlegen' : 'Umbenennen'}</button>
        </div>
      </form>
    </Dialog>
  );
}

type Purge = { kind: 'one'; item: TrashItem } | { kind: 'all'; count: number };

function TrashCard({ version, onChange }: { version: number; onChange: () => void }) {
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [purge, setPurge] = useState<Purge | null>(null);

  useEffect(() => {
    api<{ items: TrashItem[] }>('/api/files/trash').then(
      (r) => { setItems(r.items); setError(null); },
      (e) => { setItems([]); setError(errorText(e)); },
    );
  }, [version]);

  async function restore(item: TrashItem) {
    setBusy(item.id);
    setError(null);
    try {
      const r = await api<{ path: string }>('/api/files/trash/restore', { method: 'POST', body: JSON.stringify({ id: item.id }) });
      const where = parentOf(r.path);
      setMsg(`${r.path.split('/').at(-1)} ist zurück${where ? ` in ${where}` : ''}.`);
      onChange();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  const count = items?.length ?? 0;
  return (
    <section className="card" aria-label="Papierkorb">
      <Disclosure summary={<span className="fl-trash-summary">
        <Trash2 size={16} aria-hidden="true" />
        Papierkorb
        {count > 0 && <span className="badge fl-num">{count}</span>}
      </span>}>
        <div className="stack fl-trash">
          {msg && <p className="small success" role="status">{msg}</p>}
          {error && <p className="error" role="alert">{error}</p>}
          {items && items.length === 0 && !error && <p className="hint">Der Papierkorb ist leer.</p>}
          {items && items.length > 0 && (
            <>
              <ul className="fl-files" aria-label="Im Papierkorb">
                {items.map((i) => (
                  <li key={i.id} className="fl-row">
                    <span className="fl-main fl-main-off">
                      {i.type === 'dir' ? <Folder size={18} aria-hidden="true" className="fl-icon-dir" /> : <File size={18} aria-hidden="true" className="secondary" />}
                      <span className="fl-name">{i.name}</span>
                    </span>
                    <span className="secondary small fl-meta fl-from" title={`Lag in ${parentOf(i.from) || 'Festplatte'}`}>{parentOf(i.from) || 'Festplatte'}</span>
                    <span className="secondary small fl-num fl-meta fl-date">{date(i.deletedAt)}</span>
                    <span className="fl-row-actions">
                      <button type="button" className="button icon-button" onClick={() => void restore(i)} disabled={busy !== null} aria-label={`${i.name} wiederherstellen`} title="Wiederherstellen">
                        <RotateCcw size={16} aria-hidden="true" />
                      </button>
                      <button type="button" className="button icon-button" onClick={() => setPurge({ kind: 'one', item: i })} disabled={busy !== null} aria-label={`${i.name} endgültig löschen`} title="Endgültig löschen">
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
              <div>
                <button type="button" className="button button-destructive" onClick={() => setPurge({ kind: 'all', count: items.length })}>Papierkorb leeren</button>
              </div>
            </>
          )}
        </div>
      </Disclosure>
      {purge && (
        <PurgeDialog
          purge={purge}
          onClose={() => setPurge(null)}
          onDone={(text) => { setPurge(null); setMsg(text); onChange(); }}
        />
      )}
    </section>
  );
}

function PurgeDialog({ purge, onClose, onDone }: { purge: Purge; onClose: () => void; onDone: (msg: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setBusy(true);
    setError(null);
    try {
      await api(purge.kind === 'all' ? '/api/files/trash?all=1' : `/api/files/trash?id=${q(purge.item.id)}`, { method: 'DELETE' });
      onDone(purge.kind === 'all' ? 'Der Papierkorb ist leer.' : `${purge.item.name} ist endgültig gelöscht.`);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }
  const title = purge.kind === 'all' ? 'Papierkorb leeren?' : `${purge.item.name} endgültig löschen?`;
  return (
    <Dialog title={title} onClose={busy ? () => {} : onClose}>
      <div className="stack">
        <p className="secondary">
          {purge.kind === 'all' ? `${purge.count === 1 ? 'Ein Eintrag wird' : `${purge.count} Einträge werden`} für immer gelöscht.` : 'Das wird für immer gelöscht.'} Das lässt sich nicht rückgängig machen.
        </p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose} disabled={busy}>Abbrechen</button>
          <button type="button" className="button button-destructive" onClick={() => void run()} disabled={busy}>
            <Trash2 size={16} aria-hidden="true" />
            {busy ? '…' : 'Endgültig löschen'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
