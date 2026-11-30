import { useEffect, useRef, useState } from 'react';
import type { StatusReport } from '@mainframe/shared';
import { ANIMATIONS, CLICK, FRAME_MS, buildClip, frameAt, type Animation, type Clip, type Mood } from '../lino/animations.ts';
import { CLICK_LINES, lineFor, moodFor } from '../lino/mood.ts';
import { H, W, paint } from '../lino/sprite.ts';
import { TypedText } from './TypedText.tsx';

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Nach so vielen Animationen kommt ein neuer netter Satz (nur wenn alles läuft). */
const LINE_EVERY = 3;
const CLICK_LINE_MS = 2600;

/** Lino, das Maskottchen: zeigt mit seiner Laune, wie es dem Server geht. */
export function Lino({ report, failed }: { report: StatusReport | null; failed: boolean }) {
  const mood = moodFor(report, failed);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pick, setPick] = useState(0);
  const [clickLine, setClickLine] = useState<string | null>(null);
  // Die Animation läuft außerhalb von React, damit nicht jedes Bild neu rendert.
  const player = useRef<{ clip: Clip; t: number; last: Animation | null; count: number; sit: number } | null>(null);
  const moodRef = useRef<Mood>(mood);

  const start = (animation: Animation) => {
    const p = player.current;
    player.current = { clip: buildClip(animation, p?.sit), t: 0, last: animation, count: p?.count ?? 0, sit: p?.sit ?? 1 };
  };
  const next = () => {
    const list = ANIMATIONS[moodRef.current];
    const last = player.current?.last;
    const choices = list.length > 1 ? list.filter((a) => a !== last) : list;
    start(choices[Math.floor(Math.random() * choices.length)]!);
    const p = player.current!;
    p.count++;
    if (p.count % LINE_EVERY === 0) setPick((n) => n + 1);
  };

  // Neue Laune: gleich mit einer passenden Animation anfangen.
  useEffect(() => {
    moodRef.current = mood;
    start(ANIMATIONS[mood][0]!);
  }, [mood]);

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

  const line = clickLine ? { text: clickLine, ai: false } : lineFor(report, failed, pick);

  return (
    <section className={`card lino lino-${mood}`} aria-label="Lino">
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
    </section>
  );
}
