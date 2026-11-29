import { useEffect, useState } from 'react';
import type { DiscordEvents, DiscordInfo } from '@mainframe/shared';
import { api, errorText } from '../../api/client.ts';
import { Disclosure } from '../../components/Disclosure.tsx';
import { Group, Row, Switch } from '../settings/Row.tsx';

type Ids = Pick<DiscordInfo, 'guildId' | 'statusChannelId' | 'chatChannelId' | 'serverName'>;

const EVENT_SWITCHES: { key: keyof DiscordEvents; label: string; hint: string }[] = [
  { key: 'chat', label: 'Chat aus Minecraft', hint: 'Was im Spiel geschrieben wird, mit Name und Kopf.' },
  { key: 'discordToGame', label: 'Chat aus Discord', hint: 'Nachrichten aus dem Chat-Kanal erscheinen im Spiel mit [Discord] davor.' },
  { key: 'join', label: 'Beitreten', hint: 'Wenn jemand auf den Server kommt.' },
  { key: 'leave', label: 'Verlassen', hint: 'Wenn jemand rausgeht.' },
  { key: 'death', label: 'Tode', hint: 'Mit dem Grund, z. B. „was slain by Zombie“.' },
  { key: 'advancement', label: 'Fortschritte', hint: 'Erfolge wie „Stone Age“.' },
  { key: 'startStop', label: 'Start und Stopp', hint: 'Wenn der Server hoch- oder runterfährt.' },
];

const ID_FIELDS: { key: Exclude<keyof Ids, 'serverName'>; label: string; hint: string }[] = [
  { key: 'guildId', label: 'Server-ID', hint: 'Rechtsklick auf dein Server-Symbol › Server-ID kopieren.' },
  { key: 'statusChannelId', label: 'Status-Kanal', hint: 'Kanal für die Statusnachricht, z. B. 📡mc-status.' },
  { key: 'chatChannelId', label: 'Chat-Kanal', hint: 'Kanal für Chat und Ereignisse, z. B. 💬minecraft-chat.' },
];

const STATE_TEXT: Record<DiscordInfo['state'], string> = {
  off: 'Aus',
  incomplete: 'Es fehlt noch etwas',
  starting: 'Verbindet …',
  connected: 'Verbunden',
  error: 'Keine Verbindung',
};

const ID_RE = /^(\d{17,20})?$/;

