/**
 * Lino als Pixelbild: Jeder Pixel wird aus einfachen Formen (Ellipsen) berechnet und bekommt
 * einen Farbbuchstaben. Danach kommt eine 1-Pixel-Umrandung und darauf kleine Effekt-Sprites.
 */

export type Eyes = 'open' | 'happy' | 'squeeze' | 'angry' | 'sad' | 'tired';
export type Mouth = 'c' | 'f' | 'g' | 'o' | 'r' | 't';

/** Eine Pose. Zahlen werden zwischen zwei Posen weich übergeblendet. */
export interface Pose {
  x: number;
  y: number;
  /** Drehung des ganzen Körpers in Grad um den Punkt (pv, 0) am Boden. */
  rot: number;
  pv: number;
  /** Stauchen (< 1) und Strecken (> 1). */
  sq: number;
  hx: number;
  hy: number;
  /** Kopfneigung in Grad. */
  ht: number;
  /** Flossen-Winkel in Grad: 0 = hängt, 90 = zur Seite, 180 = nach oben. */
  fl: number;
  fr: number;
  /** Blickrichtung, -1 … 1. */
  lx: number;
  ly: number;
  /** Augenlid, 0 = offen, 1 = zu. */
  lid: number;
  /** Füße anheben (strampeln). */
  kl: number;
  kr: number;
  /** 1 = sitzt, 0 = steht. */
  sit: number;
  e: Eyes;
  m: Mouth;
  /** Rot vor Wut. */
  tint: boolean;
}

export interface Particle {
  k: SpriteName;
  x: number;
  y: number;
  /** true = Leinwand-Koordinaten, sonst relativ zur Kopfmitte. */
  abs?: boolean;
}

export const W = 120;
export const H = 80;
export const GX = 46;
export const GY = 74;

const PAL: Record<string, string> = {
  K: '#22222a', H: '#4f4f5e', O: '#0b0b0f', W: '#f8f4ec', E: '#ffffff', S: '#ddd4c3', G: '#bcb3a3', P: '#101015',
  Y: '#f9a92f', L: '#ffd36b', D: '#c8690f', M: '#5a1a22', T: '#ff8fa8', t: '#d9607e', b: '#5fb2f5', B: '#d4eeff',
  h: '#ff4f72', s: '#ffcf3a', g: '#cfc6b6', q: '#9d968a', R: '#5a1d26', Q: '#93384a', c: '#ffffff', C: '#c3c9d2',
};
const RGB: Record<string, [number, number, number]> = {};
for (const [k, hex] of Object.entries(PAL)) {
  const v = parseInt(hex.slice(1), 16);
  RGB[k] = [v >> 16, (v >> 8) & 255, v & 255];
}

const SPRITES = {
  zig: ['KK..', '.KK.', '..KK', '.KK.', 'KK..', '.KK.', '..KK'],
  vein: ['.h..h.', 'hh..hh', '......', '......', 'hh..hh', '.h..h.'],
  sweat: ['..B..', '.bBb.', 'bbBbb', 'bbbbb', 'bbbbb', '.bbb.'],
  tear: ['.B.', 'bBb', 'bbb', '.b.'],
  heart: ['.hh.hh.', 'hhhhhhh', 'hhhhhhh', '.hhhhh.', '..hhh..', '...h...'],
  spark: ['...s...', '...s...', '..sLs..', 'ssLLLss', '..sLs..', '...s...', '...s...'],
  note: ['...KK', '..KKK', '..K..', '..K..', 'KKK..', 'KKK..'],
  steam: ['.gg...', 'gggg..', '.gggg.', '..gq..'],
  cloud: ['....CCCC........', '..CCccccCCCCC...', '.CccccccccccccC.', 'CccccccccccccccC', 'CccccccccccccccC', '.CCCCCCCCCCCCCC.'],
  drip: ['b', 'b', 'B'],
  dust: ['.gg.', 'gqgg', '..g.'],
  air: ['KKK..', '.....', '.KKKK', '.....', 'KKK..'],
  swirl: ['.KKK.', 'K...K', 'K.K.K', 'K..K.', '.K...'],
  tangle: ['....KKKK......', '..KK....KK.KK.', '.K..KKK...K..K', 'K..K...K..K.K.', 'K..K..K..KK...', '.K..KK..K..K..', '..KK...K....KK', '.....KK.......'],
} as const;
export type SpriteName = keyof typeof SPRITES;

