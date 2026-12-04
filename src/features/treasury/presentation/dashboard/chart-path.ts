export type Point = { t: number; v: number };

const WIDTH = 400;
const HEIGHT = 100;
const PAD = 8;

/** SVG line and filled-area points for a series, in a 400x100 box with the high at the top. */
export function chartPaths(points: Point[]): { line: string; area: string } {
  if (points.length === 0) return { line: "", area: "" };
  const values = points.map((p) => p.v);
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  const coords = points.map((p, i) => {
    const x = (i / Math.max(points.length - 1, 1)) * WIDTH;
    // A flat series sits in the middle rather than on an edge.
    const y = span === 0 ? HEIGHT / 2 : HEIGHT - PAD - ((p.v - min) / span) * (HEIGHT - 2 * PAD);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = coords.join(" ");
  return { line, area: `0,${HEIGHT} ${line} ${WIDTH},${HEIGHT}` };
}
