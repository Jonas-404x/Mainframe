import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import type { StatusReport } from '@mainframe/shared';
import { usePrefs } from '../api/prefs.tsx';
import { ANIMATIONS, CLICK, FRAME_MS, buildClip, frameAt, walk, type Animation, type Clip, type Mood } from '../lino/animations.ts';
import { CLICK_LINES, lineFor, moodFor } from '../lino/mood.ts';
import { H, W, paint } from '../lino/sprite.ts';
import { useStatusReport } from '../lino/useStatus.ts';
import { TypedText } from './TypedText.tsx';

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Nach so vielen Animationen kommt ein neuer Satz. */
const LINE_EVERY = 3;
const CLICK_LINE_MS = 2600;
/** So viel freie Höhe unter dem Inhalt braucht Lino, um mittig zu sitzen. */
const CENTER_MIN_H = 230;
/** So breit muss der Rand neben dem Inhalt sein, damit er dort sitzen kann. */
const SIDE_MIN_W = 250;
/** Breite von Lino in der Mitte (CSS-Pixel), für die Laufwege. */
const CENTER_W = 360;
const BUBBLE_W = 260;
/** Watschel-Tempo in CSS-Pixel pro Sekunde. */
const WALK_SPEED = 70;

export type LinoMode = 'center' | 'side' | 'hidden';

/**
 * Lino ohne Rahmen auf dem normalen Hintergrund. Ist unter dem Inhalt viel Platz, sitzt er dort
 * mittig und watschelt ab und zu herum. Ist die Seite voll, sitzt er im freien Rand daneben.
 * Gibt es keinen freien Platz, bleibt er weg, damit er nichts verdeckt.
 */
export function LinoDock() {
  const prefs = usePrefs().prefs;
  const { pathname } = useLocation();
  const { report, failed } = useStatusReport();
  const area = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<LinoMode>('hidden');
  const [room, setRoom] = useState(0);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const measure = () => {
      const main = el.parentElement?.querySelector('main');
      const width = el.parentElement?.clientWidth ?? 0;
      const contentW = main ? Math.min(width, main.getBoundingClientRect().width) : width;
      const gutter = main && !main.classList.contains('content-wide') ? (width - Math.min(contentW, 1120)) / 2 : 0;
      setRoom(el.clientWidth);
      setMode(el.clientHeight >= CENTER_MIN_H ? 'center' : gutter >= SIDE_MIN_W ? 'side' : 'hidden');
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const main = el.parentElement?.querySelector('main');
    if (main) ro.observe(main);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
    // Neu messen, wenn er erst nach dem Laden der Einstellungen erscheint.
  }, [pathname, prefs?.mascot]);

  if (!prefs?.mascot) return null;
  return (
    <div ref={area} className="lino-area" data-testid="lino-area">
      <Lino report={report} failed={failed} mode={mode} room={room} onOverview={pathname === '/'} />
    </div>
  );
}