const DEG = Math.PI / 180;
type Ell = readonly [number, number, number, number];

const ell = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) => {
  const a = (x - cx) / rx;
  const b = (y - cy) / ry;
  return a * a + b * b <= 1;
};
const inE = (x: number, y: number, e: Ell) => ell(x, y, e[0], e[1], e[2], e[3]);
const rot = (x: number, y: number, a: number): [number, number] => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [x * c - y * s, x * s + y * c];
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const headY = (f: Pose) => -41 + 4 * f.sit + f.hy;

function flipper(u: number, v: number, s: number, a: number, grow: number, sit: number) {
  const len = a > 150 ? 11 + (a - 150) * 0.12 : 11;
  const r = a * DEG;
  const dx = s * Math.sin(r);
  const dy = Math.cos(r);
  const cx = s * (14.5 + sit) + dx * (len - 2);
  const cy = -26 + 3 * sit + dy * (len - 2);
  const px = u - cx;
  const py = v - cy;
  const along = px * dx + py * dy;
  const across = -px * dy + py * dx;
  return (along / (len + grow)) ** 2 + (across / (4.3 + grow)) ** 2;
}

function eye(dx: number, dy: number, s: number, f: Pose): string | null {
  const rx = 4.4;
  const ry = 5.8;
  const e = f.e;
  if (e === 'happy') return ell(dx, dy, 0, 0.5, rx, ry - 0.6) && !ell(dx, dy, 0, 3, rx - 0.6, ry - 0.4) && dy < 2 ? 'W' : null;
  if (e === 'squeeze') {
    const k = s * dx;
    return Math.abs(dy) < 3.2 && Math.abs(k - (-2.2 + Math.abs(dy) * 1.1)) < 0.95 ? 'W' : null;
  }
  if (!ell(dx, dy, 0, 0, rx, ry)) return null;
  let lid = f.lid;
  let slope = 0;
  if (e === 'angry') {
    lid = Math.max(lid, 0.36);
    slope = 0.6;
  } else if (e === 'sad') {
    lid = Math.max(lid, 0.28);
    slope = -0.55;
  } else if (e === 'tired') {
    lid = Math.max(lid, 0.5);
  }
  const lidY = -ry + 2 * ry * lid + slope * (-s * dx);
  if (dy < lidY) return dy > lidY - 1.1 && (e === 'tired' || lid > 0.9) ? 'H' : 'K';
  const [prx, pry] = e === 'sad' ? [2.4, 3.2] : e === 'angry' ? [1.7, 2.5] : [2.1, 3];
  const pcx = f.lx * 1.7;
  const pcy = 1 + f.ly * 1.6 + (e === 'tired' ? 1 : 0);
  if (ell(dx, dy, pcx, pcy, prx, pry)) {
    const qx = dx - pcx;
    const qy = dy - pcy;
    if (qx > -1.7 && qx < -0.4 && qy > -2.6 && qy < -1.1) return 'E';
    if (e === 'sad' && qx > 0.4 && qx < 1.4 && qy > 0.8 && qy < 1.8) return 'E';
    return 'P';
  }
  return ell(dx + 1.1, dy + 1.1, 0, 0, rx, ry) ? 'W' : 'S';
}

