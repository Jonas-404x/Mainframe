import { useCallback, useSyncExternalStore } from 'react';

/**
 * Ein Wert in der Adresszeile (?key=wert). Jede Änderung ist ein eigener Schritt im Verlauf,
 * so geht „Zurück“ (auch die Taste an der Maus) genau einen Schritt zurück: aus dem Ordner
 * in den Ordner darüber, aus dem Spieler zurück zur Liste.
 */
const EVENT = 'mainframe:urlstate';
const subscribe = (cb: () => void) => {
  window.addEventListener('popstate', cb);
  window.addEventListener(EVENT, cb);
  return () => {
    window.removeEventListener('popstate', cb);
    window.removeEventListener(EVENT, cb);
  };
};
const search = () => window.location.search;

export function useUrlState<T extends string>(key: string, fallback: T, valid: (v: string) => boolean = () => true): [T, (v: T) => void] {
  const raw = new URLSearchParams(useSyncExternalStore(subscribe, search, search)).get(key);
  const value = (raw !== null && valid(raw) ? raw : fallback) as T;
  const set = useCallback(
    (v: T) => {
      const params = new URLSearchParams(window.location.search);
      if ((params.get(key) ?? fallback) === v) return;
      if (v === fallback) params.delete(key);
      else params.set(key, v);
      const q = params.toString();
      // Den Zustand des Routers mitnehmen, damit sein Zähler für Zurück und Vor stimmt.
      window.history.pushState(window.history.state, '', `${window.location.pathname}${q ? `?${q}` : ''}${window.location.hash}`);
      window.dispatchEvent(new Event(EVENT));
    },
    [key, fallback],
  );
  return [value, set];
}
