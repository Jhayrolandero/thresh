/**
 * Ordered (Bayer) dithering, the pure half: the threshold matrix, a small value noise, one intensity field per art
 * variant and the pixel pass that turns a field into RGBA. No DOM here, so all of it runs under test.
 */

export type DitherVariant = "backdrop" | "strip" | "orb" | "diamond" | "ring";
export type DitherTone = "ink" | "warm" | "teal";

/** Intensity 0..1 at (u, v) in 0..1 across the canvas; aspect is width / height; t is seconds. */
export type DitherField = (u: number, v: number, aspect: number, t: number) => number;

type Rgb = readonly [number, number, number];

/** The canvas palette (the colours canvas-motion.css used): base for on pixels, highlight for the brightest ones. */
export const DITHER_TONES: Record<DitherTone, { base: Rgb; highlight: Rgb }> = {
  warm: { base: [0xff, 0x5a, 0x26], highlight: [0xff, 0xb5, 0x9c] },
  teal: { base: [0x3f, 0xa7, 0x9b], highlight: [0xa7, 0xe3, 0xdc] },
  ink: { base: [0xf5, 0xf5, 0xf5], highlight: [0xf5, 0xf5, 0xf5] },
};

/** On pixels whose field is above this use the tone's highlight colour. */
export const HIGHLIGHT_ABOVE = 0.72;

/** CSS px per dither cell: one canvas pixel is one cell. */
export const DITHER_CELL_PX: Record<DitherVariant, number> = { backdrop: 3, strip: 2, orb: 2, diamond: 2, ring: 2 };

/** The classic 8x8 Bayer index matrix (0..63). */
export const BAYER_8: readonly (readonly number[])[] = [
  [0, 32, 8, 40, 2, 34, 10, 42],
  [48, 16, 56, 24, 50, 18, 58, 26],
  [12, 44, 4, 36, 14, 46, 6, 38],
  [60, 28, 52, 20, 62, 30, 54, 22],
  [3, 35, 11, 43, 1, 33, 9, 41],
  [51, 19, 59, 27, 49, 17, 57, 25],
  [15, 47, 7, 39, 13, 45, 5, 37],
  [63, 31, 55, 23, 61, 29, 53, 21],
];

/** The threshold a cell's field must pass to be on: (bayer + 0.5) / 64, so it is never 0 or 1. */
export function bayerThreshold(x: number, y: number): number {
  return (BAYER_8[y & 7][x & 7] + 0.5) / 64;
}

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);
const smooth = (n: number) => n * n * (3 - 2 * n);

function smoothstep(edge0: number, edge1: number, n: number): number {
  return smooth(clamp01((n - edge0) / (edge1 - edge0)));
}

/** A repeatable pseudo-random value in 0..1 for an integer lattice point. */
function hash2(ix: number, iy: number): number {
  const s = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Smoothly interpolated value noise, 0..1. */
export function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smooth(x - ix);
  const fy = smooth(y - iy);
  const top = hash2(ix, iy) + (hash2(ix + 1, iy) - hash2(ix, iy)) * fx;
  const bottom = hash2(ix, iy + 1) + (hash2(ix + 1, iy + 1) - hash2(ix, iy + 1)) * fx;
  return top + (bottom - top) * fy;
}

/** Fractal noise: octaves of value noise, each twice as fine and half as strong, normalised back to 0..1. */
export function fbm(x: number, y: number, octaves = 4): number {
  let sum = 0;
  let weight = 0;
  let amplitude = 1;
  let frequency = 1;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x * frequency + i * 17.3, y * frequency + i * 9.1) * amplitude;
    weight += amplitude;
    amplitude /= 2;
    frequency *= 2;
  }
  return sum / weight;
}

/** Seconds for the light to go once round the shapes. */
const LIGHT_PERIOD_S = 12;

/** The unit light direction at time t: it circles above the shape, tilted toward the viewer. */
export function lightAt(t: number): readonly [number, number, number] {
  const angle = (t / LIGHT_PERIOD_S) * Math.PI * 2 - Math.PI * 0.75;
  const x = Math.cos(angle) * 0.62;
  const y = Math.sin(angle) * 0.62;
  const z = 0.78;
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
}

/** Lambert shading with a little ambient, so the dark side keeps sparse pixels. */
function shade(nx: number, ny: number, nz: number, t: number): number {
  const [lx, ly, lz] = lightAt(t);
  return 0.1 + 0.9 * Math.max(0, nx * lx + ny * ly + nz * lz);
}

