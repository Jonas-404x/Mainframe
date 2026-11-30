import { MessageSquareText, Plus, Send, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { broadcastParts, type MinecraftBroadcast } from '@mainframe/shared';
import { api, errorText } from '../../api/client.ts';
import { Select } from '../../components/Select.tsx';
import { Switch } from '../settings/Row.tsx';

const MAX = 10;
const MAX_TEXT = 200;
const EVERY = [
  { value: '15', label: 'alle 15 Minuten' },
  { value: '30', label: 'alle 30 Minuten' },
  { value: '60', label: 'jede Stunde' },
  { value: '120', label: 'alle 2 Stunden' },
  { value: '240', label: 'alle 4 Stunden' },
];

let seq = 0;
const newId = () => `neu-${Date.now().toString(36)}-${(seq++).toString(36)}`;

export function BroadcastsCard() {
  const [saved, setSaved] = useState<MinecraftBroadcast[] | null>(null);
  const [list, setList] = useState<MinecraftBroadcast[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  useEffect(() => {
    api<MinecraftBroadcast[]>('/api/minecraft/broadcasts').then(
      (r) => { setSaved(r); setList(r); },
      (e) => setMsg({ text: errorText(e), ok: false }),
    );
  }, []);

  const edit = (id: string, v: Partial<MinecraftBroadcast>) => {
    setMsg(null);
    setList((l) => l.map((b) => (b.id === id ? { ...b, ...v } : b)));
  };
  const add = () => {
    setMsg(null);
    setList((l) => [...l, { id: newId(), text: '', everyMin: 60, enabled: true }]);
  };
  const remove = (id: string) => {
    setMsg(null);
    setList((l) => l.filter((b) => b.id !== id));
  };

  const dirty = saved !== null && JSON.stringify(list) !== JSON.stringify(saved);
  const valid = list.every((b) => b.text.trim().length > 0 && b.text.length <= MAX_TEXT);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<MinecraftBroadcast[]>('/api/minecraft/broadcasts', { method: 'PUT', body: JSON.stringify(list) });
      setSaved(r);
      setList(r);
      setMsg({ text: 'Gespeichert.', ok: true });
    } catch (err) {
      setMsg({ text: errorText(err), ok: false });
    } finally {
      setBusy(false);
    }
  }

  async function sendNow(text: string) {
    setMsg(null);
    try {
      await api('/api/minecraft/broadcasts/send', { method: 'POST', body: JSON.stringify({ text }) });
      setMsg({ text: 'Im Chat gesendet.', ok: true });
    } catch (err) {
      setMsg({ text: errorText(err), ok: false });
    }
  }

  return (
    <form className="card stack" aria-labelledby="mc-sched-chat" onSubmit={(e) => void save(e)}>
      <h2 id="mc-sched-chat" className="mc-sched-title"><MessageSquareText aria-hidden="true" size={18} />Nachrichten im Chat</h2>
      {saved === null && !msg && <p className="hint">Wird geladen …</p>}
      {saved !== null && list.length === 0 && (
        <p className="hint">Noch keine. Zum Beispiel „Komm auf unseren Discord: …“ jede Stunde.</p>
      )}
      {list.length > 0 && (
        <ul className="mc-bc-list">
          {list.map((b, i) => (
            <li key={b.id} className="mc-bc-row">
              <label className="field mc-bc-text">
                <span className="sr-only">Nachricht {i + 1}</span>
                <input
                  type="text" value={b.text} maxLength={MAX_TEXT} placeholder="Was im Chat stehen soll"
                  onChange={(e) => edit(b.id, { text: e.target.value })}
                />
              </label>
              {b.text.trim() && <ChatPreview text={b.text.trim()} />}
              <div className="mc-bc-controls">
              <Select ariaLabel={`Wie oft Nachricht ${i + 1}`} value={String(b.everyMin)} options={EVERY} onChange={(v) => edit(b.id, { everyMin: Number(v) })} />
              <Switch label={`Nachricht ${i + 1} an`} checked={b.enabled} onChange={(on) => edit(b.id, { enabled: on })} />
              <button type="button" className="button icon-button" aria-label={`Nachricht ${i + 1} jetzt senden`} title="Jetzt senden" disabled={!b.text.trim()} onClick={() => void sendNow(b.text)}>
                <Send aria-hidden="true" size={16} />
              </button>
              <button type="button" className="button icon-button" aria-label={`Nachricht ${i + 1} entfernen`} title="Entfernen" onClick={() => remove(b.id)}>
                <Trash2 aria-hidden="true" size={16} />
              </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="hint">Kommt nur, wenn jemand spielt, und höchstens eine Nachricht alle 2 Minuten.</p>
      <div className="mc-sched-foot">
        {msg && <p className={msg.ok ? 'small success' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
        <button type="button" className="button" onClick={add} disabled={saved === null || list.length >= MAX}><Plus aria-hidden="true" size={16} />Nachricht</button>
        <button type="submit" className="button button-primary" disabled={busy || !dirty || !valid}>{busy ? '…' : 'Speichern'}</button>
      </div>
    </form>
  );
}

/** So sieht die Nachricht im Spiel aus. */
function ChatPreview({ text }: { text: string }) {
  return (
    <p className="mc-chat-preview" aria-label="Vorschau im Spiel">
      {broadcastParts(text).map((p, i) => (
        <span key={i} style={{ color: p.color, fontWeight: p.bold ? 700 : undefined, textDecoration: p.url ? 'underline' : undefined }}>{p.text}</span>
      ))}
    </p>
  );
}
