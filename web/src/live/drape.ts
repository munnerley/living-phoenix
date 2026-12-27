import { toX, toZ } from '../../../shared/geo.ts';

/** Laying flat things on uneven ground: a picture of an area (radar, smoke, a heat map) and the outline of one (a fire, a flood). */
export type Box = [west: number, south: number, east: number, north: number];
type Ground = (x: number, z: number) => number;
export interface Draped { pos: Float32Array; uv: Float32Array; index: Uint32Array }

/**
 * A grid over `box`, with a point at least every `step` metres and `lift` metres above the ground. What lies outside `within`
 * is left out, and the rest of the picture keeps its place. Null when nothing is left.
 */
export function drape(box: Box, within: Box, ground: Ground, step: number, lift: number): Draped | null {
  const w = Math.max(box[0], within[0]), s = Math.max(box[1], within[1]), e = Math.min(box[2], within[2]), n = Math.min(box[3], within[3]); if (w >= e || s >= n) return null;
  const x0 = toX(w), x1 = toX(e), z0 = toZ(n), z1 = toZ(s), nx = Math.max(1, Math.ceil((x1 - x0) / step - 1e-6)), nz = Math.max(1, Math.ceil((z1 - z0) / step - 1e-6)), W = nx + 1;
  const u0 = (w - box[0]) / (box[2] - box[0]), u1 = (e - box[0]) / (box[2] - box[0]), v0 = (n - box[1]) / (box[3] - box[1]), v1 = (s - box[1]) / (box[3] - box[1]);
  const pos = new Float32Array(W * (nz + 1) * 3), uv = new Float32Array(W * (nz + 1) * 2), index = new Uint32Array(nx * nz * 6); let i = 0, k = 0;
  for (let b = 0; b <= nz; b++) for (let a = 0; a <= nx; a++, i++) { const p = a / nx, q = b / nz, x = x0 + (x1 - x0) * p, z = z0 + (z1 - z0) * q; pos.set([x, ground(x, z) + lift, z], i * 3); uv.set([u0 + (u1 - u0) * p, v0 + (v1 - v0) * q], i * 2); }
  for (let b = 0; b < nz; b++) for (let a = 0; a < nx; a++) { const o = b * W + a; index.set([o, o + W, o + 1, o + 1, o + W, o + W + 1], k); k += 6; }
  return { pos, uv, index };
}

/** A line of [lon, lat] points as pairs of points at most `step` metres apart, on the ground. Pieces that leave `within` are left out. */
export function cut(line: [number, number][], within: Box, ground: Ground, step: number, lift: number): number[] {
  const P: number[] = [], x0 = toX(within[0]), x1 = toX(within[2]), z0 = toZ(within[3]), z1 = toZ(within[1]), on = (x: number, z: number) => x >= x0 && x <= x1 && z >= z0 && z <= z1;
  for (let i = 0; i + 1 < line.length; i++) {
    const ax = toX(line[i][0]), az = toZ(line[i][1]), bx = toX(line[i + 1][0]), bz = toZ(line[i + 1][1]), n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step - 1e-6));
    for (let k = 0; k < n; k++) { const x = ax + ((bx - ax) * k) / n, z = az + ((bz - az) * k) / n, X = ax + ((bx - ax) * (k + 1)) / n, Z = az + ((bz - az) * (k + 1)) / n; if (on(x, z) && on(X, Z)) P.push(x, ground(x, z) + lift, z, X, ground(X, Z) + lift, Z); }
  }
  return P;
}