export function DiscordPage() {
  const [info, setInfo] = useState<DiscordInfo | null>(null);
  const [ids, setIds] = useState<Ids>({ guildId: '', statusChannelId: '', chatChannelId: '', serverName: '' });
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  const apply = (r: DiscordInfo) => {
    setInfo(r);
    setIds({ guildId: r.guildId, statusChannelId: r.statusChannelId, chatChannelId: r.chatChannelId, serverName: r.serverName });
  };

  useEffect(() => {
    api<DiscordInfo>('/api/discord').then(apply, (e) => setMsg({ text: errorText(e), ok: false }));
  }, []);
  // Während die Verbindung aufgebaut wird, den Zustand nachladen.
  useEffect(() => {
    if (info?.state !== 'starting') return;
    const t = setTimeout(() => api<DiscordInfo>('/api/discord').then(setInfo, () => {}), 2000);
    return () => clearTimeout(t);
  }, [info]);

  // keepDraft: Schalter speichern nur sich selbst; nicht gespeicherte Eingaben bleiben stehen.
  async function call(path: string, init: RequestInit, done: string, keepDraft = false) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<DiscordInfo>(path, init);
      if (keepDraft) setInfo(r);
      else apply(r);
      setMsg({ text: done, ok: true });
      return true;
    } catch (err) {
      setMsg({ text: errorText(err), ok: false });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const dirty = info !== null && (ID_FIELDS.some((f) => ids[f.key].trim() !== info[f.key]) || ids.serverName.trim() !== info.serverName);
  const invalid = ID_FIELDS.some((f) => !ID_RE.test(ids[f.key].trim()));
  const tone = info?.state === 'connected' ? 'ok' : info?.state === 'error' ? 'bad' : 'idle';

  return (
    <div className="stack">
      <Group
        title="Discord-Brücke"
        footer="Der Bot schreibt den Serverstatus in einen Kanal und verbindet den Minecraft-Chat mit Discord. Nachrichten aus Discord tauchen im Spiel mit einem blauen [Discord] davor auf."
      >
        <Row label="Brücke" hint={info?.error ?? undefined}>
          <span className="mc-discord-state" data-tone={tone} role="status">
            <span className="mc-discord-dot" aria-hidden="true" />
            {info ? STATE_TEXT[info.state] : '…'}
          </span>
          <Switch
            label="Discord-Brücke"
            checked={info?.enabled ?? false}
            onChange={(v) => !busy && info && void call('/api/discord', { method: 'PUT', body: JSON.stringify({ enabled: v }) }, v ? 'Eingeschaltet.' : 'Ausgeschaltet.', true)}
          />
        </Row>
      </Group>

      <Group title="Bot">
        {info?.hasToken ? (
          <Row label="Bot-Token" hint="Ist gespeichert. Bleibt nur auf deinem Server und wird nie wieder angezeigt.">
            <button type="button" className="button" disabled={busy} onClick={() => void call('/api/discord/token', { method: 'DELETE' }, 'Token entfernt.')}>
              Token entfernen
            </button>
          </Row>
        ) : (
          <Row label="Bot-Token" id="dc-token" hint="Aus dem Developer Portal unter „Bot“ › „Reset Token“. Bleibt nur auf deinem Server." stacked>
            <form
              className="inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                void call('/api/discord/token', { method: 'PUT', body: JSON.stringify({ token: token.trim() }) }, 'Token gespeichert.').then((ok) => ok && setToken(''));
              }}
            >
              <input id="dc-token" className="input mono" type="password" autoComplete="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)} disabled={busy} />
              <button type="submit" className="button button-primary" disabled={busy || !token.trim()}>Token speichern</button>
            </form>
          </Row>
        )}
      </Group>

      <Group title="Nachrichten" footer="Was die Brücke in den Chat-Kanal schreibt. Die Statusnachricht bleibt immer.">
        {EVENT_SWITCHES.map((e) => (
          <Row key={e.key} label={e.label} hint={e.hint}>
            <Switch
              label={e.label}
              checked={info?.events[e.key] ?? true}
              onChange={(v) => !busy && info && void call('/api/discord', { method: 'PUT', body: JSON.stringify({ events: { [e.key]: v } }) }, v ? `${e.label}: an.` : `${e.label}: aus.`, true)}
            />
          </Row>
        ))}
      </Group>

      <Group title="Statuskarte" footer="Die Beschreibung (MOTD) mit Farben und das Server-Icon kommen von der Seite Aussehen.">
        <Row label="Servername" hint="Steht oben in der Statuskarte. Leer = „Minecraft-Server“." id="dc-name">
          <input id="dc-name" className="input" maxLength={64} placeholder="Minecraft-Server" value={ids.serverName} onChange={(e) => setIds((s) => ({ ...s, serverName: e.target.value }))} disabled={!info || busy} />
        </Row>
      </Group>

      <Group title="Kanäle" footer="In Discord unter Einstellungen › Erweitert den Entwicklermodus einschalten, dann gibt es „ID kopieren“ im Rechtsklick-Menü.">
        {ID_FIELDS.map((f) => (
          <Row key={f.key} label={f.label} hint={f.hint} id={`dc-${f.key}`}>
            <input
              id={`dc-${f.key}`}
              className="input mono"
              inputMode="numeric"
              autoComplete="off"
              value={ids[f.key]}
              onChange={(e) => setIds((s) => ({ ...s, [f.key]: e.target.value }))}
              disabled={!info || busy}
              aria-invalid={!ID_RE.test(ids[f.key].trim()) || undefined}
            />
          </Row>
        ))}
      </Group>

      <div className="mc-save-bar">
        {msg ? (
          <span className={msg.ok ? 'small success' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</span>
        ) : (
          <span className="hint">{invalid ? 'Eine ID hat 17 bis 20 Ziffern.' : dirty ? 'Nicht gespeichert.' : ' '}</span>
        )}
        <div className="toolbar">
          {dirty && <button type="button" className="button" onClick={() => info && apply(info)} disabled={busy}>Verwerfen</button>}
          <button
            type="button"
            className="button button-primary"
            disabled={!dirty || invalid || busy}
            onClick={() => void call('/api/discord', { method: 'PUT', body: JSON.stringify({ ...Object.fromEntries(ID_FIELDS.map((f) => [f.key, ids[f.key].trim()])), serverName: ids.serverName.trim() }) }, 'Gespeichert.')}
          >
            Speichern
          </button>
        </div>
      </div>

      <Disclosure summary="So richtest du den Bot ein">
        <ol className="mc-steps">
          <li>Auf discord.com/developers/applications eine Anwendung anlegen und unter „Bot“ einen Bot erstellen.</li>
          <li>Dort „Message Content Intent“ einschalten, sonst kommen Discord-Nachrichten nicht im Spiel an.</li>
          <li>Unter „OAuth2“ den Bot mit dem Scope „bot“ auf deinen Server einladen.</li>
          <li>Im Status-Kanal braucht er: Kanal ansehen, Nachrichtenverlauf lesen, Nachrichten senden, Links einbetten, Dateien anhängen (für das Server-Icon), Nachrichten anheften. Im Chat-Kanal: Kanal ansehen, Nachrichtenverlauf lesen, Nachrichten senden, Links einbetten, Webhooks verwalten.</li>
          <li>Token und die drei IDs hier eintragen und die Brücke einschalten.</li>
        </ol>
      </Disclosure>
    </div>
  );
}
