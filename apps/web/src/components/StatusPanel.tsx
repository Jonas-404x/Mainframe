import { ChevronDown, CircleAlert, Info, Stethoscope, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { InstalledApp, StatusIncident, StatusItem, StatusReport, WsMessage } from '@mainframe/shared';
import { api, post } from '../api/client.ts';
import { useLiveIfAvailable } from '../api/live.tsx';
import { TypedText } from './TypedText.tsx';
import { Dialog } from './Dialog.tsx';
import { DiagnoseDialog } from './DiagnoseDialog.tsx';
import { stagger } from '../stagger.ts';

const POLL_MS = 15_000;

const ICON = { problem: CircleAlert, warn: TriangleAlert, info: Info } as const;
const LEVEL_TEXT = { problem: 'Problem', warn: 'Warnung', info: 'Hinweis' } as const;

/** Kennzeichen für Texte, die von der KI stammen. KI-Texte immer nur als reinen Text einsetzen. */
function AiMark() {
  return (
    <span className="ai-mark" role="img" aria-label="Von der KI" title="Von der KI geschrieben">
      ✦
    </span>
  );
}

/** Oben auf der Übersicht: läuft alles, und wo muss ich mich kümmern? */
export function StatusPanel({
  apps,
  refreshKey = 0,
  onReport,
}: {
  apps: InstalledApp[] | null;
  refreshKey?: number;
  /** Bekommt jeden neuen Stand (z. B. für Lino). */
  onReport?: (report: StatusReport | null, failed: boolean) => void;
}) {
  const [report, setReport] = useState<StatusReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [diagnose, setDiagnose] = useState<{ target: string; title: string } | null>(null);
  const [showHints, setShowHints] = useState(false);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);

  // Nur die neueste Anfrage darf den Stand setzen; ältere, langsamere Antworten werden verworfen.
  const generation = useRef(0);
  const load = useCallback(async () => {
    const mine = ++generation.current;
    try {
      const next = await api<StatusReport>('/api/status');
      if (mine !== generation.current) return;
      setReport(next);
      setFailed(false);
      setCheckedAt(new Date());
    } catch {
      if (mine !== generation.current) return;
      // Keinen alten Stand stehen lassen: "Alles läuft" von vor Minuten wäre irreführend.
      setReport(null);
      setFailed(true);
    }
  }, []);

  // Neue KI-Texte schickt der Server sofort; eine ältere, noch laufende Abfrage wird damit verworfen.
  const onLive = useCallback((msg: Extract<WsMessage, { type: 'status' }>) => {
    generation.current++;
    setReport(msg.data);
    setFailed(false);
    setCheckedAt(new Date());
  }, []);
  useLiveIfAvailable('status', onLive);

  // Ein Pop-up pro Vorfall: weggeklickte merken wir uns, bis der Server sie nicht mehr meldet.
  const [closedIncidents, setClosedIncidents] = useState<number[]>([]);
  // Nie zwei Fenster übereinander: Während die Diagnose offen ist, wartet das Pop-up.
  const incident: StatusIncident | undefined = diagnose ? undefined : report?.incidents?.find((i) => !closedIncidents.includes(i.id));
  const closeIncident = (id: number) => {
    setClosedIncidents((ids) => [...ids, id]);
    post(`/api/status/incidents/${id}/seen`).catch(() => {});
  };

  const [hiddenHints, setHiddenHints] = useState<string[]>([]);
  const dismiss = async (id: string) => {
    setHiddenHints((ids) => [...ids, id]);
    try {
      await post(`/api/status/hints/${encodeURIComponent(id)}/dismiss`);
    } catch {
      // Nicht geklappt: wieder zeigen, damit man es noch mal versuchen kann.
      setHiddenHints((ids) => ids.filter((x) => x !== id));
    }
    void load();
  };

  useEffect(() => {
    onReport?.(report, failed);
  }, [report, failed, onReport]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [load, refreshKey]);

  const openDiagnose = (item: StatusItem) =>
    setDiagnose({
      target: item.diagnose!,
      title: item.diagnose === 'system' ? 'Diagnose: ganzes System' : `Diagnose: ${apps?.find((a) => a.id === item.diagnose)?.name ?? 'App'}`,
    });

  // Ohne Bericht kein grüner Punkt: beim Laden neutral, nach einem Fehler als Problem.
  const level = report?.level ?? (failed ? 'problem' : 'unknown');
  // Hinweise (grau) brauchen nichts von dir: zugeklappt, damit die Werte darunter sichtbar bleiben.
  const visible = report?.items.filter((i) => !hiddenHints.includes(i.id)) ?? [];
  const important = visible.filter((i) => i.level !== 'info');
  const hints = visible.filter((i) => i.level === 'info');
  const shown = showHints ? [...important, ...hints] : important;

  return (
    <section className={`card status-panel status-${level}`} aria-labelledby="status-title" aria-busy={!report && !failed}>
      <div className="status-head">
        <div className="status-title">
          <p className="status-eyebrow">
            <span className="status-dot" aria-hidden="true" />
            {checkedAt ? `Zuletzt geprüft um ${checkedAt.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}` : 'Wird geprüft'}
          </p>
          <h2 id="status-title" className="status-summary">
            {report?.aiSummary ? (
              <>
                <AiMark /> <TypedText text={report.aiSummary} />
              </>
            ) : report ? (
              report.summary
            ) : failed ? (
              'Status gerade nicht abrufbar'
            ) : (
              'Prüft …'
            )}
          </h2>
        </div>
        <button type="button" className="button" onClick={() => setDiagnose({ target: 'system', title: 'Diagnose: ganzes System' })}>
          <Stethoscope aria-hidden="true" size={18} />
          Alles prüfen
        </button>
      </div>
      {shown.length > 0 && (
        <ul className="status-items">
          {shown.map((item, index) => {
            const Icon = ICON[item.level];
            return (
              <li key={item.id} className={`status-item status-item-${item.level} stagger`} style={stagger(index)}>
                <Icon className="status-item-icon" aria-label={LEVEL_TEXT[item.level]} size={18} />
                <div className="status-item-text">
                  <strong>
                    {item.ai && (
                      <>
                        <AiMark />{' '}
                      </>
                    )}
                    <span>{item.ai?.title ?? item.title}</span>
                  </strong>
                  <p className="secondary">{item.ai?.detail ?? item.detail}</p>
                </div>
                <div className="status-item-actions">
                  {item.diagnose && item.level !== 'info' && (
                    <button type="button" className="button" onClick={() => openDiagnose(item)}>
                      Diagnose
                    </button>
                  )}
                  {item.to && (
                    <Link className="button" to={item.to}>
                      Ansehen
                    </Link>
                  )}
                  {item.dismissible && (
                    <button type="button" className="button" onClick={() => void dismiss(item.id)}>
                      Ausblenden
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {hints.length > 0 && (
        <button type="button" className="status-hints-toggle" aria-expanded={showHints} onClick={() => setShowHints((v) => !v)}>
          <ChevronDown aria-hidden="true" size={16} className={showHints ? 'chevron-open' : undefined} />
          {showHints ? 'Hinweise ausblenden' : hints.length === 1 ? '1 Hinweis' : `${hints.length} Hinweise`}
        </button>
      )}
      {incident && (
        <Dialog title={incident.title} onClose={() => closeIncident(incident.id)}>
          <div className="stack">
            <p className="incident-text">
              {incident.ai ? (
                <>
                  <AiMark /> <span>{incident.ai}</span>
                </>
              ) : (
                incident.detail
              )}
            </p>
            <div className="dialog-actions">
              <button type="button" className="button button-primary" onClick={() => closeIncident(incident.id)}>
                Verstanden
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {diagnose && (
        <DiagnoseDialog
          target={diagnose.target}
          title={diagnose.title}
          onClose={() => {
            setDiagnose(null);
            void load();
          }}
        />
      )}
    </section>
  );
}
