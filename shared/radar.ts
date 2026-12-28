/** Reading the weather: what a radar picture's colors mean, how hard it rains there, and where a satellite sees cloud. No drawing here. */
export type Area = [west: number, south: number, east: number, north: number];
export interface Covers { west: number; south: number; east: number; north: number }
/** No echo. */
export const DRY = -99;

/** RainViewer's "Universal Blue": the echo (dBZ) each color stands for, evenly graded from one to the next. */
const BLUE: [dbz: number, r: number, g: number, b: number][] = [[15, 136, 221, 238], [20, 0, 163, 224], [25, 0, 119, 170], [30, 0, 85, 136], [34, 0, 71, 104], [35, 255, 238, 0], [40, 255, 170, 0], [44, 255, 129, 0], [45, 255, 68, 0], [50, 193, 0, 0], [54, 93, 0, 0], [55, 255, 170, 255], [64, 255, 78, 255], [65, 255, 255, 255]];
const TABLE = BLUE.flatMap(([d, ...c], i) => { const n = BLUE[i + 1]; return n ? Array.from({ length: n[0] - d }, (_, k) => [d + k, ...c.map((v, j) => v + ((n[j + 1] - v) * k) / (n[0] - d))]) : [[d, ...c]]; });
/** The echo a point of the picture shows. Below 15 dBZ the colors are see-through, and the fainter the less there is. */
export function echo(r: number, g: number, b: number, a: number): number {
  if (a < 40) return DRY; if (a < 235) return Math.min(14.9, ((a - 73) / 117) * 14);
  let best = DRY, near = Infinity; for (const [d, x, y, z] of TABLE) { const q = (x - r) ** 2 + (y - g) ** 2 + (z - b) ** 2; if (q < near) { near = q; best = d; } } return best;
}
/** Rain at the ground (mm/h) for an echo, by the relation the US radars use (Z = 300 R^1.4). Hail makes more echo than its water: it counts as 53 dBZ at most. */
export const rate = (dbz: number) => (dbz < 12 ? 0 : (10 ** (Math.min(dbz, 53) / 10) / 300) ** (1 / 1.4));

/** The echoes of a square radar picture in Web Mercator, laid on n by n even steps of an area: from its north-west corner, row by row. */
export function echoes(px: ArrayLike<number>, size: number, over: Covers, area: Area, n: number): Float32Array {
  const out = new Float32Array(n * n).fill(DRY), R = Math.PI / 180, M = (lat: number) => Math.asinh(Math.tan(lat * R)), top = M(over.north), tall = top - M(over.south);
  for (let j = 0; j < n; j++) { const v = Math.floor(((top - M(area[3] + ((area[1] - area[3]) * (j + 0.5)) / n)) / tall) * size); if (v < 0 || v >= size) continue; for (let i = 0; i < n; i++) { const u = Math.floor(((area[0] + ((area[2] - area[0]) * (i + 0.5)) / n - over.west) / (over.east - over.west)) * size); if (u < 0 || u >= size) continue; const o = (v * size + u) * 4; out[j * n + i] = echo(px[o], px[o + 1], px[o + 2], px[o + 3]); } }
  return out;
}

const S = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/**
 * What stands over one spot, 0 to 1: a deck that hides the sun, and a veil that only dims it. The satellite looks down, so of high cloud it
 * cannot say what is under it: there the deck is as much as the airport reports (`below`). Where the radar sees rain there is a deck.
 */
export function overhead(cover: number, top: number, below: number, dbz = DRY): { deck: number; veil: number } { const c = cover / 100, high = S(50, 70, top); return { deck: Math.max(c * (1 - high + high * below), S(12, 28, dbz)), veil: c * high }; }
