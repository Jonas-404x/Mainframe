import { useEffect, useRef, useState } from 'react';
import { Check, Copy, RefreshCw } from 'lucide-react';
import type { DiscordInfo, PlayitInfo, PlayitTunnel } from '@mainframe/shared';
import { api, errorText } from '../../api/client.ts';
import { Disclosure } from '../../components/Disclosure.tsx';
import { Group, Row } from '../settings/Row.tsx';

const STATE_TEXT: Record<string, string> = {
  running: 'Verbunden',
  installing: 'Wird eingerichtet …',
  restarting: 'Startet neu …',
  stopped: 'Gestoppt',
  error: 'Fehler',
};

/** Öffentliche Adresse über playit.gg: Freunde kommen ohne Portfreigabe am Router auf den Server. */
export function InternetPage() {
  const [info, setInfo] = useState<PlayitInfo | null>(null);
  const [discord, setDiscord] = useState<DiscordInfo | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  // Jede Änderung zählt hoch: Antworten älterer Abfragen werden dann verworfen.
  const gen = useRef(0);

  useEffect(() => {
    const mine = gen.current;
    api<PlayitInfo>('/api/minecraft/playit').then((r) => mine === gen.current && setInfo(r), (e) => setMsg({ text: errorText(e), ok: false }));
    api<DiscordInfo>('/api/discord').then(setDiscord, () => {});
  }, []);
  // Solange noch kein Tunnel da ist, ab und zu nachsehen (playit.gg legt ihn erst nach dem Klick dort an).
  const waiting = info?.installed && !info.error && !info.tunnels.some((t) => t.minecraft && !t.disabled);
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => {
      const mine = gen.current;
      api<PlayitInfo>('/api/minecraft/playit').then((r) => mine === gen.current && setInfo(r), () => {});
    }, 15_000);
    return () => clearInterval(t);
  }, [waiting]);

  async function call(path: string, init: RequestInit, done: string) {
    const mine = ++gen.current;
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<PlayitInfo>(path, init);
      if (mine === gen.current) setInfo(r);
      setMsg({ text: done, ok: true });
      return true;
    } catch (err) {
      setMsg({ text: errorText(err), ok: false });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function toDiscord(address: string) {
    setBusy(true);
    setMsg(null);
    try {
      setDiscord(await api<DiscordInfo>('/api/discord', { method: 'PUT', body: JSON.stringify({ address }) }));
      setMsg({ text: 'Die Adresse steht jetzt auch in Discord.', ok: true });
    } catch (err) {
      setMsg({ text: errorText(err), ok: false });
    } finally {
      setBusy(false);
    }
  }

  async function copy(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setMsg({ text: 'Kopieren ging nicht. Markier die Adresse und kopier sie selbst.', ok: false });
    }
  }

  // Nur Minecraft-Java-Tunnel taugen als Adresse für Freunde; andere stehen unten in der Liste.
  const main: PlayitTunnel | undefined = info?.tunnels.find((t) => t.minecraft && t.pointsHere && !t.disabled) ?? info?.tunnels.find((t) => t.minecraft && !t.disabled);
  const others = info?.tunnels.filter((t) => t !== main) ?? [];
  const tone = info?.state === 'running' && !info.error ? 'ok' : info?.error || info?.state === 'error' ? 'bad' : 'idle';

  return (
    <div className="stack">
      {main && (
        <section className="card mc-addr" aria-labelledby="mc-addr-title">
          <span id="mc-addr-title" className="secondary small">Adresse für deine Freunde</span>
          <div className="mc-addr-row">
            <code className="mc-addr-value">{main.address}</code>
            <button type="button" className="button" onClick={() => void copy(main.address)} aria-label="Adresse kopieren">
              {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
              {copied ? 'Kopiert' : 'Kopieren'}
            </button>
          </div>
          <p className="hint">In Minecraft unter Multiplayer › Server hinzufügen eintragen. Klappt von überall, auch ohne dein WLAN.</p>
          {!main.pointsHere && (
            <p className="hint" role="note">Dieser Tunnel zeigt auf {main.local}, dein Server läuft aber auf 127.0.0.1:{info?.gamePort}. Stell das Ziel auf playit.gg um.</p>
          )}
          {discord && discord.address !== main.address && (
            <div>
              <button type="button" className="button" disabled={busy} onClick={() => void toDiscord(main.address)}>In Discord eintragen</button>
            </div>
          )}
        </section>
      )}

      <Group title="playit.gg" footer="playit.gg leitet Verbindungen aus dem Internet zu deinem Server weiter. So braucht es keine Portfreigabe am Router, und deine echte IP bleibt verborgen. Kostenlos.">
        {info?.installed ? (
          <>
            <Row label="Verbindung" hint={info.error ?? undefined}>
              <span className="mc-discord-state" data-tone={tone} role="status">
                <span className="mc-discord-dot" aria-hidden="true" />
                {info.error ? 'Problem' : STATE_TEXT[info.state ?? ''] ?? '…'}
              </span>
            </Row>
            <Row label="Tunnel" hint={!main ? `Noch keiner für Minecraft. Leg auf playit.gg einen Tunnel „Minecraft Java“ an, Ziel 127.0.0.1, Port ${info.gamePort}.` : undefined}>
              <button type="button" className="button" disabled={busy} onClick={() => void call('/api/minecraft/playit?fresh=1', {}, 'Neu geprüft.')}>
                <RefreshCw size={16} aria-hidden="true" />
                Neu prüfen
              </button>
            </Row>
            {others.map((t) => (
              <Row key={t.id} label={t.name ?? 'Weiterer Tunnel'} hint={`${t.disabled ? 'Ausgeschaltet. ' : ''}Ziel ${t.local}`}>
                <code className="mono small">{t.address}</code>
              </Row>
            ))}
            <Row label="Schlüssel" hint="Ist gespeichert. Bleibt nur auf deinem Server und wird nie wieder angezeigt.">
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() => window.confirm('playit.gg trennen? Deine Freunde kommen dann nicht mehr über die Adresse rein.') && void call('/api/minecraft/playit', { method: 'DELETE' }, 'Getrennt.')}
              >
                Trennen
              </button>
            </Row>
          </>
        ) : (
          <Row label="playit-Schlüssel" id="pl-key" hint="Von playit.gg beim Anlegen des Agents (Art: Docker). Bleibt nur auf deinem Server." stacked>
            <form
              className="mc-amsg"
              onSubmit={(e) => {
                e.preventDefault();
                void call('/api/minecraft/playit', { method: 'PUT', body: JSON.stringify({ secretKey: key.trim() }) }, 'Verbunden.').then((ok) => ok && setKey(''));
              }}
            >
              <input id="pl-key" className="input mono" type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} disabled={busy || info === null} />
              <button type="submit" className="button button-primary" disabled={busy || !key.trim()}>{busy ? 'Prüft …' : 'Verbinden'}</button>
            </form>
          </Row>
        )}
      </Group>

      {msg && <span className={msg.ok ? 'small success' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</span>}

      <Disclosure summary="So richtest du playit.gg ein">
        <ol className="mc-steps">
          <li>Auf playit.gg ein kostenloses Konto anlegen.</li>
          <li>Dort einen neuen Agent hinzufügen und als Art „Docker“ wählen. playit.gg zeigt dann einen Schlüssel (SECRET_KEY): den kopieren.</li>
          <li>Den Schlüssel hier eintragen und auf „Verbinden“ klicken. Mainframe prüft ihn und startet den Agent.</li>
          <li>Auf playit.gg beim Agent einen Tunnel anlegen: Typ „Minecraft Java“, lokale Adresse 127.0.0.1, Port {info?.gamePort ?? 25565}.</li>
          <li>Nach ein paar Sekunden steht die Adresse oben. Die gibst du deinen Freunden.</li>
        </ol>
      </Disclosure>
    </div>
  );
}
