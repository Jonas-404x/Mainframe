import { GX, GY, type Particle, type Pose, type SpriteName } from './sprite.ts';

export type Mood = 'froh' | 'gestresst' | 'traurig' | 'sauer';

/** Ein Schlüsselbild: so lange (d ms) dauert es bis zur nächsten Pose. Fehlende Werte erbt es vom vorigen. */
export interface Key extends Partial<Pose> {
  d: number;
  /** Effekte zu diesem Zeitpunkt (t = Zeit in der Animation, tl = Zeit in diesem Schlüsselbild). */
  fx?: (t: number, tl: number) => Particle[];
  /** Pose hart halten statt überblenden (z. B. Blinzeln). */
  cut?: boolean;
  /** Gleichmäßig statt sanft überblenden (z. B. beim Umfallen). */
  lin?: boolean;
}

export interface Animation {
  name: string;
  keys: () => Key[];
}

export interface Frame extends Pose {
  parts: Particle[];
}

type FullKey = Pose & Pick<Key, 'd' | 'fx' | 'cut' | 'lin'>;
export interface Clip {
  keys: FullKey[];
  total: number;
}

export const BASE: Pose = { x: 0, y: 0, rot: 0, pv: 0, sq: 1, hx: 0, hy: 0, ht: 0, fl: 14, fr: 14, lx: 0, ly: 0, lid: 0, kl: 0, kr: 0, sit: 1, e: 'open', m: 'c', tint: false };
const TWEEN = ['x', 'y', 'rot', 'pv', 'sq', 'hx', 'hy', 'ht', 'fl', 'fr', 'lx', 'ly', 'kl', 'kr', 'sit'] as const;
/** Ein Bild alle 70 ms: wirkt wie klassische Pixel-Animation. */
export const FRAME_MS = 70;

/**
 * Baut eine Animation fertig. Sitzt Lino gerade anders als die Animation anfängt, steht er
 * vorher weich auf oder setzt sich hin.
 */
export function buildClip(animation: Animation, fromSit = BASE.sit): Clip {
  const raw = animation.keys();
  const want = raw[0]?.sit ?? BASE.sit;
  if (Math.abs(want - fromSit) > 0.01) raw.unshift({ d: 320, sit: fromSit, e: raw[0]?.e ?? 'open', m: raw[0]?.m ?? 'c' });
  if (raw[1] && raw[1].sit === undefined && Math.abs(want - fromSit) > 0.01) raw[1] = { ...raw[1], sit: want };
  let prev: Pose = { ...BASE };
  const keys = raw.map((k) => {
    const { d, fx, cut, lin, ...pose } = k;
    const full: FullKey = { ...prev, ...pose, d, fx, cut, lin };
    prev = { ...prev, ...pose };
    return full;
  });
  return { keys, total: keys.reduce((s, k) => s + k.d, 0) };
}

/** Pose zum Zeitpunkt t (ms) einer Animation. */
export function frameAt(clip: Clip, t: number): Frame {
  const { keys } = clip;
  let i = 0;
  let start = 0;
  while (i < keys.length - 1 && t >= start + keys[i]!.d) {
    start += keys[i]!.d;
    i++;
  }
  const k = keys[i]!;
  const n = keys[i + 1];
  const tl = t - start;
  const { d: _d, fx, cut: _c, lin: _l, ...pose } = k;
  const out: Frame = { ...pose, parts: fx ? fx(t, tl) : [] };
  if (n && !k.cut) {
    let s = Math.min(1, Math.max(0, tl / k.d));
    if (!k.lin) s = s * s * (3 - 2 * s);
    for (const p of TWEEN) out[p] = k[p] + (n[p] - k[p]) * s;
  }
  return out;
}

const P = (k: SpriteName, x: number, y: number): Particle => ({ k, x, y });
const A = (k: SpriteName, x: number, y: number): Particle => ({ k, x, y, abs: true });
const rep = (n: number, fn: (i: number) => Key | Key[]) => Array.from({ length: n }, (_, i) => fn(i)).flat();
const blink = (): Key[] => [{ d: 60, lid: 0.6, cut: true }, { d: 90, lid: 1, cut: true }, { d: 60, lid: 0.5, cut: true }, { d: 10, lid: 0, cut: true }];
/** An zwei von drei Takten sichtbar: zum Funkeln. */
const twinkle = (t: number, ms: number) => Math.floor(t / ms) % 3 !== 2;
const hearts = (t: number) => [P('heart', -24, -8 - t / 22), P('heart', 22, -12 - t / 28)];

