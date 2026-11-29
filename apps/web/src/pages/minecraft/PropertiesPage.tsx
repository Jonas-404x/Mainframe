import { useEffect, useState } from 'react';
import { api, ApiErrorException, errorText } from '../../api/client.ts';
import { Group, Row, Switch } from '../settings/Row.tsx';
import { useMinecraft } from './context.ts';

type Values = Record<string, string>;

const NUMBERS: { key: string; label: string; hint: string; min: number; max: number }[] = [
  { key: 'max-players', label: 'Max. Spieler', hint: 'Wie viele gleichzeitig drauf dürfen.', min: 1, max: 100 },
  { key: 'view-distance', label: 'Sichtweite', hint: 'In Chunks. Weniger spart RAM und CPU.', min: 2, max: 32 },
  { key: 'simulation-distance', label: 'Simulationsweite', hint: 'Wie weit Tiere, Pflanzen und Redstone weiterlaufen.', min: 2, max: 32 },
  { key: 'spawn-protection', label: 'Spawn-Schutz', hint: 'Blöcke um den Spawn, die nur Admins abbauen dürfen. 0 = aus.', min: 0, max: 64 },
  { key: 'pause-when-empty-seconds', label: 'Pausieren wenn leer', hint: 'Sekunden ohne Spieler, bis die Welt anhält. 0 oder -1 = nie.', min: -1, max: 86400 },
];

const SWITCHES: { key: string; label: string; hint: string }[] = [
  { key: 'hardcore', label: 'Hardcore', hint: 'Wer stirbt, ist raus. Gilt erst in einer neuen Welt richtig.' },
  { key: 'white-list', label: 'Whitelist', hint: 'Nur freigeschaltete Spieler kommen rein (/whitelist add Name).' },
  { key: 'allow-flight', label: 'Fliegen erlauben', hint: 'Sonst wirft der Server Spieler raus, die fliegen (z. B. mit Mods).' },
];

const GAMEMODES = [['survival', 'Überleben'], ['creative', 'Kreativ'], ['adventure', 'Abenteuer'], ['spectator', 'Zuschauer']] as const;
const DIFFICULTIES = [['peaceful', 'Friedlich'], ['easy', 'Leicht'], ['normal', 'Normal'], ['hard', 'Schwer']] as const;

export const RULE_LABELS: { name: string; label: string; hint?: string }[] = [
  { name: 'pvp', label: 'PvP', hint: 'Spieler können sich gegenseitig schaden.' },
  { name: 'keep_inventory', label: 'Inventar behalten', hint: 'Nach dem Tod bleiben Sachen und XP.' },
  { name: 'advance_time', label: 'Tag-Nacht-Zyklus' },
  { name: 'advance_weather', label: 'Wetterwechsel' },
  { name: 'mob_griefing', label: 'Mob-Griefing', hint: 'Creeper sprengen Blöcke, Endermen nehmen welche mit.' },
  { name: 'spawn_monsters', label: 'Monster spawnen' },
  { name: 'fall_damage', label: 'Fallschaden' },
  { name: 'immediate_respawn', label: 'Sofort-Respawn', hint: 'Ohne Todesbildschirm.' },
  { name: 'show_death_messages', label: 'Todesnachrichten im Chat' },
  { name: 'tnt_explodes', label: 'TNT explodiert' },
];

