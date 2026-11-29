import { useEffect, useState, type ReactNode } from 'react';
import type { PowerInfo } from '@mainframe/shared';
import { api, post } from '../../api/client.ts';
import { ConfirmWithPassword } from './ConfirmWithPassword.tsx';
import { Group, Row, SERVER_ONLY, useSettings } from './Row.tsx';

type Action = 'reboot' | 'poweroff';

const TEXT: Record<Action, { title: string; button: string; body: string; done: string }> = {
  reboot: {
    title: 'Server neu starten?',
    button: 'Neu starten',
    body: 'Alle Apps sind kurz weg. Mainframe ist nach etwa einer Minute wieder da.',
    done: 'Server startet neu …',
  },
  poweroff: {
    title: 'Server herunterfahren?',
    button: 'Herunterfahren',
    body: 'Alle Apps und die Netzwerkfreigabe sind dann aus. Einschalten per Wake-on-LAN oder am Gerät.',
    done: 'Server fährt herunter …',
  },
};

function wolText(p: PowerInfo | null): string {
  if (!p) return '…';
  if (!p.available) return SERVER_ONLY;
  if (!p.wol || !p.wol.supported) return 'Nicht unterstützt';
  return p.wol.enabled ? 'An' : 'Aus – Setup-Skript ausführen';
}

/** Bereich „Gerät“: Wake-on-LAN, Neustart und Herunterfahren. children kommen zuerst (Monitor-Schlüssel). */
export function PowerGroup({ children }: { children?: ReactNode }) {
  const { flash } = useSettings();
  const [p, setP] = useState<PowerInfo | null>(null);
  const [twoFactor, setTwoFactor] = useState(false);
  const [asking, setAsking] = useState<Action | null>(null);

  useEffect(() => {
    api<PowerInfo>('/api/system/power')
      .then(setP)
      .catch(() => setP({ available: false, wol: null }));
    api<{ enabled: boolean }>('/api/auth/2fa')
      .then((r) => setTwoFactor(r.enabled))
      .catch(() => {});
  }, []);

  const disabledReason = p && !p.available ? SERVER_ONLY : undefined;
  const footer =
    p?.wol?.supported && p.wol.enabled
      ? 'Einschalten: Windows-App › Mainframe-Symbol in der Taskleiste › „Server einschalten“. Im BIOS muss Wake-on-LAN einmal an sein.'
      : undefined;

  return (
    <Group title="Gerät" footer={footer}>
      {children}
      <Row
        label="Wake-on-LAN"
        hint={p?.wol ? <span className="mono">{p.wol.mac}</span> : 'Server aus der Ferne einschalten.'}
        disabledReason={disabledReason}
      >
        {p?.available && <span className="secondary">{wolText(p)}</span>}
      </Row>
      <Row label="Neu starten" hint="Startet den ganzen Server neu." disabledReason={disabledReason}>
        <button type="button" className="button" disabled={!p?.available} onClick={() => setAsking('reboot')}>
          Neu starten…
        </button>
      </Row>
      <Row label="Herunterfahren" hint="Schaltet den Server aus. Einschalten dann per Wake-on-LAN." disabledReason={disabledReason}>
        <button type="button" className="button button-destructive" disabled={!p?.available} onClick={() => setAsking('poweroff')}>
          Herunterfahren…
        </button>
      </Row>
      {asking && (
        <ConfirmWithPassword
          title={TEXT[asking].title}
          confirmLabel={TEXT[asking].button}
          destructive
          withCode={twoFactor}
          onClose={() => setAsking(null)}
          onConfirm={async (password, code) => {
            await post('/api/system/power', twoFactor ? { action: asking, password, code } : { action: asking, password });
            flash(TEXT[asking].done);
          }}
        >
          {TEXT[asking].body}
        </ConfirmWithPassword>
      )}
    </Group>
  );
}
