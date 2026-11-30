import { ChevronRight, Download, File, FileText, Folder, FolderPlus, Link2, Pencil, Trash2, Upload } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MinecraftFileEntry } from '@mainframe/shared';
import { api, ApiErrorException, errorText, uploadFile } from '../../api/client.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { dateTime, size } from '../../format.ts';
import { useUrlState } from '../../api/useUrlState.ts';

/** Kleine Dateien in B/kB, sonst wie überall. */
const fileSize = (b: number) => (b < 1000 ? `${b} B` : b < 1_000_000 ? `${Math.round(b / 100) / 10} kB`.replace('.', ',') : size(b));
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const q = (p: string) => encodeURIComponent(p);
const TEXT_EXT = /\.(properties|json|json5|txt|ya?ml|toml|cfg|conf|ini|log|mcmeta|md|csv|sk|js|snbt|lang)$/i;

type Ask = { kind: 'mkdir' } | { kind: 'rename'; entry: MinecraftFileEntry } | { kind: 'delete'; entry: MinecraftFileEntry };

export function FilesPage() {
  // Der Ordner steht in der Adresse (?pfad=…): Zurück führt in den Ordner davor.
  const [dir, setDir] = useUrlState<string>('pfad', '', (v) => !/^\/|\/$|(^|\/)\.\.?(\/|$)/.test(v));
  const [entries, setEntries] = useState<MinecraftFileEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [replace, setReplace] = useState<File[] | null>(null);

  const load = useCallback((d: string) => {
    api<{ path: string; entries: MinecraftFileEntry[] }>(`/api/minecraft/files?path=${q(d)}`).then(
      (r) => { setEntries(r.entries); setError(null); },
      (e) => { setEntries([]); setError(errorText(e)); },
    );
  }, []);
  useEffect(() => { load(dir); }, [dir, load]);

  const go = (d: string) => { setMsg(null); setEntries(null); setDir(d); };
  const crumbs = dir ? dir.split('/') : [];

  async function send(list: File[], overwrite: boolean) {
    for (const f of list) {
      setProgress(0);
      try {
        await uploadFile(`/api/minecraft/files/upload?path=${q(dir)}&name=${q(f.name)}${overwrite ? '&overwrite=1' : ''}`, f, { contentType: 'application/octet-stream', onProgress: setProgress });
        setMsg(list.length === 1 ? `${f.name} ist hochgeladen.` : `${list.length} Dateien sind hochgeladen.`);
      } catch (err) {
        setError(errorText(err));
        break;
      }
    }
    setProgress(null);
    load(dir);
  }

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setMsg(null);
    setError(null);
    const all = Array.from(files);
    if (fileInput.current) fileInput.current.value = '';
    const clash = all.filter((f) => entries?.some((e) => e.name === f.name));
    await send(all.filter((f) => !clash.includes(f)), false);
    if (clash.length) setReplace(clash);
  }

  return (
    <div className="stack">
      <section className="card stack" aria-labelledby="mc-files-title">
        <div className="mc-card-head">
          <h2 id="mc-files-title" className="sr-only">Dateien</h2>
          <nav className="mc-crumbs" aria-label="Ordnerpfad">
            <button type="button" className="mc-crumb" onClick={() => go('')} aria-current={dir === '' ? 'page' : undefined}>Serverordner</button>
            {crumbs.map((c, i) => (
              <span key={i} className="mc-crumb-part">
                <ChevronRight size={14} aria-hidden="true" className="secondary" />
                <button type="button" className="mc-crumb" onClick={() => go(crumbs.slice(0, i + 1).join('/'))} aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{c}</button>
              </span>
            ))}
          </nav>
          <div className="mc-abtns">
            <button type="button" className="button" onClick={() => setAsk({ kind: 'mkdir' })}>
              <FolderPlus size={16} aria-hidden="true" />
              Neuer Ordner
            </button>
            <button type="button" className="button button-primary" onClick={() => fileInput.current?.click()} disabled={progress !== null}>
              <Upload size={16} aria-hidden="true" />
              {progress !== null ? `${Math.round(progress * 100)} %` : 'Hochladen'}
            </button>
            <input ref={fileInput} type="file" multiple hidden onChange={(e) => void upload(e.target.files)} aria-label="Dateien hochladen" />
          </div>
        </div>
        {msg && <p className="small success" role="status">{msg}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {entries === null && <p className="hint">Wird geladen …</p>}
        {entries && entries.length === 0 && !error && <p className="hint">Der Ordner ist leer.</p>}
        {entries && entries.length > 0 && (
          <ul className="mc-files" aria-label="Dateien">
            {entries.map((e) => {
              const p = join(dir, e.name);
              const Icon = e.type === 'dir' ? Folder : e.type === 'link' ? Link2 : TEXT_EXT.test(e.name) ? FileText : File;
              return (
                <li key={e.name} className="mc-file-row">
                  <button
                    type="button"
                    className="mc-file-main"
                    disabled={e.type === 'link'}
                    title={e.type === 'link' ? 'Verknüpfung: öffnet Mainframe aus Sicherheitsgründen nicht' : undefined}
                    onClick={() => (e.type === 'dir' ? go(p) : setOpen(p))}
                  >
                    <Icon size={18} aria-hidden="true" className={e.type === 'dir' ? 'mc-file-dir' : 'secondary'} />
                    <span className="mc-file-name">{e.name}</span>
                  </button>
                  <span className="secondary small mc-num mc-file-meta">{e.size !== null ? fileSize(e.size) : ''}</span>
                  <span className="secondary small mc-num mc-file-meta mc-file-date">{dateTime(Date.parse(e.modified))}</span>
                  <span className="mc-file-actions">
                    {e.type === 'file' && (
                      <a className="button icon-button" href={`/api/minecraft/files/download?path=${q(p)}`} download aria-label={`${e.name} herunterladen`}>
                        <Download size={16} aria-hidden="true" />
                      </a>
                    )}
                    {e.type !== 'link' && (
                      <button type="button" className="button icon-button" onClick={() => setAsk({ kind: 'rename', entry: e })} aria-label={`${e.name} umbenennen`}>
                        <Pencil size={16} aria-hidden="true" />
                      </button>
                    )}
                    <button type="button" className="button icon-button" onClick={() => setAsk({ kind: 'delete', entry: e })} aria-label={`${e.name} löschen`}>
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {open && <EditorDialog path={open} onClose={() => setOpen(null)} onSaved={() => { setMsg(`${open.split('/').at(-1)} ist gespeichert.`); load(dir); }} />}
      {replace && (
        <Dialog title={replace.length === 1 ? `${replace[0]!.name} ersetzen?` : `${replace.length} Dateien ersetzen?`} onClose={() => setReplace(null)}>
          <div className="stack">
            <p className="secondary">{replace.length === 1 ? 'Eine Datei mit diesem Namen gibt es hier schon.' : `Diese Dateien gibt es hier schon: ${replace.map((f) => f.name).join(', ')}.`} Die alte Version ist danach weg.</p>
            <div className="dialog-actions">
              <button type="button" className="button" onClick={() => setReplace(null)}>Behalten</button>
              <button type="button" className="button button-primary" onClick={() => { const r = replace; setReplace(null); void send(r, true); }}>Ersetzen</button>
            </div>
          </div>
        </Dialog>
      )}
      {ask && <AskDialog ask={ask} dir={dir} onClose={() => setAsk(null)} onDone={(text) => { setAsk(null); setMsg(text); load(dir); }} />}
    </div>
  );
}

function EditorDialog({ path, onClose, onSaved }: { path: string; onClose: () => void; onSaved: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const [orig, setOrig] = useState('');
  const [modified, setModified] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [binary, setBinary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [discard, setDiscard] = useState(false);
  const name = path.split('/').at(-1)!;

  useEffect(() => {
    api<{ text: string; modified: string }>(`/api/minecraft/files/content?path=${q(path)}`).then(
      (r) => { setText(r.text); setOrig(r.text); setModified(r.modified); },
      (e) => { setBinary(e instanceof ApiErrorException && (e.status === 415 || e.status === 413)); setError(errorText(e)); },
    );
  }, [path]);

  async function save() {
    if (text === null) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ modified: string }>(`/api/minecraft/files/content?path=${q(path)}`, { method: 'PUT', body: JSON.stringify({ text, modified }) });
      setModified(r.modified);
      setOrig(text);
      onSaved();
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }
  const dirty = text !== null && text !== orig;

  return (
    <Dialog title={name} wide onClose={busy ? () => {} : dirty ? () => setDiscard(true) : onClose}>
      <div className="stack">
        {text === null && !error && <p className="hint">Wird geladen …</p>}
        {text !== null && (
          <textarea
            className="input mono mc-file-editor"
            value={text}
            onChange={(e) => setText(e.target.value)}
            spellCheck={false}
            aria-label={`Inhalt von ${name}`}
            onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); if (dirty) void save(); } }}
          />
        )}
        {error && <p className={binary ? 'secondary' : 'error'} role="alert">{error}</p>}
        {discard ? (
          <div className="dialog-actions">
            <span className="secondary mc-discard-text">Änderungen verwerfen?</span>
            <button type="button" className="button" onClick={() => setDiscard(false)}>Weiter bearbeiten</button>
            <button type="button" className="button button-destructive" onClick={onClose}>Verwerfen</button>
          </div>
        ) : (
        <div className="dialog-actions">
          {binary && (
            <a className="button button-primary" href={`/api/minecraft/files/download?path=${q(path)}`} download>
              <Download size={16} aria-hidden="true" />
              Herunterladen
            </a>
          )}
          <button type="button" className="button" onClick={dirty ? () => setDiscard(true) : onClose} disabled={busy}>{text === null ? 'Schließen' : 'Abbrechen'}</button>
          {text !== null && <button type="button" className="button button-primary" onClick={() => void save()} disabled={busy || !dirty}>{busy ? '…' : 'Speichern'}</button>}
        </div>
        )}
        {text !== null && <p className="hint">Manche Dateien liest der Server nur beim Start. Dann wirkt die Änderung nach einem Neustart.</p>}
      </div>
    </Dialog>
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
        await api('/api/minecraft/files/mkdir', { method: 'POST', body: JSON.stringify({ path: dir, name: name.trim() }) });
        onDone(`Ordner ${name.trim()} ist angelegt.`);
      } else if (ask.kind === 'rename') {
        await api('/api/minecraft/files/rename', { method: 'POST', body: JSON.stringify({ path: join(dir, ask.entry.name), name: name.trim() }) });
        onDone(`Heißt jetzt ${name.trim()}.`);
      } else {
        await api(`/api/minecraft/files?path=${q(join(dir, ask.entry.name))}`, { method: 'DELETE' });
        onDone(`${ask.entry.name} ist gelöscht.`);
      }
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  if (ask.kind === 'delete') {
    const what = ask.entry.type === 'dir' ? 'den Ordner' : 'die Datei';
    return (
      <Dialog title={`${ask.entry.name} löschen?`} onClose={busy ? () => {} : onClose}>
        <div className="stack">
          <p className="secondary">Mainframe löscht {what} endgültig, es gibt keinen Papierkorb.{ask.entry.type === 'dir' ? ' Das geht nur, wenn der Ordner leer ist.' : ''}</p>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="dialog-actions">
            <button type="button" className="button" onClick={onClose} disabled={busy}>Abbrechen</button>
            <button type="button" className="button button-destructive" onClick={() => void run()} disabled={busy}>
              <Trash2 size={16} aria-hidden="true" />
              {busy ? '…' : 'Löschen'}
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
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={255} />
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
