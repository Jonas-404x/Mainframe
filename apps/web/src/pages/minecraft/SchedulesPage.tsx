import { Archive, RefreshCw } from 'lucide-react';
import { BroadcastsCard } from './BroadcastsCard.tsx';
import { useEffect, useState, type FormEvent } from 'react';
import type { MinecraftBackups, MinecraftSchedules } from '@mainframe/shared';
import { api, errorText } from '../../api/client.ts';
import { Select } from '../../components/Select.tsx';
import { Switch } from '../settings/Row.tsx';

const KEEP = ['3', '7', '14', '30'].map((v) => ({ value: v, label: `${v} aufheben` }));
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const lastText = (day: string | undefined) => {
  if (!day) return 'Lief noch nie.';
  const [y, m, d] = day.split('-');
  return `Zuletzt am ${d}.${m}.${y}.`;
};

export function SchedulesPage() {
  const [data, setData] = useState<MinecraftBackups | null>(null);
  const [form, setForm] = useState<MinecraftSchedules | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  useEffect(() => {
    api<MinecraftBackups>('/api/minecraft/backups').then(
      (r) => { setData(r); setForm(r.schedules); },
      (e) => setMsg({ text: errorText(e), ok: false }),
    );
  }, []);

  const set = <K extends keyof MinecraftSchedules>(k: K, v: Partial<MinecraftSchedules[K]>) => {
    setMsg(null);
    setForm((f) => (f ? { ...f, [k]: { ...f[k], ...v } } : f));
  };
  const dirty = form && data && JSON.stringify(form) !== JSON.stringify(data.schedules);
  const valid = form && TIME.test(form.backup.time) && TIME.test(form.restart.time);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form || !valid) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ schedules: MinecraftSchedules; lastRun: MinecraftBackups['lastRun'] }>('/api/minecraft/schedules', { method: 'PUT', body: JSON.stringify(form) });
      setData((d) => (d ? { ...d, schedules: r.schedules, lastRun: r.lastRun } : d));
      setForm(r.schedules);
      setMsg({ text: 'Gespeichert.', ok: true });
    } catch (err) {
      setMsg({ text: errorText(err), ok: false });
    } finally {
      setBusy(false);
    }
  }

  if (!form || !data) return msg ? <p className="error" role="alert">{msg.text}</p> : <p className="hint">Wird geladen …</p>;
  return (
    <div className="stack">
    <form className="stack" onSubmit={(e) => void save(e)}>
      <section className="card stack" aria-labelledby="mc-sched-backup">
        <div className="mc-arow">
          <h2 id="mc-sched-backup" className="mc-sched-title"><Archive aria-hidden="true" size={18} />Tägliches Backup</h2>
          <Switch label="Tägliches Backup" checked={form.backup.enabled} onChange={(on) => set('backup', { enabled: on })} />
        </div>
        <div className="mc-sched-row">
          <label className="field">
            <span>Uhrzeit</span>
            <input type="time" value={form.backup.time} onChange={(e) => set('backup', { time: e.target.value })} disabled={!form.backup.enabled} required />
          </label>
          <div className="field">
            <span>Automatische Backups</span>
            <Select ariaLabel="Wie viele aufheben" value={String(form.backup.keep)} options={KEEP.some((k) => k.value === String(form.backup.keep)) ? KEEP : [...KEEP, { value: String(form.backup.keep), label: `${form.backup.keep} aufheben` }]} onChange={(v) => set('backup', { keep: Number(v) })} disabled={!form.backup.enabled} />
          </div>
        </div>
        <p className="hint">
          Sichert die Welt auf die USB-Festplatte, auch wenn gerade jemand spielt. Ältere automatische Backups räumt Mainframe weg, deine eigenen bleiben.
          {' '}{data.diskMounted ? lastText(data.lastRun.backup) : 'Die Festplatte ist gerade nicht eingebunden.'}
        </p>
      </section>

      <section className="card stack" aria-labelledby="mc-sched-restart">
        <div className="mc-arow">
          <h2 id="mc-sched-restart" className="mc-sched-title"><RefreshCw aria-hidden="true" size={18} />Täglicher Neustart</h2>
          <Switch label="Täglicher Neustart" checked={form.restart.enabled} onChange={(on) => set('restart', { enabled: on })} />
        </div>
        <div className="mc-sched-row">
          <label className="field">
            <span>Uhrzeit</span>
            <input type="time" value={form.restart.time} onChange={(e) => set('restart', { time: e.target.value })} disabled={!form.restart.enabled} required />
          </label>
        </div>
        <p className="hint">
          Hält den Server frisch. Spieler bekommen eine Minute vorher eine Nachricht im Chat. Ist der Server aus, bleibt er aus. {lastText(data.lastRun.restart)}
        </p>
      </section>

      <div className="mc-sched-foot">
        {msg && <p className={msg.ok ? 'small success' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
        <button type="submit" className="button button-primary" disabled={busy || !dirty || !valid}>{busy ? '…' : 'Speichern'}</button>
      </div>
    </form>
    <BroadcastsCard />
    </div>
  );
}
