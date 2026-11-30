import { ImagePlus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { api, errorText } from '../../api/client.ts';
import {
  centerMotd, fromEditor, gradientLine, isCentered, MOTD_COLORS, MOTD_GRADIENTS, MOTD_FORMATS, MOTD_TEMPLATES, MOTD_WIDTH, motdLineWidth, renderMotd, ServerListPreview,
  toEditor, uncenterMotd, visibleLength,
} from '../../components/minecraft/motd.tsx';
import { Choice } from '../settings/Row.tsx';
import { useMinecraft } from './context.ts';

const MAX_LINE = 120;

/** Bild mittig quadratisch zuschneiden und auf 64 × 64 PNG verkleinern. */
export async function resizeIcon(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('Das Bild ließ sich nicht verkleinern.');
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 64, 64);
  bitmap.close?.();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Das Bild ließ sich nicht verkleinern.'))), 'image/png'));
}

export function AppearancePage() {
  const { icon, reloadIcon, reloadStatus } = useMinecraft();
  const [saved, setSaved] = useState<{ text: string; center: boolean } | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [center, setCenter] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    api<{ values: Record<string, string> }>('/api/minecraft/properties').then(
      (r) => {
        const raw = r.values.motd ?? 'A Minecraft Server';
        // Zentriert gespeichert: im Editor ohne die Leerzeichen davor, die setzt Mainframe beim Speichern neu.
        const c = isCentered(raw);
        const v = toEditor(c ? uncenterMotd(raw) : raw);
        setSaved({ text: v, center: c });
        setText(v);
        setCenter(c);
      },
      (e) => setMsg({ text: errorText(e), ok: false }),
    );
  }, []);

  const lines = (text ?? '').split('\n');
  const tooLong = lines.length > 2 || lines.some((l) => visibleLength(l) > MAX_LINE);
  const dirty = text !== null && saved !== null && (text !== saved.text || center !== saved.center);
  const final = center ? centerMotd(fromEditor(text ?? '')) : fromEditor(text ?? '');
  // Breiter als die Serverliste: Minecraft schneidet den Rest ab.
  const tooWide = lines.some((l) => motdLineWidth(fromEditor(l)) > MOTD_WIDTH);

  function insert(code: string) {
    const el = area.current;
    if (!el || text === null) return;
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const next = text.slice(0, start) + code + text.slice(end);
    setText(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + code.length, start + code.length);
    });
  }

  async function save() {
    if (text === null) return;
    setBusy(true);
    setMsg(null);
    try {
      await api('/api/minecraft/properties', { method: 'PUT', body: JSON.stringify({ motd: final }) });
      setSaved({ text, center });
      setMsg({ text: 'Gespeichert. Wirkt nach einem Neustart.', ok: true });
      reloadStatus();
    } catch (err) {
      setMsg({ text: errorText(err), ok: false });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <section className="card stack" aria-labelledby="mc-motd-title">
        <div>
          <h2 id="mc-motd-title">Beschreibung</h2>
          <p className="hint">Steht in der Serverliste unter dem Namen. Zwei Zeilen, je bis zu {MAX_LINE} Zeichen.</p>
        </div>
        <ServerListPreview motd={final} icon={icon} center={center} />
        <div className="mc-motd-tools">
          <Choice
            label="Ausrichtung"
            value={center ? 'center' : 'left'}
            options={[{ value: 'left', label: 'Linksbündig' }, { value: 'center', label: 'Zentriert' }]}
            onChange={(v) => setCenter(v === 'center')}
          />
        <div className="mc-codes" role="toolbar" aria-label="Farben und Schrift">
          <div className="mc-codes-row">
            {MOTD_COLORS.map(([c, name, hex]) => (
              <button key={c} type="button" className="mc-code mc-code-color" style={{ background: hex }} title={`${name} (&${c})`} aria-label={name} onClick={() => insert(`&${c}`)} />
            ))}
          </div>
          {/* Schrift immer in eigener Reihe unter den Farben, egal wie breit das Fenster ist. */}
          <div className="mc-codes-row">
            {MOTD_FORMATS.map(([c, name]) => (
              <button key={c} type="button" className={`mc-code mc-code-fmt mc-fmt-${c}`} title={`${name} (&${c})`} aria-label={name} onClick={() => insert(`&${c}`)}>
                {c === 'r' ? '↺' : 'A'}
              </button>
            ))}
          </div>
        </div>
        </div>
        <textarea
          ref={area}
          className="input mono mc-motd-input"
            rows={2}
            value={text ?? ''}
            disabled={text === null || busy}
            onChange={(e) => setText(e.target.value)}
            aria-invalid={tooLong || undefined}
            spellCheck={false}
            aria-label="Beschreibung"
          />
        <div className="mc-motd-foot">
          <span className={tooLong || tooWide ? 'small error' : 'hint'}>
            {tooLong
              ? 'Höchstens zwei Zeilen mit je 120 Zeichen.'
              : tooWide
                ? 'Eine Zeile ist breiter als die Serverliste. Minecraft schneidet den Rest ab.'
                : `&-Codes färben den Text · ${lines.map((l) => `${visibleLength(l)}/${MAX_LINE}`).join(', ')}`}
          </span>
          <div className="toolbar">
            {dirty && (
              <button type="button" className="button" onClick={() => { setText(saved!.text); setCenter(saved!.center); }} disabled={busy}>
                Verwerfen
              </button>
            )}
            <button type="button" className="button button-primary" onClick={() => void save()} disabled={!dirty || tooLong || busy}>
              Speichern
            </button>
          </div>
        </div>
        {msg && (
          <p className={msg.ok ? 'small success' : 'error'} role={msg.ok ? 'status' : 'alert'}>
            {msg.text}
          </p>
        )}
        <div className="mc-stack-tight">
          <span className="setting-label">Vorlagen</span>
          <div className="mc-templates">
            {MOTD_TEMPLATES.map((t) => (
              <button key={t.name} type="button" className="mc-template" onClick={() => setText(t.text)} disabled={text === null || busy}>
                <span className="mc-template-name">{t.name}</span>
                <span className="mc-motd mc-motd-small">{renderMotd(fromEditor(t.text), { center })}</span>
              </button>
            ))}
          </div>
        </div>
        <GradientMaker
          disabled={text === null || busy}
          center={center}
          onApply={(line, value) => {
            const cur = (text ?? '').split('\n');
            while (cur.length <= line) cur.push('');
            cur[line] = value;
            setText(cur.slice(0, 2).join('\n'));
          }}
        />
        <p className="hint">Echte Variablen wie „Spieler online“ kann Minecraft hier nicht. Das kommt später über eine Mod.</p>
      </section>

      <IconCard icon={icon} onChanged={() => { reloadIcon(); reloadStatus(); }} />
    </div>
  );
}