/** (u, v) as offsets from the centre in units of the shorter side, so shapes stay round on any aspect. */
function centred(u: number, v: number, aspect: number): [number, number] {
  return aspect >= 1 ? [(u - 0.5) * aspect, v - 0.5] : [u - 0.5, (v - 0.5) / aspect];
}

/**
 * Past a shape's edge (d = 1 at the edge) the field carries on from the edge's own shade and fades to 0 over RIM_WIDTH,
 * so a lit edge dissolves into sparse pixels and a dark one stays dark.
 */
export const RIM_WIDTH = 0.3;

function rim(d: number, edgeShade: number): number {
  const fade = 1 - (d - 1) / RIM_WIDTH;
  return fade <= 0 ? 0 : edgeShade * fade * fade;
}

/** Orb radius, in units of the shorter side. */
export const ORB_RADIUS = 0.33;

const orb: DitherField = (u, v, aspect, t) => {
  const [x, y] = centred(u, v, aspect);
  const nx = x / ORB_RADIUS;
  const ny = y / ORB_RADIUS;
  const d = Math.hypot(nx, ny);
  if (d >= 1) return rim(d, shade(nx / d, ny / d, 0, t));
  return shade(nx, ny, Math.sqrt(1 - d * d), t);
};

/** Diamond half-diagonal and how steep its four facets lean (a low pyramid seen from above). */
export const DIAMOND_HALF = 0.48;
const FACET_TILT = 0.7;

const diamond: DitherField = (u, v, aspect, t) => {
  const [x, y] = centred(u, v, aspect);
  const d = (Math.abs(x) + Math.abs(y)) / DIAMOND_HALF;
  if (d >= 1) return 0;
  const sx = x < 0 ? -1 : 1;
  const sy = y < 0 ? -1 : 1;
  const length = Math.hypot(FACET_TILT, FACET_TILT, 1);
  const facet = shade((sx * FACET_TILT) / length, (sy * FACET_TILT) / length, 1 / length, t);
  // Each facet is a touch brighter toward the ridge at the centre.
  return clamp01(facet * (1.08 - 0.3 * d));
};

/** Ring centre radius and tube half-width, in units of the shorter side. */
export const RING_RADIUS = 0.3;
export const RING_TUBE = 0.1;

const ring: DitherField = (u, v, aspect, t) => {
  const [x, y] = centred(u, v, aspect);
  const r = Math.hypot(x, y);
  const across = (r - RING_RADIUS) / RING_TUBE;
  const d = Math.abs(across);
  const out = r === 0 ? 0 : across / r;
  if (d >= 1) return rim(d, shade((x * out) / d, (y * out) / d, 0, t));
  return shade(x * out, y * out, Math.sqrt(1 - d * d), t);
};

/** Mid-density noise drifting left to right. */
const strip: DitherField = (u, v, aspect, t) => {
  const n = fbm(u * aspect * 3 - t * 0.35, v * 3);
  return 0.9 * smoothstep(0.3, 0.75, n);
};

/** Slow drifting blobs: mostly empty, clusters that thin out into single pixels. */
const backdrop: DitherField = (u, v, aspect, t) => {
  const n = fbm(u * aspect * 2.2 - t * 0.05, v * 2.2 + t * 0.02);
  return 0.9 * smoothstep(0.58, 0.85, n);
};

export const DITHER_FIELDS: Record<DitherVariant, DitherField> = { backdrop, strip, orb, diamond, ring };

/**
 * Dithers a field into RGBA pixels (width x height, row-major, 4 bytes each): a pixel is on when its field passes the
 * Bayer threshold; off pixels are fully transparent so whatever is behind the canvas shows through.
 */
export function ditherPixels(out: Uint8ClampedArray, width: number, height: number, field: DitherField, tone: DitherTone, t: number): void {
  const { base, highlight } = DITHER_TONES[tone];
  const aspect = width / height;
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const value = field((x + 0.5) / width, v, aspect, t);
      if (value <= bayerThreshold(x, y)) {
        out[i + 3] = 0;
        continue;
      }
      const colour = value > HIGHLIGHT_ABOVE ? highlight : base;
      out[i] = colour[0];
      out[i + 1] = colour[1];
      out[i + 2] = colour[2];
      out[i + 3] = 255;
    }
  }
}