const RIM: Record<'g' | 'o' | 'r' | 't', Ell> = { g: [0, 10.6, 8.4, 4.3], o: [0, 11, 6, 4.4], r: [0, 10.6, 8.6, 3.7], t: [0, 10.4, 6.6, 3] };
const INNER: Record<'g' | 'o' | 'r' | 't', Ell> = { g: [0, 10.2, 6.8, 3.1], o: [0, 11, 4.4, 3.3], r: [0, 10.4, 7.2, 2.6], t: [0, 10, 5, 2] };

function mouth(x: number, y: number, m: Mouth): string | null {
  if (m === 't' && ell(x, y, 2.5, 13.8, 2.5, 3.6)) return Math.abs(x - 2.5) < 0.5 && y > 11.8 ? 't' : 'T';
  const closed = m === 'c' || m === 'f';
  const upper: Ell = closed ? [0, 8.2, 8.6, 3.1] : [0, 7, 9, 3];
  if (inE(x, y, upper)) return y < upper[1] - 1.4 && x < 1 ? 'L' : 'Y';
  if (m === 'c' || m === 'f') {
    const lower: Ell = m === 'f' ? [0, 11.4, 5.8, 2] : [0, 11, 6.8, 2.3];
    if (inE(x, y, lower)) return inE(x, y - 1, upper) ? 'D' : 'Y';
    return null;
  }
  const rim = RIM[m];
  const inner = INNER[m];
  if (!inE(x, y, rim)) return null;
  if (inE(x, y, inner)) {
    if (m === 'r') return Math.abs(y - inner[1]) < 1.3 ? (Math.floor(x + 100) % 3 === 0 ? 'M' : 'E') : 'M';
    if (m === 't') return 'M';
    return ell(x, y, 0, inner[1] + inner[3] - 1.2, inner[2] * 0.55, 1.6) ? 'T' : 'M';
  }
  return y > rim[1] + rim[3] - 1.3 ? 'D' : 'Y';
}

function head(x: number, y: number, f: Pose): string | null {
  const m = mouth(x, y, f.m);
  if (m) return m;
  for (const s of [-1, 1]) {
    const c = eye(x - s * 6.3, y + 3, s, f);
    if (c) return c;
  }
  if (ell(x, y, 0, 0, 16.5, 14.5)) return !ell(x - 2.4, y - 2.4, 0, 0, 16.5, 14.5) && x < 3 && y < -3 ? 'H' : 'K';
  return null;
}

function body(u: number, v: number, f: Pose): string | null {
  const z = f.sit;
  const footX = lerp(9.5, 12.8, z);
  const footY = lerp(-2.2, -1.9, z);
  const frx = lerp(8.6, 10.4, z);
  const fry = lerp(4, 5.3, z);
  for (const s of [-1, 1]) {
    const fx = s * footX;
    const fy = footY + (s < 0 ? f.kl : f.kr);
    if (ell(u, v, fx, fy, frx, fry)) {
      const dx = u - fx;
      const dy = v - fy;
      if (dy > fry - 1.6) return 'D';
      if (dy < -fry + 2.1 && s * dx < 3) return 'L';
      if (dy > fry * 0.12 && [-3.7, 0, 3.7].some((o) => Math.abs(dx - s * o) < 0.5)) return 'D';
      return 'Y';
    }
  }
  const torso: Ell = [0, lerp(-20.5, -16, z), lerp(18, 20.8, z), lerp(19.5, 16.5, z)];
  if (!inE(u, v, torso)) return null;
  const belly: Ell = [0, lerp(-18, -14, z), lerp(13.2, 15.8, z), lerp(15.2, 13, z)];
  if (inE(u, v, belly)) {
    if (!inE(u + 1.2, v + 1.2, belly)) return 'G';
    if (!inE(u + 3.2, v + 2.6, belly)) return 'S';
    return 'W';
  }
  return !inE(u - 2.5, v - 2.5, torso) && u < -5 && v < -12 ? 'H' : 'K';
}

