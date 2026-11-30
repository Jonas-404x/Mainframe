import { useEffect, useState } from 'react';
import type { DiscordCardKey, DiscordEvents, DiscordInfo } from '@mainframe/shared';
import { api, errorText } from '../../api/client.ts';
import { Disclosure } from '../../components/Disclosure.tsx';
import { Select } from '../../components/Select.tsx';
import { Group, Row, Switch } from '../settings/Row.tsx';

type Ids = Pick<DiscordInfo, 'guildId' | 'statusChannelId' | 'chatChannelId' | 'serverName' | 'address' | 'rules'>;
type IdKey = 'guildId' | 'statusChannelId' | 'chatChannelId';
const EMPTY: Ids = { guildId: '', statusChannelId: '', chatChannelId: '', serverName: '', address: '', rules: '' };

const CARDS: { key: DiscordCardKey; label: string; hint: string }[] = [
  { key: 'willkommen', label: 'Willkommen', hint: 'Begrüßung mit allen Kanälen und der Adresse.' },
  { key: 'regeln', label: 'Regeln', hint: 'Deine Regeln als Liste (unten änderbar).' },
  { key: 'befehle', label: 'Befehle', hint: 'Alle Befehle, damit jeder weiß, was geht.' },
  { key: 'adresse', label: 'Serveradresse', hint: 'Adresse, Version und wie man beitritt.' },
  { key: 'updates', label: 'Updates', hint: 'Wofür der Kanal da ist.' },
  { key: 'screenshots', label: 'Screenshots', hint: 'Wofür der Kanal da ist und wie man Screenshots macht.' },
  { key: 'bestenliste', label: 'Bestenliste', hint: 'Top 5 nach Spielzeit, abgebauten Blöcken und Mob-Kills, aktualisiert sich selbst.' },
  { key: 'systemstatus', label: 'Systemstatus', hint: 'Heimserver: läuft seit, Dienste mit Ampel, freier Speicher.' },
  { key: 'livewerte', label: 'Live-Werte', hint: 'Prozessor, Arbeitsspeicher, Netz und Temperatur, jede Minute neu.' },
  { key: 'meldungen', label: 'Meldungen', hint: 'Warnungen und Fehler von Mainframe, sobald etwas nicht stimmt.' },
  { key: 'protokoll', label: 'Protokoll', hint: 'Alles, was Mainframe tut, gesammelt alle 30 Sekunden.' },
];
const AUTO = '';
const OFF = 'off';

const EVENT_SWITCHES: { key: keyof DiscordEvents; label: string; hint: string }[] = [
  { key: 'chat', label: 'Chat aus Minecraft', hint: 'Was im Spiel geschrieben wird, mit Name und Kopf.' },
  { key: 'discordToGame', label: 'Chat aus Discord', hint: 'Nachrichten aus dem Chat-Kanal erscheinen im Spiel mit [Discord] davor.' },
  { key: 'join', label: 'Beitreten', hint: 'Wenn jemand auf den Server kommt.' },
  { key: 'leave', label: 'Verlassen', hint: 'Wenn jemand rausgeht.' },
  { key: 'death', label: 'Tode', hint: 'Mit dem Grund, z. B. „was slain by Zombie“.' },
  { key: 'advancement', label: 'Fortschritte', hint: 'Erfolge wie „Stone Age“.' },
  { key: 'startStop', label: 'Start und Stopp', hint: 'Wenn der Server hoch- oder runterfährt.' },
];

const ID_FIELDS: { key: IdKey; label: string; hint: string }[] = [
  { key: 'guildId', label: 'Server-ID', hint: 'Rechtsklick auf dein Server-Symbol › Server-ID kopieren.' },
  { key: 'statusChannelId', label: 'Status-Kanal', hint: 'Kanal für die Statusnachricht, z. B. 📡mc-status.' },
  { key: 'chatChannelId', label: 'Chat-Kanal', hint: 'Kanal für Chat und Ereignisse, z. B. 💬minecraft-chat.' },
];