/** Lino selbst: Pixelbild, Animationen, Sprechblase. */
export function Lino({ report, failed, mode, room = 0, onOverview = false }: { report: StatusReport | null; failed: boolean; mode: LinoMode; room?: number; onOverview?: boolean }) {
  const mood = moodFor(report, failed);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pick, setPick] = useState(() => Math.floor(Math.random() * 4));
  const [clickLine, setClickLine] = useState<string | null>(null);
  const [walkTo, setWalkTo] = useState({ x: 0, ms: 0 });
  // Die Animation läuft außerhalb von React, damit nicht jedes Bild neu rendert.
  const player = useRef<{ clip: Clip; t: number; last: Animation | null; count: number; sit: number } | null>(null);
  const moodRef = useRef<Mood>(mood);
  const where = useRef({ mode, room, x: 0 });
  where.current.mode = mode;
  where.current.room = room;

  const start = (animation: Animation) => {
    const p = player.current;
    player.current = { clip: buildClip(animation, p?.sit), t: 0, last: animation, count: p?.count ?? 0, sit: p?.sit ?? 1 };
  };
  const next = () => {
    const w = where.current;
    const prevCount = player.current?.count ?? 0;
    // Ab und zu ein paar Schritte, nur mittig und wenn genug Platz ist.
    const maxRight = Math.max(0, w.room / 2 - CENTER_W / 2 - BUBBLE_W);
    const maxLeft = Math.max(0, w.room / 2 - CENTER_W / 2);
    if (w.mode === 'center' && (maxLeft > 40 || maxRight > 40) && Math.random() < 0.3) {
      const x = Math.round(-maxLeft * 0.8 + Math.random() * (maxLeft * 0.8 + maxRight * 0.8));
      const ms = Math.min(4000, Math.max(700, (Math.abs(x - w.x) / WALK_SPEED) * 1000));
      w.x = x;
      setWalkTo({ x, ms });
      start(walk(ms));
    } else {
      const list = ANIMATIONS[moodRef.current];
      const last = player.current?.last;
      const choices = list.length > 1 ? list.filter((a) => a !== last) : list;
      start(choices[Math.floor(Math.random() * choices.length)]!);
    }
    player.current!.count = prevCount + 1;
    if (player.current!.count % LINE_EVERY === 0) setPick((n) => n + 1);
  };

  // Neue Laune: gleich mit einer passenden Animation anfangen.
  useEffect(() => {
    moodRef.current = mood;
    start(ANIMATIONS[mood][0]!);
  }, [mood]);

  // Nicht mehr mittig: zurück an seinen Platz.
  useEffect(() => {
    if (mode !== 'center' && where.current.x !== 0) {
      where.current.x = 0;
      setWalkTo({ x: 0, ms: 0 });
    }
  }, [mode]);

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !player.current) return;
    const image = ctx.createImageData(W, H);
    const draw = () => {
      const p = player.current!;
      const f = frameAt(p.clip, p.t);
      p.sit = f.sit;
      paint(image.data, f, f.parts);
      ctx.putImageData(image, 0, 0);
    };
    if (reducedMotion()) {
      draw();
      return;
    }
    let raf = 0;
    let lastTs = 0;
    let acc = 0;
    const loop = (ts: number) => {
      acc += lastTs ? Math.min(ts - lastTs, 500) : FRAME_MS;
      lastTs = ts;
      if (acc >= FRAME_MS) {
        acc %= FRAME_MS;
        const p = player.current!;
        p.t += FRAME_MS;
        if (p.t >= p.clip.total) next();
        draw();
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
    // Die Schleife liest alles über Refs; sie soll nur einmal starten.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!clickLine) return;
    const t = setTimeout(() => setClickLine(null), CLICK_LINE_MS);
    return () => clearTimeout(t);
  }, [clickLine]);

  const poke = () => {
    if (!reducedMotion()) start(CLICK);
    setClickLine(CLICK_LINES[Math.floor(Math.random() * CLICK_LINES.length)]!);
  };

  const line = clickLine ? { text: clickLine, ai: false } : lineFor(report, failed, pick, onOverview);

  return (
    <section className={`lino lino-${mode} lino-${mood}`} aria-label="Lino" hidden={mode === 'hidden'}>
      <div className="lino-walker" style={{ transform: `translateX(${walkTo.x}px)`, transitionDuration: `${walkTo.ms}ms` }}>
        <button type="button" className="lino-figure" onClick={poke} aria-label="Lino anstupsen">
          <canvas ref={canvas} width={W} height={H} />
        </button>
        <p className="lino-bubble">
          {line.ai && (
            <>
              <span className="ai-mark" role="img" aria-label="Von der KI" title="Von der KI geschrieben">
                ✦
              </span>{' '}
            </>
          )}
          <TypedText text={line.text} />
        </p>
      </div>
    </section>
  );
}
