import { Award } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { MinecraftAdvancement } from '@mainframe/shared';
import { api } from '../../api/client.ts';
import { ago, PlayerHead } from './PlayersPage.tsx';

const KIND_LABEL = { task: 'Fortschritt', goal: 'Ziel', challenge: 'Herausforderung' } as const;
const SHOWN = 8;

/** Die neuesten Erfolge aller Spieler, wie die Meldung im Spiel. */
export function AdvancementsCard({ epoch = 0 }: { epoch?: number }) {
  const [list, setList] = useState<MinecraftAdvancement[] | null>(null);
  const [all, setAll] = useState(false);

  useEffect(() => {
    api<MinecraftAdvancement[]>('/api/minecraft/advancements').then(setList, () => setList([]));
  }, [epoch]);

  if (!list) return null;
  const shown = all ? list : list.slice(0, SHOWN);
  return (
    <section className="card stack mc-adv" aria-labelledby="mc-adv-title">
      <h3 id="mc-adv-title" className="mc-lb-card-title"><Award aria-hidden="true" size={16} />Neueste Erfolge</h3>
      {list.length === 0 && <p className="hint">Noch keine Erfolge. Sobald jemand einen schafft, steht er hier.</p>}
      {list.length > 0 && (
        <ol className="mc-adv-list" aria-label="Neueste Erfolge">
          {shown.map((a) => (
            <li key={`${a.uuid}-${a.at}-${a.title}`} className="mc-adv-row" data-kind={a.kind}>
              <PlayerHead name={a.player} uuid={a.uuid} size={24} />
              <span className="mc-adv-text">
                <strong>{a.player}</strong> hat <span className="mc-adv-title">[{a.title}]</span> geschafft
                {a.kind !== 'task' && <span className="mc-adv-kind">{KIND_LABEL[a.kind]}</span>}
              </span>
              <time className="hint mc-adv-time" dateTime={new Date(a.at).toISOString()}>{ago(new Date(a.at).toISOString())}</time>
            </li>
          ))}
        </ol>
      )}
      {list.length > SHOWN && (
        <button type="button" className="button mc-adv-more" onClick={() => setAll(!all)}>{all ? 'Weniger zeigen' : `Alle ${list.length} zeigen`}</button>
      )}
    </section>
  );
}
