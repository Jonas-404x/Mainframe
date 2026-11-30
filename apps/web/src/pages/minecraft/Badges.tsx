import { Pencil, Plus, Tag, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { MinecraftBadge, MinecraftBadges, MinecraftPlayer } from '@mainframe/shared';
import { api, errorText } from '../../api/client.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { MOTD_COLORS } from '../../components/minecraft/motd.tsx';
import { Select } from '../../components/Select.tsx';
import { Switch } from '../settings/Row.tsx';

const HEX = new Map<string, string>(MOTD_COLORS.map(([c, , hex]) => [c, hex]));
// Wie im Server: keine Anführungszeichen, kein §, kein Backslash.
const LABEL = /^[\p{L}\p{N} _\-+!?.:#*&|★☆✦✪❖❤♥♦♠♣⚔⛏☀☠✔✖⚡]{1,16}$/u;

export type BadgeResult = MinecraftBadges & { applied: boolean };

/** [Admin] so, wie es im Spiel vor dem Namen steht, auf dunklem Grund wie die Tab-Liste. */
export function BadgeChip({ badge, name }: { badge: Pick<MinecraftBadge, 'label' | 'color' | 'bold' | 'colorName'>; name?: string }) {
  const color = HEX.get(badge.color) ?? '#ffffff';
  return (
    <span className="mc-badge">
      <span style={{ color, fontWeight: badge.bold ? 700 : 400 }}>[{badge.label}]</span>
      {name !== undefined && <span style={{ color: badge.colorName ? color : '#ffffff' }}> {name}</span>}
    </span>
  );
}

export const badgeOf = (data: MinecraftBadges | null, uuid: string): MinecraftBadge | null => {
  const a = data?.players[uuid];
  return a ? data!.badges.find((b) => b.id === a.badge) ?? null : null;
};

const appliedText = (applied: boolean) => (applied ? 'Gespeichert, im Spiel sofort sichtbar.' : 'Gespeichert. Im Spiel erscheint es beim nächsten Start.');

/** Liste der Badges mit Anlegen, Ändern und Löschen. */
export function BadgeManager({ data, players, onSaved }: { data: MinecraftBadges | null; players: MinecraftPlayer[]; onSaved: (r: BadgeResult) => void }) {
  const [edit, setEdit] = useState<Partial<MinecraftBadge> | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const badges = data?.badges ?? [];
  const holders = (id: string) => Object.values(data?.players ?? {}).filter((a) => a.badge === id).map((a) => a.name);

  if (!data) return <p className="hint">Wird geladen …</p>;
  return (
    <div className="stack">
      {badges.length === 0 ? (
        <div className="mc-pempty stack">
          <p className="hint">Badges stehen im Spiel vor dem Namen, etwa <BadgeChip badge={{ label: 'Admin', color: 'c', bold: true, colorName: false }} name="Steve" />. Leg eins an und gib es dann einem Spieler.</p>
        </div>
      ) : (
        <ul className="mc-badgelist" aria-label="Badges">
          {badges.map((b) => {
            const who = holders(b.id);
            return (
              <li key={b.id} className="mc-iprow">
                <BadgeChip badge={b} />
                <span className="mc-iptext">
                  <span className="secondary small">{who.length === 0 ? 'Noch niemand' : who.slice(0, 4).join(', ') + (who.length > 4 ? ` und ${who.length - 4} weitere` : '')}</span>
                </span>
                <button type="button" className="button" onClick={() => { setMsg(null); setEdit(b); }} aria-label={`${b.label} bearbeiten`}>
                  <Pencil size={16} aria-hidden="true" />
                  Bearbeiten
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div>
        <button type="button" className="button button-primary" disabled={badges.length >= 20} onClick={() => { setMsg(null); setEdit({ label: '', color: 'c', bold: true, colorName: false }); }}>
          <Plus size={16} aria-hidden="true" />
          Neues Badge
        </button>
      </div>
      {msg && <p className="small success" role="status">{msg}</p>}
      {edit && (
        <BadgeDialog
          badge={edit}
          example={players[0]?.name ?? 'Steve'}
          holders={edit.id ? holders(edit.id).length : 0}
          onClose={() => setEdit(null)}
          onSave={async (next, remove) => {
            const list = remove
              ? badges.filter((b) => b.id !== edit.id)
              : edit.id ? badges.map((b) => (b.id === edit.id ? { ...b, ...next } : b)) : [...badges, next];
            const r = await api<BadgeResult>('/api/minecraft/badges', { method: 'PUT', body: JSON.stringify({ badges: list }) });
            onSaved(r);
            setMsg(remove ? `„${edit.label}“ ist gelöscht.` : appliedText(r.applied));
            setEdit(null);
          }}
        />
      )}
    </div>
  );
}

function BadgeDialog({ badge, example, holders, onClose, onSave }: {
  badge: Partial<MinecraftBadge>; example: string; holders: number; onClose: () => void;
  onSave: (b: Partial<MinecraftBadge>, remove?: boolean) => Promise<void>;
}) {
  const [label, setLabel] = useState(badge.label ?? '');
  const [color, setColor] = useState(badge.color ?? 'c');
  const [bold, setBold] = useState(badge.bold ?? true);
  const [colorName, setColorName] = useState(badge.colorName ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const trimmed = label.trim();
  const valid = LABEL.test(trimmed);

  async function submit(remove = false) {
    setBusy(true);
    setError(null);
    try {
      await onSave({ ...(badge.id ? { id: badge.id } : {}), label: trimmed, color, bold, colorName }, remove);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  if (confirmDelete) {
    return (
      <Dialog title={`„${badge.label}“ löschen?`} onClose={busy ? () => {} : onClose}>
        <div className="stack">
          <p className="secondary">{holders === 0 ? 'Niemand hat dieses Badge.' : holders === 1 ? 'Ein Spieler verliert dieses Badge.' : `${holders} Spieler verlieren dieses Badge.`}</p>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="dialog-actions">
            <button type="button" className="button" onClick={() => setConfirmDelete(false)} disabled={busy}>Abbrechen</button>
            <button type="button" className="button button-destructive" onClick={() => void submit(true)} disabled={busy}>
              <Trash2 size={16} aria-hidden="true" />
              {busy ? '…' : 'Löschen'}
            </button>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title={badge.id ? 'Badge bearbeiten' : 'Neues Badge'} onClose={busy ? () => {} : onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (valid) void submit(); }}>
        <div className="mc-badge-preview" aria-label="Vorschau">
          <BadgeChip badge={{ label: trimmed || 'Name', color, bold, colorName }} name={example} />
        </div>
        <label className="field">
          <span>Name</span>
          <input value={label} maxLength={16} placeholder="z. B. Admin" onChange={(e) => setLabel(e.target.value)} aria-invalid={(trimmed !== '' && !valid) || undefined} />
        </label>
        {trimmed !== '' && !valid && <p className="error small" role="alert">Bis 16 Zeichen, ohne Anführungszeichen, § und \.</p>}
        <div className="field">
          <span id="mc-badge-color">Farbe</span>
          <div className="mc-codes-row" role="radiogroup" aria-labelledby="mc-badge-color">
            {MOTD_COLORS.map(([c, name, hex]) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={color === c}
                className="mc-code mc-code-color mc-badge-swatch"
                style={{ background: hex }}
                title={name}
                aria-label={name}
                onClick={() => setColor(c)}
              />
            ))}
          </div>
        </div>
        <div className="mc-arow">
          <span>Fett</span>
          <Switch label="Fett" checked={bold} onChange={setBold} />
        </div>
        <div className="mc-arow">
          <span>Name auch in der Farbe</span>
          <Switch label="Name auch in der Farbe" checked={colorName} onChange={setColorName} />
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions">
          {badge.id && (
            <button type="button" className="button button-destructive mc-badge-delete" onClick={() => setConfirmDelete(true)} disabled={busy}>
              <Trash2 size={16} aria-hidden="true" />
              Löschen
            </button>
          )}
          <button type="button" className="button" onClick={onClose} disabled={busy}>Abbrechen</button>
          <button type="submit" className="button button-primary" disabled={busy || !valid}>{busy ? '…' : 'Speichern'}</button>
        </div>
      </form>
    </Dialog>
  );
}

/** Auswahl im Spieler-Detail. Geht auch bei gestopptem Server; im Spiel wirkt es dann beim Start. */
export function BadgePicker({ player, data, onSaved, onManage }: {
  player: MinecraftPlayer; data: MinecraftBadges | null; onSaved: (r: BadgeResult) => void; onManage: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const current = data?.players[player.uuid]?.badge ?? '';
  const badges = data?.badges ?? [];

  async function pick(id: string) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<BadgeResult>(`/api/minecraft/players/${player.uuid}/badge`, { method: 'PUT', body: JSON.stringify({ badge: id || null }) });
      onSaved(r);
      setMsg({ text: appliedText(r.applied), ok: true });
    } catch (err) {
      setMsg({ text: errorText(err), ok: false });
    } finally {
      setBusy(false);
    }
  }

  const badge = badgeOf(data, player.uuid);
  return (
    <div className="mc-agroup">
      <h4 className="mc-agroup-title">Badge</h4>
      {badges.length === 0 ? (
        <div className="mc-arow">
          <span className="hint">Noch keine Badges angelegt.</span>
          <button type="button" className="button" onClick={onManage}>
            <Tag size={16} aria-hidden="true" />
            Badges anlegen
          </button>
        </div>
      ) : (
        <>
          <div className="mc-badge-pick">
            <Select
              ariaLabel="Badge"
              value={current}
              options={[{ value: '', label: 'Kein Badge' }, ...badges.map((b) => ({ value: b.id, label: b.label }))]}
              onChange={(v) => void pick(v)}
              disabled={busy || data === null}
            />
            {badge && <BadgeChip badge={badge} name={player.name} />}
          </div>
        </>
      )}
      {msg && <p className={msg.ok ? 'small success' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
    </div>
  );
}