export const ANIMATIONS: Record<Mood, Animation[]> = {
  froh: [
    {
      name: 'sitzt zufrieden da',
      keys: () => [
        { d: 700, sit: 1 }, { d: 700, sq: 0.985, hy: 0.8 }, { d: 400, sq: 1, hy: 0 }, ...blink(), { d: 400 },
        { d: 700, lx: -1, ht: -4 }, { d: 700, sq: 0.985, hy: 0.8 }, { d: 350, lx: 0, ht: 0, sq: 1, hy: 0 },
        { d: 700, lx: 1, ly: -0.4, ht: 4 }, { d: 700, sq: 0.985, hy: 0.8 }, ...blink(), { d: 400, lx: 0, ly: 0, ht: 0, sq: 1, hy: 0 }, { d: 700 },
      ],
    },
    {
      name: 'sitzt da und grinst',
      keys: () => [
        { d: 220, sit: 1, e: 'happy', m: 'g' },
        ...rep(3, () => [
          { d: 560, ht: 8, hx: 1, fl: 26, fr: 20, fx: (t) => (twinkle(t, 140) ? [P('spark', -27, -12)] : []) },
          { d: 560, ht: -6, hx: -1, fl: 20, fr: 26, fx: (t) => (twinkle(t, 140) ? [P('spark', 25, -16)] : []) },
        ]),
        { d: 300, ht: 0, hx: 0, fl: 14, fr: 14 }, { d: 400, e: 'open', m: 'c' },
      ],
    },
    {
      name: 'steht und grinst',
      keys: () => [
        { d: 220, sit: 0, e: 'happy', m: 'g' },
        ...rep(3, () => [
          { d: 500, ht: 7, hx: 1, rot: 2, fl: 30, fr: 18, fx: (t) => (twinkle(t, 140) ? [P('spark', -27, -12)] : []) },
          { d: 500, ht: -6, hx: -1, rot: -2, fl: 18, fr: 30, fx: (t) => (twinkle(t, 140) ? [P('spark', 25, -16)] : []) },
        ]),
        { d: 300, ht: 0, hx: 0, rot: 0, fl: 14, fr: 14 }, { d: 400, e: 'open', m: 'c' },
      ],
    },
    {
      name: 'winkt dir zu',
      keys: () => [
        { d: 220, sit: 0, fr: 70, e: 'happy', m: 'g', ht: -5 }, ...rep(6, () => [{ d: 150, fr: 158 }, { d: 150, fr: 118 }]),
        { d: 250, fr: 14, ht: 0 }, { d: 300, e: 'open', m: 'c' }, { d: 300 },
      ],
    },
    {
      name: 'hüpft vor Freude',
      keys: () => [
        ...rep(2, () => [
          { d: 150, sit: 0, sq: 0.9, hy: 1.5, fl: 40, fr: 40, e: 'happy', m: 'g' },
          { d: 120, sq: 1.06, y: -8, hy: 0, fl: 140, fr: 140 },
          { d: 170, sq: 1, y: -12, fl: 160, fr: 160, fx: () => [P('spark', -28, -6), P('spark', 27, -10)] },
          { d: 120, y: -6, sq: 1.03, fl: 120, fr: 120 },
          { d: 90, y: 0, sq: 0.88, hy: 2, fl: 50, fr: 50, fx: () => [A('dust', GX - 21, GY - 1), A('dust', GX + 21, GY - 1)] },
          { d: 220, sq: 1, hy: 0 },
        ]),
        { d: 500, e: 'open', m: 'c', fl: 14, fr: 14 },
      ],
    },
    {
      name: 'wippt zur Musik',
      keys: () => [
        ...rep(8, (i) => ({
          d: 300, sit: 0, ht: i % 2 ? 7 : -7, hx: i % 2 ? 1 : -1, rot: i % 2 ? 3 : -3, sq: i % 2 ? 1 : 0.97,
          fl: i % 2 ? 14 : 32, fr: i % 2 ? 32 : 14, e: 'happy', m: 'c',
          fx: (t) => [P('note', 25, -4 - (t % 1200) / 45), P('note', -28, -((t + 600) % 1200) / 45)],
        })),
        { d: 300, ht: 0, hx: 0, rot: 0, sq: 1, fl: 14, fr: 14, e: 'open' },
      ],
    },
  ],
  gestresst: [
    {
      name: 'sitzt fix und fertig da',
      keys: () => [
        { d: 450, sit: 1, e: 'tired', m: 't', fl: 48, fr: 48, sq: 0.95, hy: 3, ht: 6 },
        ...rep(4, () => [
          { d: 800, sq: 0.93, hy: 3.6, fx: (t) => [P('sweat', 18, -9 + (t % 1600) / 90), ...(Math.floor(t / 400) % 2 ? [P('swirl', 23, -19)] : [])] },
          { d: 800, sq: 0.96, hy: 2.6, fx: (t) => [P('sweat', 18, -9 + (t % 1600) / 90)] },
        ]),
        { d: 120, lid: 1, cut: true }, { d: 300, lid: 0 },
      ],
    },
    {
      name: 'weiß nicht mehr weiter',
      keys: () => [
        { d: 450, sit: 1, e: 'tired', ly: 1, m: 'f', hy: 4, ht: -5, fl: 8, fr: 8, sq: 0.96 },
        ...rep(4, () => [
          { d: 700, ht: -3, hy: 4.5, fx: (t) => [P('tangle', -6 + (Math.floor(t / 140) % 2), -23)] },
          { d: 700, ht: -6, hy: 4, fx: (t) => [P('tangle', -6 + (Math.floor(t / 140) % 2), -23)] },
        ]),
        { d: 400, ht: 0, hy: 0, ly: 0, sq: 1 },
      ],
    },
    {
      name: 'schwitzt',
      keys: () => [
        ...rep(14, (i) => ({
          d: 170, sit: 0, lx: [-1, 1, -1, 0, 1, -1, 1, 0][i % 8], e: 'open', m: 'f', fl: i % 2 ? 18 : 22, fr: i % 2 ? 22 : 18, ht: i % 2 ? 1.5 : -1.5,
          fx: (t) => [P('sweat', 18, -6 + (t % 900) / 45), P('sweat', -19, -2 + ((t + 450) % 900) / 45)],
        })),
        { d: 200, lx: 0, ht: 0 },
      ],
    },
    {
      name: 'fächelt sich Luft zu',
      keys: () => [
        { d: 200, sit: 1, e: 'tired', m: 't', ht: -4 },
        ...rep(10, () => [
          { d: 110, fr: 95, fx: (t) => [P('air', 32, -2 + (Math.floor(t / 110) % 2))] },
          { d: 110, fr: 135, fx: () => [P('sweat', -19, 4)] },
        ]),
        { d: 300, fr: 14, ht: 0 },
      ],
    },
  ],
  traurig: [
    {
      name: 'lässt den Kopf hängen',
      keys: () => [
        { d: 500, sit: 1, e: 'sad', m: 'f', ly: 1, hy: 4, ht: -4, fl: 6, fr: 6, sq: 0.97 },
        { d: 900, hy: 4.6, sq: 0.96 }, { d: 900, hy: 4, sq: 0.97 },
        { d: 1400, fx: (_t, tl) => [P('tear', -8, 5 + tl / 70)] }, { d: 900, hy: 4.6 }, { d: 400, hy: 0, ht: 0, ly: 0, sq: 1 },
      ],
    },
    {
      name: 'weint',
      keys: () => [
        ...rep(12, (i) => ({
          d: 240, sit: 1, e: 'squeeze', m: 'o', sq: i % 2 ? 1 : 0.95, hy: i % 2 ? 2 : 3,
          fx: (t) => [0, 1, 2, 3].flatMap((k) => [P('tear', -12, 3 + ((t / 35 + k * 5) % 20)), P('tear', 12, 3 + ((t / 35 + k * 5 + 2) % 20))]),
        })),
        { d: 300, hy: 0, sq: 1 },
      ],
    },
    {
      name: 'hat eine Regenwolke',
      keys: () => [
        { d: 700, sit: 0, e: 'sad', ly: -1, m: 'f', fx: () => [P('cloud', 0, -28)] },
        ...rep(14, () => ({ d: 200, ly: 0.5, hy: 1, fx: (t: number) => [P('cloud', 0, -28), ...[-5, 0, 5].map((x, k) => P('drip', x, -23 + ((t / 40 + k * 3) % 10)))] })),
        { d: 300, ly: 0, hy: 0 },
      ],
    },
  ],
  sauer: [
    {
      name: 'rauft sich die Federn',
      keys: () => [
        { d: 200, sit: 0, e: 'angry', m: 'r', fl: 60, fr: 60 }, { d: 150, fl: 192, fr: 192, hy: 2 },
        ...rep(18, (i) => ({
          d: 70, ht: i % 2 ? 5 : -5, hx: i % 2 ? 1 : -1, fl: i % 2 ? 188 : 196, fr: i % 2 ? 196 : 188,
          fx: () => (i % 4 < 2 ? [P('zig', -26, -8), P('zig', 25, -10), P('vein', 13, -13)] : [P('zig', -27, -12), P('zig', 26, -6)]),
        })),
        { d: 400, fl: 14, fr: 14, ht: 0, hx: 0, hy: 0 },
      ],
    },
    {
      name: 'kocht vor Wut',
      keys: () => [
        { d: 300, sit: 0, e: 'angry', m: 'r', fl: 40, fr: 40, sq: 0.97 },
        ...rep(16, (i) => ({
          d: 120, tint: i > 2, ht: i % 2 ? 2 : -2, hx: i % 2 ? 1 : -1, sq: i % 2 ? 0.96 : 0.98,
          fx: (t: number) => [0, 1, 2].map((k) => P('steam', -8 + k * 8, -17 - ((t + k * 300) % 900) / 30)).concat(i % 3 ? [P('vein', 13, -13)] : []),
        })),
        { d: 300, tint: false, ht: 0, hx: 0, sq: 1, fl: 14, fr: 14 },
      ],
    },
    {
      name: 'wirft sich auf den Boden',
      keys: () => [
        { d: 300, sit: 0, e: 'angry', m: 'r', fl: 30, fr: 30, pv: 18, fx: () => [P('vein', 13, -13)] },
        { d: 170, sq: 0.9, hy: 2, fl: 60, fr: 60 },
        { d: 120, rot: 15, x: -2, sq: 1.03, hy: 0, fl: 110, fr: 110, lin: true },
        { d: 110, rot: 52, x: -4, lin: true }, { d: 100, rot: 94, x: -6, sq: 1 }, { d: 90, rot: 86 }, { d: 90, rot: 90 },
        ...rep(14, (i) => ({
          d: 90, e: 'squeeze', m: 'o', fl: i % 2 ? 150 : 40, fr: i % 2 ? 40 : 150, kl: i % 2 ? -3 : 0, kr: i % 2 ? 0 : -3,
          fx: () => [A('dust', GX + (i % 2 ? 4 : 30), GY - 1), A('dust', GX + 56, GY - 1)].concat(i % 3 === 0 ? [P('zig', 0, -22)] : []),
        })),
        { d: 160, e: 'angry', m: 'r', fl: 20, fr: 20, kl: 0, kr: 0 },
        { d: 140, rot: 60, x: -4, lin: true }, { d: 120, rot: 20, x: -2, lin: true }, { d: 100, rot: -4, x: 0 }, { d: 100, rot: 0, sq: 0.94 }, { d: 130, sq: 1 },
        { d: 700, fl: 14, fr: 14, fx: (t) => (twinkle(t, 160) ? [P('zig', -26, -8), P('vein', 13, -13)] : []) },
      ],
    },
  ],
};