function sample(u: number, v: number, f: Pose): string | null {
  let ring = false;
  for (const s of [-1, 1]) {
    const a = s < 0 ? f.fl : f.fr;
    if (flipper(u, v, s, a, 0, f.sit) <= 1) return flipper(u - 1.4, v - 1.4, s, a, 0, f.sit) > 1 ? 'H' : 'K';
    if (flipper(u, v, s, a, 1.2, f.sit) <= 1) ring = true;
  }
  let hu = u - f.hx;
  let hv = v - headY(f);
  if (f.ht) [hu, hv] = rot(hu, hv, -f.ht * DEG);
  const under = head(hu, hv, f) ?? body(u, v, f);
  return ring && under ? 'O' : under;
}

/** Punkt in Linos Körper-Koordinaten → Leinwand. */
function toCanvas(u: number, v: number, f: Pose): [number, number] {
  let x = u * (2 - f.sq);
  let y = v * f.sq;
  if (f.rot) {
    x -= f.pv;
    [x, y] = rot(x, y, f.rot * DEG);
    x += f.pv;
  }
  return [x + GX + f.x, y + GY + f.y];
}

/** Farbbuchstaben aller Pixel (null = durchsichtig), ohne Umrandung und Effekte. Für Tests. */
export function rasterize(f: Pose): (string | null)[] {
  const grid: (string | null)[] = new Array(W * H).fill(null);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let u = x + 0.5 - GX - f.x;
      let v = y + 0.5 - GY - f.y;
      if (f.rot) {
        u -= f.pv;
        [u, v] = rot(u, v, -f.rot * DEG);
        u += f.pv;
      }
      grid[y * W + x] = sample(u / (2 - f.sq), v / f.sq, f);
    }
  }
  return grid;
}

/** Zeichnet Lino mit Schatten, Umrandung und Effekten in die Bilddaten (W × H). */
export function paint(data: Uint8ClampedArray, f: Pose, parts: Particle[]): void {
  data.fill(0);
  const grid = rasterize(f);
  const set = (i: number, c: [number, number, number], a = 255) => {
    data[i * 4] = c[0];
    data[i * 4 + 1] = c[1];
    data[i * 4 + 2] = c[2];
    data[i * 4 + 3] = a;
  };

  // Schatten am Boden
  const [cx] = toCanvas(0, -18, f);
  const rx = Math.max(8, (Math.abs(f.rot) > 45 ? 34 : 21 + 2 * f.sit) + f.y * 0.7);
  for (const [row, r] of [[GY + 1, rx], [GY + 2, rx * 0.8]] as const) {
    for (let x = Math.round(cx - r); x <= Math.round(cx + r); x++) if (x >= 0 && x < W) set(row * W + x, [60, 45, 30], 50);
  }

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let k = grid[i];
      if (!k && ((x > 0 && grid[i - 1]) || (x < W - 1 && grid[i + 1]) || (y > 0 && grid[i - W]) || (y < H - 1 && grid[i + W]))) k = 'O';
      if (!k) continue;
      if (f.tint) k = k === 'K' ? 'R' : k === 'H' ? 'Q' : k;
      set(i, RGB[k]!);
    }
  }

  const [hx, hy] = toCanvas(f.hx, headY(f), f);
  for (const p of parts) {
    const sprite = SPRITES[p.k];
    const sx = Math.round((p.abs ? p.x : hx + p.x) - sprite[0].length / 2);
    const sy = Math.round((p.abs ? p.y : hy + p.y) - sprite.length / 2);
    sprite.forEach((row, ry) => {
      for (let rx2 = 0; rx2 < row.length; rx2++) {
        const ch = row[rx2]!;
        const X = sx + rx2;
        const Y = sy + ry;
        if (ch === '.' || X < 0 || Y < 0 || X >= W || Y >= H) continue;
        set(Y * W + X, RGB[ch]!);
      }
    });
  }
}
