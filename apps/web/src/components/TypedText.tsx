import { useEffect, useRef, useState } from 'react';

const DELETE_MS = 14;
const TYPE_MS = 26;
/** Längster Text soll höchstens so lange brauchen (pro Richtung). */
const MAX_DELETE = 450;
const MAX_TYPE = 1100;

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Text mit blinkendem Cursor wie im Mainframe-Logo. Ändert sich der Text, wird der alte erst
 * zurückgelöscht (wie mit der Rücktaste) und dann der neue getippt. Die Höhe reicht während der
 * Animation für alten und neuen Text, damit darunter nichts springt.
 */
export function TypedText({ text }: { text: string }) {
  const [shown, setShown] = useState(text);
  const [typing, setTyping] = useState(false);
  // Was gerade dasteht, ohne neu zu rendern (für den Start der nächsten Animation).
  const current = useRef(text);
  const [previous, setPrevious] = useState<string | null>(null);

  useEffect(() => {
    if (text === current.current) return;
    if (reducedMotion()) {
      current.current = text;
      setShown(text);
      return;
    }
    const from = current.current;
    // Gemeinsamen Anfang stehen lassen, nur den Rest löschen.
    let keep = 0;
    while (keep < from.length && keep < text.length && from[keep] === text[keep]) keep++;
    const delStep = Math.min(DELETE_MS, MAX_DELETE / Math.max(1, from.length - keep));
    const typeStep = Math.min(TYPE_MS, MAX_TYPE / Math.max(1, text.length - keep));
    let len = from.length;
    let target = from;
    let timer: ReturnType<typeof setTimeout>;
    setPrevious(from);
    setTyping(true);
    const tick = () => {
      if (target !== text) {
        // Löschen
        len--;
        if (len <= keep) {
          len = keep;
          target = text;
        }
        current.current = from.slice(0, len);
        setShown(current.current);
        timer = setTimeout(tick, target === text ? typeStep * 4 : delStep);
        return;
      }
      if (len < text.length) {
        len++;
        current.current = text.slice(0, len);
        setShown(current.current);
        timer = setTimeout(tick, typeStep);
        return;
      }
      setTyping(false);
      setPrevious(null);
    };
    timer = setTimeout(tick, delStep);
    return () => clearTimeout(timer);
  }, [text]);

  return (
    <span className="typed">
      {/* Unsichtbare Platzhalter: so hoch wie der längere von altem und neuem Text. */}
      <span className="typed-layer typed-ghost" aria-hidden="true">{text}<span className="type-cursor" /></span>
      {previous !== null && <span className="typed-layer typed-ghost" aria-hidden="true">{previous}<span className="type-cursor" /></span>}
      <span className="typed-layer" aria-hidden="true">
        {shown}
        <span className={typing ? 'type-cursor' : 'type-cursor type-cursor-blink'} />
      </span>
      <span className="visually-hidden">{text}</span>
    </span>
  );
}