/** Klick auf Lino: freut sich. */
export const CLICK: Animation = {
  name: 'freut sich über dich',
  keys: () => [
    { d: 110, sit: 0, sq: 0.88, hy: 2, e: 'happy', m: 'g', fl: 40, fr: 40 },
    { d: 110, y: -10, sq: 1.07, hy: 0, fl: 150, fr: 150 },
    { d: 200, y: -14, sq: 1, fl: 165, fr: 165, fx: hearts },
    { d: 120, y: -6, fx: hearts }, { d: 90, y: 0, sq: 0.9, hy: 2, fx: hearts }, { d: 160, sq: 1, hy: 0 },
    { d: 700, fr: 140, fl: 14, fx: (_t, tl) => [P('heart', 0, -20 - tl / 40)] }, { d: 220, fr: 14, e: 'open', m: 'c' },
  ],
};

/** Watschelt etwa ms lang (stehend, Füße abwechselnd, Körper wiegt sich). */
export function walk(ms: number): Animation {
  const steps = Math.max(2, Math.round(ms / 180));
  return {
    name: 'watschelt herum',
    keys: () => [
      ...rep(steps, (i) => ({ d: 180, sit: 0, rot: i % 2 ? 4 : -4, ht: i % 2 ? -2 : 2, kl: i % 2 ? -2 : 0, kr: i % 2 ? 0 : -2, hy: i % 2 ? 0 : 0.6, fl: i % 2 ? 26 : 18, fr: i % 2 ? 18 : 26, e: 'open', m: 'c' })),
      { d: 200, rot: 0, ht: 0, kl: 0, kr: 0, hy: 0, fl: 14, fr: 14 },
    ],
  };
}