// Wie auf dem Server: Hostname oder IP, optional mit Port.
const ADDRESS_RE = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*(?::\d{1,5})?)?$/;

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
  const [ids, setIds] = useState<Ids>(EMPTY);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  const apply = (r: DiscordInfo) => {
    setInfo(r);
    setIds(Object.fromEntries(Object.keys(EMPTY).map((k) => [k, r[k as keyof Ids] ?? ''])) as Ids);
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

  const dirty = info !== null && (Object.keys(EMPTY) as (keyof Ids)[]).some((k) => ids[k].trim() !== (info[k] ?? ''));
  const badAddress = !ADDRESS_RE.test(ids.address.trim());
  const badRules = ids.rules.length > 1500 || ids.rules.split('\n').length > 20;
  const invalid = ID_FIELDS.some((f) => !ID_RE.test(ids[f.key].trim())) || badAddress || badRules;
  const channelName = (id: string | null | undefined) => (id ? info?.channels?.find((c) => c.id === id)?.name ?? 'unbekannter Kanal' : null);
  const cardOptions = (key: DiscordCardKey) => {
    const auto = channelName(info?.cardChannels[key] && !info.cards[key] ? info.cardChannels[key] : null);
    return [
      { value: AUTO, label: auto ? `Automatisch · #${auto}` : 'Automatisch · keiner gefunden' },
      ...(info?.channels ?? []).map((c) => ({ value: c.id, label: `#${c.name}` })),
      { value: OFF, label: 'Keine Karte' },
    ];
  };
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
        {info?.warnings.map((w) => (
          <Row key={w} label="Hinweis" hint={w}>
            <span className="mc-discord-state" data-tone="idle"><span className="mc-discord-dot" aria-hidden="true" />Prüfen</span>
          </Row>
        ))}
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

      <Group title="Befehle" footer="Alle anderen Befehle lesen nur. /start ist der einzige, der etwas am Server ändert.">
        <Row label="Starten mit /start" hint="Wenn der Server aus ist, kann ihn jeder im Discord mit /start hochfahren. Aus: der Bot sagt, dass du das ausgeschaltet hast.">
          <Switch
            label="Starten mit /start"
            checked={info?.allowStart ?? true}
            onChange={(v) => !busy && info && void call('/api/discord', { method: 'PUT', body: JSON.stringify({ allowStart: v }) }, v ? '/start ist an.' : '/start ist aus.', true)}
          />
        </Row>
      </Group>

      <Group title="Für Spieler" footer="Die Beschreibung (MOTD) mit Farben und das Server-Icon kommen von der Seite Aussehen.">
        <Row label="Servername" hint="Steht oben in der Statuskarte. Leer = „Minecraft-Server“." id="dc-name">
          <input id="dc-name" className="input" maxLength={64} placeholder="Minecraft-Server" value={ids.serverName} onChange={(e) => setIds((s) => ({ ...s, serverName: e.target.value }))} disabled={!info || busy} />
        </Row>
        <Row label="Serveradresse" hint="Für /adresse und die Adress-Karte, z. B. von playit.gg. Leer = „kommt bald“." id="dc-address">
          <input
            id="dc-address"
            className="input mono"
            maxLength={100}
            autoComplete="off"
            spellCheck={false}
            placeholder="mc.beispiel.de"
            value={ids.address}
            onChange={(e) => setIds((s) => ({ ...s, address: e.target.value }))}
            disabled={!info || busy}
            aria-invalid={badAddress || undefined}
          />
        </Row>
      </Group>

      <Group
        title="Info-Karten"
        footer={info?.channels ? 'In jedem Kanal steht oben angeheftet, wofür er da ist. „Automatisch“ sucht einen Kanal mit passendem Namen, z. B. „regeln“ oder „befehle“. Status- und Chat-Kanal bekommen immer eine Karte.' : 'Sobald der Bot verbunden ist, kannst du hier die Kanäle auswählen. Bis dahin sucht er sie automatisch am Namen.'}
      >
        {CARDS.map((c) => (
          <Row key={c.key} label={c.label} hint={c.hint}>
            <Select
              ariaLabel={`Kanal für ${c.label}`}
              value={info?.cards[c.key] ?? AUTO}
              options={cardOptions(c.key)}
              searchable
              disabled={!info?.channels || busy}
              onChange={(v) => info && void call('/api/discord', { method: 'PUT', body: JSON.stringify({ cards: { [c.key]: v } }) }, `${c.label}: gespeichert.`, true)}
            />
          </Row>
        ))}
        <Row label="Regeln" hint="Eine Regel pro Zeile. Leer = Standardregeln (freundlich sein, kein Griefing, keine Cheats, kein Spam, auf Admins hören)." id="dc-rules" stacked>
          <textarea
            id="dc-rules"
            className="input"
            rows={5}
            maxLength={1500}
            value={ids.rules}
            onChange={(e) => setIds((s) => ({ ...s, rules: e.target.value }))}
            disabled={!info || busy}
            aria-invalid={badRules || undefined}
          />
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
          <span className="hint">{badAddress ? 'Adresse wie „mc.beispiel.de“ oder „mc.beispiel.de:25565“.' : badRules ? 'Höchstens 20 Regeln.' : invalid ? 'Eine ID hat 17 bis 20 Ziffern.' : dirty ? 'Nicht gespeichert.' : ' '}</span>
        )}
        <div className="toolbar">
          {dirty && <button type="button" className="button" onClick={() => info && apply(info)} disabled={busy}>Verwerfen</button>}
          <button
            type="button"
            className="button button-primary"
            disabled={!dirty || invalid || busy}
            onClick={() => void call('/api/discord', { method: 'PUT', body: JSON.stringify(Object.fromEntries(Object.entries(ids).map(([k, v]) => [k, v.trim()]))) }, 'Gespeichert.')}
          >
            Speichern
          </button>
        </div>
      </div>

      <Disclosure summary="So richtest du den Bot ein">
        <ol className="mc-steps">
          <li>Auf discord.com/developers/applications eine Anwendung anlegen und unter „Bot“ einen Bot erstellen.</li>
          <li>Dort „Message Content Intent“ einschalten, sonst kommen Discord-Nachrichten nicht im Spiel an.</li>
          <li>Unter „OAuth2“ den Bot mit den Scopes „bot“ und „applications.commands“ auf deinen Server einladen (sonst gibt es keine Befehle wie /stats).</li>
          <li>Im Status-Kanal braucht er: Kanal ansehen, Nachrichtenverlauf lesen, Nachrichten senden, Links einbetten, Dateien anhängen (für das Server-Icon), Nachrichten anheften. Im Chat-Kanal: Kanal ansehen, Nachrichtenverlauf lesen, Nachrichten senden, Links einbetten, Webhooks verwalten, Nachrichten anheften (für die Info-Karte). In allen Kanälen mit Info-Karte (Willkommen, Regeln, Befehle, Adresse, Updates): Kanal ansehen, Nachrichtenverlauf lesen, Nachrichten senden, Links einbetten, Nachrichten anheften. Am einfachsten gibst du dem Bot die Rolle mit diesen Rechten für den ganzen Server.</li>
          <li>Token und die drei IDs hier eintragen und die Brücke einschalten. Die anderen Kanäle findet der Bot selbst.</li>
        </ol>
      </Disclosure>
    </div>
  );
}
