import { Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import type { MinecraftInfo } from '@mainframe/shared';
import { api, errorText } from '../../api/client.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { MemoryField, PerfModsField, TypePicker, VersionField, type ServerType } from '../../components/minecraft/fields.tsx';
import { useMinecraft } from './context.ts';

export function SoftwarePage() {
  const { info } = useMinecraft();
  const [removing, setRemoving] = useState(false);
  return (
    <div className="stack">
      {info && <SoftwareForm key={`${info.serverType}-${info.version}-${info.memory}-${info.perfMods}`} info={info} />}
      <section className="card stack mc-danger" aria-labelledby="mc-danger-title">
        <div>
          <h2 id="mc-danger-title">Gefahrenzone</h2>
          <p className="hint">Entfernt den Server aus Mainframe. Deine Welt bleibt erhalten, außer du wählst ausdrücklich, sie mitzulöschen.</p>
        </div>
        <div>
          <button type="button" className="button button-destructive" onClick={() => setRemoving(true)}>
            <Trash2 aria-hidden="true" size={16} />
            Server löschen
          </button>
        </div>
      </section>
      {removing && <RemoveDialog onClose={() => setRemoving(false)} />}
    </div>
  );
}

/** Typ, Version, RAM und Spar-Mods. Die Welt bleibt, der Container wird neu erzeugt. */
function SoftwareForm({ info }: { info: MinecraftInfo }) {
  const { reload, reloadInfo, reloadStatus, bumpEpoch } = useMinecraft();
  const [serverType, setServerType] = useState<ServerType>(info.serverType);
  const [version, setVersion] = useState(info.version);
  const [memory, setMemory] = useState(info.memory);
  const [perfMods, setPerfMods] = useState(info.perfMods);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  const typeChanged = serverType !== info.serverType;
  const versionChanged = version !== info.version;
  const effectivePerf = serverType === 'FABRIC' && perfMods;
  const dirty = typeChanged || versionChanged || memory !== info.memory || effectivePerf !== info.perfMods;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await api('/api/minecraft/settings', {
        method: 'PUT',
        body: JSON.stringify({ serverType, version, memory, perfMods: effectivePerf }),
      });
      bumpEpoch();
      reloadInfo();
      reloadStatus();
      void reload();
    } catch (err) {
      setMsg({ text: errorText(err), ok: false });
      setBusy(false);
    }
  }

  return (
    <form className="card stack" onSubmit={submit} aria-labelledby="mc-software-title">
      <h2 id="mc-software-title">Server-Software</h2>
      <fieldset className="stack" disabled={busy}>
        <TypePicker value={serverType} onChange={setServerType} />
        <div className="mc-row">
          <VersionField value={version} onChange={setVersion} minVersion={info.version} />
          <MemoryField value={memory} onChange={setMemory} />
        </div>
        {serverType === 'FABRIC' && <PerfModsField checked={perfMods} onChange={setPerfMods} />}
      </fieldset>
      {(typeChanged || versionChanged) && (
        <div className="notice notice-warn">
          <p className="small">
            Deine Welt bleibt erhalten. Eigene {serverType === 'PAPER' ? 'Plugins' : 'Mods'} müssen aber zur neuen
            {typeChanged ? ' Server-Art' : ' Version'} passen, sonst startet der Server nicht.
            {typeChanged && info.serverType === 'PAPER' && ' Nether und End legt Paper in eigenen Ordnern ab: mit Fabric fangen die beiden neu an.'}
          </p>
        </div>
      )}
      {busy && <p className="secondary" role="status">Wird übernommen … der Server startet dafür neu.</p>}
      {msg && <p className={msg.ok ? 'small success' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      <div className="mc-form-actions">
        <button type="submit" className="button button-primary" disabled={!dirty || busy}>
          Übernehmen
        </button>
      </div>
    </form>
  );
}

const CONFIRM_WORD = 'LÖSCHEN';

function RemoveDialog({ onClose }: { onClose: () => void }) {
  const { reload } = useMinecraft();
  const navigate = useNavigate();
  const [deleteData, setDeleteData] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmed = !deleteData || confirm.trim().toUpperCase() === CONFIRM_WORD;

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/apps/minecraft?deleteData=${deleteData}`, { method: 'DELETE' });
      navigate('/minecraft', { replace: true });
      await reload();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <Dialog title="Minecraft-Server löschen?" onClose={busy ? () => {} : onClose}>
      <div className="stack">
        <p className="secondary">Der Server wird gestoppt und entfernt. Ohne Haken bleiben Welt, Mods und Einstellungen liegen: richtest du ihn neu ein, ist alles wieder da.</p>
        <label className="check">
          <input type="checkbox" checked={deleteData} onChange={(e) => setDeleteData(e.target.checked)} disabled={busy} />
          <span>Welt und alle Daten löschen</span>
        </label>
        {deleteData && (
          <label className="field">
            <span>Das geht nicht rückgängig. Tippe {CONFIRM_WORD} zum Bestätigen.</span>
            <input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" disabled={busy} />
          </label>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="button" className="button button-destructive" onClick={() => void remove()} disabled={busy || !confirmed}>
            {deleteData ? 'Alles löschen' : 'Server löschen'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
