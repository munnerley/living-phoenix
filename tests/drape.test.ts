import { describe, expect, it } from 'vitest';
import { toLat, toLon } from '../shared/geo.ts';
import { cut, drape } from '../web/src/live/drape.ts';

/** a slope, so that what follows the ground can be told from what is flat */
const ground = (x: number, z: number) => 100 + x * 0.01 - z * 0.02;
const box = (x0: number, z1: number, x1: number, z0: number): [number, number, number, number] => [toLon(x0), toLat(z1), toLon(x1), toLat(z0)]; // west, south, east, north of a box in metres
const all = box(-50000, 50000, 50000, -50000);
const pt = (g: { pos: Float32Array }, i: number) => [...g.pos.slice(i * 3, i * 3 + 3)];

describe('a picture laid on the ground', () => {
  const g = drape(box(0, 1000, 2000, 0), all, ground, 500, 5)!;
  it('lies a little above the ground at every point', () => { for (let i = 0; i < g.pos.length / 3; i++) { const [x, y, z] = pt(g, i); expect(y).toBeCloseTo(ground(x, z) + 5, 1); } });
  it('has a point at least every so many metres', () => { expect(g.pos.length / 3).toBe(5 * 3); expect(g.index.length).toBe(4 * 2 * 6); });
  it('puts the top left of the picture in the north-west', () => { const [x, , z] = pt(g, 0); expect(x).toBeCloseTo(0, 0); expect(z).toBeCloseTo(0, 0); expect([...g.uv.slice(0, 2)]).toEqual([0, 1]); const last = g.pos.length / 3 - 1, [xe, , zs] = pt(g, last); expect(xe).toBeCloseTo(2000, 0); expect(zs).toBeCloseTo(1000, 0); expect([...g.uv.slice(last * 2)]).toEqual([1, 0]); });
  it('is cut off at the edge of the map, and what is left stays in its place', () => { const h = drape(box(0, 1000, 2000, 0), box(1000, 1000, 9000, -9000), ground, 500, 5)!; const [x] = pt(h, 0); expect(x).toBeCloseTo(1000, 0); expect(h.uv[0]).toBeCloseTo(0.5, 3); expect(h.uv[h.uv.length - 2]).toBeCloseTo(1, 3); });
  it('is nothing at all when it is off the map', () => expect(drape(box(0, 1000, 2000, 0), box(5000, 9000, 9000, 5000), ground, 500, 5)).toBeNull());
});

describe('an outline laid on the ground', () => {
  const ring = [[0, 0], [1000, 0], [1000, 500], [0, 0]].map(([x, z]) => [toLon(x), toLat(z)] as [number, number]);
  it('is cut into short pieces that follow the ground, and joined up', () => { const p = cut(ring, all, ground, 100, 5); for (let i = 0; i < p.length; i += 6) { expect(Math.hypot(p[i + 3] - p[i], p[i + 5] - p[i + 2])).toBeLessThanOrEqual(100.5); expect(p[i + 1]).toBeCloseTo(ground(p[i], p[i + 2]) + 5, 1); if (i) expect(Math.hypot(p[i] - p[i - 3], p[i + 2] - p[i - 1])).toBeLessThan(1e-6); } expect(p.length / 6).toBe(10 + 5 + 12); });
  it('leaves out the pieces off the map', () => { const p = cut(ring, box(-50000, 50000, 500, -50000), ground, 100, 5); expect(p.length).toBeGreaterThan(0); for (let i = 0; i < p.length; i += 3) expect(p[i]).toBeLessThanOrEqual(500.5); });
});
