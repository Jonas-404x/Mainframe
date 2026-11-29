import { Check, ChevronDown, Search } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  /** Kleiner grauer Zusatz rechts, z. B. „neueste“. */
  hint?: string;
}

/**
 * Auswahlliste im Mainframe-Stil statt des Browser-Dropdowns. Tastatur wie gewohnt: Pfeile, Enter,
 * Escape, Tippen springt zum passenden Eintrag. Mit searchable gibt es oben ein Suchfeld (lange Listen).
 */
export function Select<T extends string>({
  value,
  options,
  onChange,
  id,
  ariaLabel,
  disabled,
  searchable,
  className,
}: {
  value: T;
  options: SelectOption<T>[];
  onChange: (v: T) => void;
  id?: string;
  ariaLabel?: string;
  disabled?: boolean;
  searchable?: boolean;
  className?: string;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [up, setUp] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const typed = useRef({ text: '', at: 0 });

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  }, [options, query]);
  const current = options.find((o) => o.value === value);

  function openList() {
    if (disabled) return;
    setQuery('');
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    // Nach oben aufklappen, wenn unten kein Platz ist.
    const r = trigger.current?.getBoundingClientRect();
    setUp(Boolean(r && window.innerHeight - r.bottom < 300 && r.top > window.innerHeight - r.bottom));
    setOpen(true);
  }
  function close(focus = true) {
    setOpen(false);
    if (focus) trigger.current?.focus();
  }
  function pick(o: SelectOption<T> | undefined) {
    if (!o) return;
    if (o.value !== value) onChange(o.value);
    close();
  }

  // Außerhalb klicken schließt.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    if (searchable) search.current?.focus();
    else list.current?.focus();
  }, [open, searchable]);

  // Aktiven Eintrag sichtbar halten.
  useLayoutEffect(() => {
    if (!open) return;
    const el = list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active]);

  function onListKey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(shown.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActive(shown.length - 1);
    } else if (e.key === 'Enter' || (e.key === ' ' && !searchable)) {
      e.preventDefault();
      pick(shown[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') {
      close(false);
    } else if (!searchable && e.key.length === 1) {
      // Tippen springt zum ersten passenden Eintrag (wie beim normalen Dropdown).
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : '') + e.key.toLowerCase(), at: now };
      const i = shown.findIndex((o) => o.label.toLowerCase().startsWith(typed.current.text));
      if (i >= 0) setActive(i);
    }
  }

  return (
    <div ref={root} className={['select', className].filter(Boolean).join(' ')} data-open={open || undefined}>
      <button
        ref={trigger}
        id={id}
        type="button"
        className="input select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            openList();
          }
        }}
      >
        <span className="select-value">{current?.label ?? value}</span>
        <ChevronDown className="select-chevron" aria-hidden="true" size={16} />
      </button>
      {open && (
        <div className="select-pop" data-up={up || undefined}>
          {searchable && (
            <label className="select-search">
              <Search aria-hidden="true" size={14} />
              <input
                ref={search}
                type="search"
                value={query}
                placeholder="Suchen"
                aria-label="Liste durchsuchen"
                aria-controls={listId}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
                onKeyDown={onListKey}
              />
            </label>
          )}
          <ul
            ref={list}
            id={listId}
            role="listbox"
            tabIndex={-1}
            aria-label={ariaLabel}
            aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
            className="select-list"
            onKeyDown={searchable ? undefined : onListKey}
          >
            {shown.length === 0 && <li className="select-empty">Nichts gefunden.</li>}
            {shown.map((o, i) => (
              <li
                key={o.value}
                id={`${listId}-${i}`}
                data-index={i}
                role="option"
                aria-selected={o.value === value}
                data-active={i === active || undefined}
                className="select-option"
                onPointerEnter={() => setActive(i)}
                onClick={() => pick(o)}
              >
                <span className="select-option-label">{o.label}</span>
                {o.hint && <span className="select-option-hint">{o.hint}</span>}
                {o.value === value && <Check className="select-check" aria-hidden="true" size={15} />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
