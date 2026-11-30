import { useCallback, useEffect, useState } from 'react';
import type { StatusReport, WsMessage } from '@mainframe/shared';
import { api } from '../api/client.ts';
import { useLiveIfAvailable } from '../api/live.tsx';

const POLL_MS = 15_000;

/** Aktueller Status für Lino: alle 15 s neu, neue KI-Sätze kommen sofort live. */
export function useStatusReport(): { report: StatusReport | null; failed: boolean } {
  const [state, setState] = useState<{ report: StatusReport | null; failed: boolean }>({ report: null, failed: false });

  useEffect(() => {
    let stop = false;
    const load = () =>
      api<StatusReport>('/api/status')
        .then((report) => !stop && setState({ report, failed: false }))
        .catch(() => !stop && setState({ report: null, failed: true }));
    void load();
    const t = setInterval(load, POLL_MS);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);

  useLiveIfAvailable(
    'status',
    useCallback((m: Extract<WsMessage, { type: 'status' }>) => setState({ report: m.data, failed: false }), []),
  );
  return state;
}