export function PropertiesPage() {
  const { reloadStatus } = useMinecraft();
  const [saved, setSaved] = useState<Values | null>(null);
  const [draft, setDraft] = useState<Values>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  useEffect(() => {
    api<{ values: Values }>('/api/minecraft/properties').then(
      (r) => setSaved(r.values),
      (e) => setMsg({ text: errorText(e), ok: false }),
    );
  }, []);

  const value = (k: string) => draft[k] ?? saved?.[k] ?? '';
  const set = (k: string, v: string) => setDraft((d) => ({ ...d, [k]: v }));
  const changes = Object.fromEntries(Object.entries(draft).filter(([k, v]) => v !== (saved?.[k] ?? '')));
  const dirty = Object.keys(changes).length > 0;
  // Nur Geändertes prüfen: was schon in der Datei steht, darf so bleiben.
  const invalid = NUMBERS.some((n) => {
    if (!(n.key in changes)) return false;
    const v = changes[n.key];
    const x = Number(v);
    return !Number.isInteger(x) || x < n.min || x > n.max;
  });

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      await api('/api/minecraft/properties', { method: 'PUT', body: JSON.stringify(changes) });
      setSaved((s) => ({ ...s, ...changes }));
      setDraft({});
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
      <Group title="Server-Eigenschaften" footer="Steht in server.properties. Wirkt nach einem Neustart.">
        <Row label="Spielmodus" id="mc-gamemode">
          <select id="mc-gamemode" className="input" value={value('gamemode')} disabled={!saved || busy} onChange={(e) => set('gamemode', e.target.value)}>
            {GAMEMODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Row>
        <Row label="Schwierigkeit" id="mc-difficulty">
          <select id="mc-difficulty" className="input" value={value('difficulty')} disabled={!saved || busy} onChange={(e) => set('difficulty', e.target.value)}>
            {DIFFICULTIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Row>
        {NUMBERS.map((n) => (
          <Row key={n.key} label={n.label} hint={n.hint} id={`mc-${n.key}`}>
            <input
              id={`mc-${n.key}`}
              type="number"
              inputMode="numeric"
              className="input input-number"
              min={n.min}
              max={n.max}
              value={value(n.key)}
              disabled={!saved || busy}
              onChange={(e) => set(n.key, e.target.value)}
            />
          </Row>
        ))}
        {SWITCHES.map((s) => (
          <Row key={s.key} label={s.label} hint={s.hint}>
            <Switch label={s.label} checked={value(s.key) === 'true'} onChange={(v) => saved && !busy && set(s.key, String(v))} />
          </Row>
        ))}
      </Group>
      <div className="mc-save-bar">
        {msg ? (
          <span className={msg.ok ? 'small success' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</span>
        ) : (
          <span className="hint">{invalid ? 'Eine Zahl liegt außerhalb des erlaubten Bereichs.' : dirty ? 'Nicht gespeichert.' : ' '}</span>
        )}
        <div className="toolbar">
          {dirty && <button type="button" className="button" onClick={() => setDraft({})} disabled={busy}>Verwerfen</button>}
          <button type="button" className="button button-primary" onClick={() => void save()} disabled={!dirty || invalid || busy}>Speichern</button>
        </div>
      </div>

      <GameRules />
    </div>
  );
}

function GameRules() {
  const { app, logEpoch } = useMinecraft();
  const running = app.state === 'running';
  const [rules, setRules] = useState<Values | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [sleep, setSleep] = useState<string | null>(null);

  useEffect(() => {
    setRules(null);
    if (!running) return;
    setError(null);
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Docker meldet „läuft“, bevor RCON bereit ist: dann alle paar Sekunden neu fragen.
    const load = () =>
      api<Values>('/api/minecraft/gamerules').then(
        (r) => {
          if (stop) return;
          setRules(r);
          setError(null);
        },
        (e) => {
          if (stop) return;
          if (e instanceof ApiErrorException && e.status === 409) {
            setError('Der Server startet noch. Die Spielregeln erscheinen gleich.');
            timer = setTimeout(load, 3000);
          } else setError(errorText(e));
        },
      );
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [running, logEpoch]);

  async function change(name: string, value: string) {
    const before = rules;
    setPending(name);
    setError(null);
    setRules((r) => (r ? { ...r, [name]: value } : r));
    try {
      await api('/api/minecraft/gamerules', { method: 'PUT', body: JSON.stringify({ name, value }) });
    } catch (err) {
      setRules(before);
      setError(errorText(err));
    } finally {
      setPending(null);
    }
  }

  const footer = running ? 'Wirken sofort, ohne Neustart.' : 'Spielregeln gehen nur, während der Server läuft.';
  const sleepValue = sleep ?? rules?.players_sleeping_percentage ?? '';
  const sleepNum = Number(sleepValue);
  const sleepOk = sleepValue !== '' && Number.isInteger(sleepNum) && sleepNum >= 0 && sleepNum <= 100;

  return (
    <Group title="Spielregeln" footer={footer}>
      {error && <p className="error setting-row" role="alert">{error}</p>}
      {RULE_LABELS.map((r) => (
        <Row key={r.name} label={r.label} hint={r.hint} disabledReason={running ? undefined : 'Server aus'}>
          {rules && r.name in rules && (
            <Switch label={r.label} checked={rules[r.name] === 'true'} onChange={(v) => pending === null && void change(r.name, String(v))} />
          )}
        </Row>
      ))}
      <Row label="Schlafende Spieler" hint="So viel Prozent müssen schlafen, damit die Nacht vorbei ist." id="mc-sleep" disabledReason={running ? undefined : 'Server aus'}>
        {rules && 'players_sleeping_percentage' in rules && (
          <input
            id="mc-sleep"
            type="number"
            inputMode="numeric"
            className="input input-number"
            min={0}
            max={100}
            value={sleepValue}
            onChange={(e) => setSleep(e.target.value)}
            onBlur={() => {
              if (sleep !== null && sleepOk && sleep !== rules.players_sleeping_percentage) void change('players_sleeping_percentage', String(sleepNum));
              setSleep(null);
            }}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
        )}
      </Row>
    </Group>
  );
}
