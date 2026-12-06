import { describe, expect, it } from "vitest";

import {
  BAYER_8,
  DIAMOND_HALF,
  DITHER_FIELDS,
  DITHER_TONES,
  ORB_RADIUS,
  RIM_WIDTH,
  RING_RADIUS,
  RING_TUBE,
  bayerThreshold,
  ditherPixels,
  lightAt,
  type DitherVariant,
} from "@/common/dither/dither-field";

const VARIANTS = Object.keys(DITHER_FIELDS) as DitherVariant[];

describe("BAYER_8", () => {
  it("is an 8x8 permutation of 0..63", () => {
    expect(BAYER_8).toHaveLength(8);
    for (const row of BAYER_8) expect(row).toHaveLength(8);
    expect(BAYER_8.flat().toSorted((a, b) => a - b)).toEqual(Array.from({ length: 64 }, (_, i) => i));
  });

  it("thresholds sit strictly between 0 and 1 and wrap every 8 cells", () => {
    expect(bayerThreshold(0, 0)).toBeCloseTo(0.5 / 64);
    expect(bayerThreshold(8, 16)).toBe(bayerThreshold(0, 0));
    for (const value of BAYER_8.flat()) expect((value + 0.5) / 64).toBeLessThan(1);
  });
});

describe("DITHER_FIELDS", () => {
  it.each(VARIANTS)("%s stays in 0..1 across the canvas, aspects and time", (variant) => {
    const field = DITHER_FIELDS[variant];
    for (const aspect of [0.5, 1, 3.2]) {
      for (const t of [0, 1.7, 9.3, 120]) {
        for (let i = 0; i <= 20; i++) {
          for (let j = 0; j <= 20; j++) {
            const value = field(i / 20, j / 20, aspect, t);
            expect(value).toBeGreaterThanOrEqual(0);
            expect(value).toBeLessThanOrEqual(1);
          }
        }
      }
    }
  });

  it.each([0, 3, 7.5])("orb is brighter at its lit side than at its edge (t=%s)", (t) => {
    const [lx, ly] = lightAt(t);
    const toward = Math.hypot(lx, ly);
    const at = (d: number) => DITHER_FIELDS.orb(0.5 + (lx / toward) * ORB_RADIUS * d, 0.5 + (ly / toward) * ORB_RADIUS * d, 1, t);
    expect(at(0.5)).toBeGreaterThan(at(1.05));
    // The far side, away from the light, is darker than the lit side too.
    expect(at(0.5)).toBeGreaterThan(at(-0.9));
  });

  it("orb, diamond and ring are 0 outside their shapes", () => {
    const t = 4;
    const orbOut = 0.5 + ORB_RADIUS * (1 + RIM_WIDTH) + 0.01;
    expect(DITHER_FIELDS.orb(orbOut, 0.5, 1, t)).toBe(0);
    expect(DITHER_FIELDS.orb(0.02, 0.02, 1, t)).toBe(0);

    expect(DITHER_FIELDS.diamond(0.5 + DIAMOND_HALF * 0.6, 0.5 + DIAMOND_HALF * 0.6, 1, t)).toBe(0);
    expect(DITHER_FIELDS.diamond(0.02, 0.5 - 0.01, 1, t)).toBe(0);

    expect(DITHER_FIELDS.ring(0.5, 0.5, 1, t)).toBe(0);
    const ringOut = 0.5 + RING_RADIUS + RING_TUBE * (1 + RIM_WIDTH) + 0.01;
    expect(DITHER_FIELDS.ring(ringOut, 0.5, 1, t)).toBe(0);
  });

  it("the diamond's four facets take different shades", () => {
    const shades = [
      [0.4, 0.4],
      [0.6, 0.4],
      [0.4, 0.6],
      [0.6, 0.6],
    ].map(([u, v]) => DITHER_FIELDS.diamond(u, v, 1, 2).toFixed(3));
    expect(new Set(shades).size).toBe(4);
  });

  // The mean field is about the share of cells a Bayer pass turns on.
  it("the backdrop is mostly empty and the strip is mid density", () => {
    const density = (variant: DitherVariant) => {
      let sum = 0;
      for (const t of [0, 40]) for (let i = 0; i < 80; i++) for (let j = 0; j < 40; j++) sum += DITHER_FIELDS[variant](i / 80, j / 40, 3, t);
      return sum / (2 * 80 * 40);
    };
    expect(density("backdrop")).toBeGreaterThan(0.02);
    expect(density("backdrop")).toBeLessThan(0.2);
    expect(density("strip")).toBeGreaterThan(0.3);
    expect(density("strip")).toBeLessThan(0.65);
  });
});

describe("ditherPixels", () => {
  it("leaves off pixels fully transparent and colours on pixels by the tone", () => {
    const width = 16;
    const height = 8;
    const out = new Uint8ClampedArray(width * height * 4).fill(7);
    const half = (u: number) => (u < 0.5 ? 0 : u < 0.75 ? 0.6 : 1);
    ditherPixels(out, width, height, (u) => half(u), "warm", 0);
    const pixel = (x: number, y: number) => Array.from(out.slice((y * width + x) * 4, (y * width + x) * 4 + 4));
    expect(pixel(0, 0)[3]).toBe(0);
    expect(pixel(15, 3)).toEqual([...DITHER_TONES.warm.highlight, 255]);
    const midOn = [10, 11].flatMap((x) => [0, 1, 2, 3].map((y) => pixel(x, y))).filter((p) => p[3] === 255);
    expect(midOn.length).toBeGreaterThan(0);
    for (const p of midOn) expect(p).toEqual([...DITHER_TONES.warm.base, 255]);
  });
});