function GradientMaker({ disabled, center, onApply }: { disabled: boolean; center: boolean; onApply: (line: number, value: string) => void }) {
  const [word, setWord] = useState('Jonas’ Server');
  const [line, setLine] = useState('0');
  const [bold, setBold] = useState(true);
  const clean = word.replace(/[\r\n]/g, '').slice(0, 40);
  return (
    <div className="mc-stack-tight mc-gradient">
      <span className="setting-label">Farbverlauf</span>
      <div className="mc-gradient-form">
        <label className="field mc-gradient-word">
          <span className="hint">Text</span>
          <input className="input" value={word} maxLength={40} onChange={(e) => setWord(e.target.value)} disabled={disabled} />
        </label>
        <Choice label="Zeile" value={line} options={[{ value: '0', label: 'Zeile 1' }, { value: '1', label: 'Zeile 2' }]} onChange={setLine} />
        <label className="mc-gradient-bold">
          <input type="checkbox" checked={bold} onChange={(e) => setBold(e.target.checked)} disabled={disabled} /> Fett
        </label>
      </div>
      <div className="mc-templates">
        {MOTD_GRADIENTS.map((g) => {
          const value = gradientLine(clean, g.codes, bold);
          return (
            <button key={g.name} type="button" className="mc-template" onClick={() => onApply(Number(line), value)} disabled={disabled || !value} aria-label={`Verlauf ${g.name} in Zeile ${Number(line) + 1}`}>
              <span className="mc-template-name">{g.name}</span>
              <span className="mc-motd mc-motd-small">{renderMotd(fromEditor(value || ' '), { center })}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function IconCard({ icon, onChanged }: { icon: string | null; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function upload(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!file.type.startsWith('image/')) {
      setError('Das ist kein Bild.');
      return;
    }
    setBusy(true);
    try {
      const png = await resizeIcon(file);
      await api('/api/minecraft/icon', { method: 'PUT', body: png, headers: { 'content-type': 'application/octet-stream' } });
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api('/api/minecraft/icon', { method: 'DELETE' });
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void upload(e.dataTransfer.files[0]);
  };

  return (
    <section className="card stack" aria-labelledby="mc-icon-title">
      <div>
        <h2 id="mc-icon-title">Server-Icon</h2>
        <p className="hint">Wird quadratisch zugeschnitten und auf 64 × 64 Pixel verkleinert.</p>
      </div>
      <div
        className="mc-drop mc-icon-drop"
        data-over={over}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
      >
        {icon ? <img src={icon} alt="Aktuelles Server-Icon" width={64} height={64} className="mc-icon-big" /> : <span className="mc-icon-big mc-serverlist-icon-empty" aria-hidden="true" />}
        <span>Bild hierher ziehen oder</span>
        <button type="button" className="button" disabled={busy} onClick={() => input.current?.click()}>
          <ImagePlus aria-hidden="true" size={16} />
          Bild wählen
        </button>
        {icon && (
          <button type="button" className="button" disabled={busy} onClick={() => void remove()}>
            <Trash2 aria-hidden="true" size={16} />
            Entfernen
          </button>
        )}
        <input ref={input} type="file" accept="image/*" hidden onChange={(e) => void upload(e.target.files?.[0])} aria-label="Icon-Datei" />
      </div>
      {busy && <p className="secondary small" role="status">Wird hochgeladen …</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
