import { describe, expect, it } from 'vitest';
import { CLOSED, coded, Flow, flowLines, reachOf, Spell, tilesOver, type FlowLine } from '../shared/flow.ts';
import { toLat, toLon, toX, toZ } from '../shared/geo.ts';
import { encode, traffic } from './invented-traffic.ts';
import { lay, LINK, ONE, RAISED, ribbon, speeds } from '../web/src/live/ribbon.ts';

const line = (p: number[], r: number, o: Partial<FlowLine> = {}): FlowLine => ({ p: Float64Array.from(p), r, closed: false, cl: 0, link: false, half: false, ...o });
const at = (x: number, z: number, zoom: number) => { const t = tilesOver(toLon(x), toLat(z), toLon(x), toLat(z), zoom, 1); return t.list[0]!; };

describe('tiles of traffic', () => {
  const z = 14, [x, y] = at(500, 500, z);
  const read = (b: Uint8Array) => flowLines(b, z, x, y, toX, toZ);
  it('come out as lines in metres, where they were put in', () => {
    const [l, m] = read(encode([{ p: [400, 400, 600, 500, 700, 500], tags: { road_category: 'motorway_link', relative_speed: 0.42 } }, { p: [0, 0, 100, 0], tags: { road_category: 'primary', relative_speed: 1, part_of_two_way_road: true } }], z, x, y));
    [400, 400, 600, 500, 700, 500].forEach((v, i) => expect(Math.abs(l!.p[i]! - v)).toBeLessThan(0.5)); expect(l).toMatchObject({ r: 0.42, cl: 0, link: true, closed: false, half: false }); expect(m).toMatchObject({ r: 1, cl: 2, link: false, half: true });
  });
  it('mark a closed road, which has no speed, and leave out a road without either', () => {
    const got = read(encode([{ p: [0, 0, 50, 0], tags: { road_category: 'secondary', road_closure: true } }, { p: [0, 0, 50, 0], tags: { road_category: 'secondary' } }], z, x, y)); expect(got.length).toBe(1); expect(got[0]!.closed).toBe(true); expect(coded(got[0]!)).toBe(CLOSED);
  });
  it('leave out layers of other names and take an unknown kind of road for a small one', () => {
    expect(read(encode([{ p: [0, 0, 50, 0], tags: { relative_speed: 1 } }], z, x, y, 'Incidents'))).toEqual([]); expect(read(encode([{ p: [0, 0, 50, 0], tags: { relative_speed: 1, road_category: 'track' } }], z, x, y))[0]!.cl).toBe(6);
  });
  it('say so when they are broken', () => { const b = encode([{ p: [0, 0, 50, 0], tags: { relative_speed: 1 } }], z, x, y); expect(() => read(b.subarray(0, b.length - 9))).toThrow(); expect(read(new Uint8Array())).toEqual([]); });
  it('are as few as asked for, and closer the smaller the view', () => {
    const over = (r: number) => tilesOver(toLon(-r), toLat(r), toLon(r), toLat(-r), 14, 12); for (const r of [300, 3000, 12000, 60000]) expect(over(r).list.length).toBeLessThanOrEqual(12); expect(over(300).z).toBe(14); expect(over(60000).z).toBeLessThan(over(12000).z);
  });
});

describe('the speed on a piece of road', () => {
  it('is that of the traffic that goes the same way', () => {
    const f = new Flow([line([0, 0, 500, 0], 0.9), line([500, -20, 0, -20], 0.2)]); expect(f.at(250, 3, 1, 0, 0, false, true)!.r).toBe(0.9); expect(f.at(250, -17, -1, 0, 0, false, true)!.r).toBe(0.2); expect(f.at(250, -10, 0, 1, 0, false, true)).toBeNull();
  });
  it('is not taken from a crossing road or from one far away', () => { const f = new Flow([line([0, -500, 0, 500], 0.1), line([0, 80, 900, 80], 0.3)]); expect(f.at(0, 0, 1, 0, 0, false, true)).toBeNull(); expect(f.at(300, 0, 1, 0, 0, false, true)).toBeNull(); });
  it('of a quiet street is unknown, and not that of the busy road beside it', () => {
    const l = [line([0, 0, 500, 0], 0.4, { cl: 3, half: true })]; expect(new Flow(l, reachOf(14)).at(250, 14, 1, 0, 5, false, false)).toBeNull(); expect(new Flow(l, reachOf(12)).at(250, 11, 1, 0, 5, false, false)).toBeNull();
    expect(new Flow(l, reachOf(14)).at(250, 2, 1, 0, 3, false, false)!.r).toBe(0.4); expect(new Flow(l, reachOf(10)).at(250, 14, 1, 0, 3, false, false)!.r).toBe(0.4); // the tiles of the whole city are drawn more roughly
  });
  it('of a ramp is that of the ramp, though the freeway beneath it is as near', () => {
    const f = new Flow([line([0, 0, 500, 0], 1), line([0, 9, 500, 9], 0.2, { link: true })]); expect(f.at(200, 4, 1, 0, 0, true, true)!.r).toBe(0.2); expect(f.at(200, 5, 1, 0, 0, false, true)!.r).toBe(1);
  });
  it('is found for both ways of a street, from two halves or from one line for both', () => {
    const two = new Flow([line([0, 0, 300, 0], 0.8, { cl: 3, half: true }), line([300, 0, 0, 0], 0.4, { cl: 3, half: true })]); expect([two.at(100, 1, 1, 0, 3, false, false)!.r, two.at(100, 1, -1, 0, 3, false, false)!.r]).toEqual([0.8, 0.4]);
    const one = new Flow([line([0, 0, 300, 0], 0.6, { cl: 3 })]); expect(one.at(100, 1, -1, 0, 3, false, false)!.r).toBe(0.6); expect(one.at(100, 1, -1, 0, 3, false, true)).toBeNull();
    const half = new Flow([line([0, 0, 300, 0], 0.6, { cl: 3, half: true })]); expect(half.at(100, 1, -1, 0, 3, false, false)).toBeNull();
  });
  it('is never that of the other side of a freeway', () => expect(new Flow([line([500, -15, 0, -15], 0.1)]).at(200, 0, 1, 0, 0, false, false)).toBeNull());
});

describe('a spell of live traffic', () => {
  it('ends by itself, and lasts as long again when it is asked for once more', () => {
    const s = new Spell(300e3); expect(s.on(0)).toBe(false); s.begin(1000); expect([1000, 200e3, 300999].map((t) => s.on(t))).toEqual([true, true, true]); expect(s.on(301000)).toBe(false); expect(s.on(9e6)).toBe(false);
    s.begin(9e6); expect(s.on(9e6 + 299e3)).toBe(true); expect(s.on(9e6 + 300e3)).toBe(false);
  });
});

describe('a ribbon along a road', () => {
  const Q = 16, pts = (p: number[][]) => Int16Array.from(p.flat().map((v) => v * Q));
  const r = ribbon(pts([[0, 0, 0], [200, 8, 0], [200, 8, 100]]), Uint16Array.of(3), Uint8Array.of(0 | ONE, 48, 3), 1000, 2000, 1 / Q, 80);
  it('is as wide as the road, and cut in short pieces', () => {
    expect(r.of.length).toBe(3 + 2); expect(r.kind.length).toBe(6 * 2); expect(r.index.length).toBe(5 * 6); const w = (i: number) => Math.hypot(r.off[i * 3]!, r.off[i * 3 + 2]!) / 256; expect(w(0)).toBeCloseTo(6, 1); expect(w(6)).toBeCloseTo(6 * Math.SQRT2, 1);
    expect([...r.pos.slice(0, 4)]).toEqual([0, 0, 0, -1]); expect(r.off[2]).toBe(-6 * 256); expect(r.off[5]).toBe(6 * 256); // eastward: the right side is south
  });
  it('grows wider where the road does, also between two of its points', () => {
    const q = ribbon(pts([[0, 0, 0], [160, 0, 0], [200, 0, 0]]), Uint16Array.of(3), Uint8Array.of(3, 40, 2), 0, 0, 1 / Q, 80, Uint8Array.of(40, 80, 80)); expect([0, 2, 4, 6].map((i) => Math.abs(q.off[i * 3 + 2]!) / 256)).toEqual([5, 7.5, 10, 10]);
  });
  it('knows where each piece lies in the city', () => { expect(r.seg[0]).toBeCloseTo(1000 + 200 / 6, 0); expect(r.seg[1]).toBeCloseTo(2000, 0); expect([r.seg[2], r.seg[3]]).toEqual([1, 0]); expect([...r.seg.slice(-2)]).toEqual([0, 1]); });
  it('leans as the ground does, but not on a bridge', () => {
    const make = (k: number) => { const q = ribbon(pts([[0, 0, 0], [50, 0, 0]]), Uint16Array.of(2), Uint8Array.of(k, 80, 2), 0, 0, 1 / Q, 80); lay(q, 0, 0, 1 / Q, (_x, z) => z * 0.1); return [q.off[1]! / 256, q.off[4]! / 256]; };
    const [a, b] = make(3); expect(a).toBeCloseTo(-1, 1); expect(b).toBeCloseTo(1, 1); expect(make(3 | RAISED)).toEqual([0, 0]);
  });
  it('takes the speeds, each way its own', () => {
    const q = ribbon(pts([[0, 0, 0], [70, 0, 0], [140, 0, 0]]), Uint16Array.of(3), Uint8Array.of(3, 80, 4), 0, 0, 1 / Q, 80), f = speeds(q, new Flow([line([0, 0, 70, 0], 1, { cl: 3, half: true }), line([70, 0, 140, 0], 0.5, { cl: 3, half: true }), line([140, 0, 70, 0], 0, { cl: 3, half: true, closed: true })]));
    expect([...f.data.slice(0, 4)]).toEqual([200, 128, 0, 0]); expect([...f.data.slice(8, 12)]).toEqual([150, 128, 0, 255]); expect([...f.data.slice(16, 20)]).toEqual([100, 128, 0, 255]); expect(f.known).toBe(2);
  });
  it('finds nearly every piece among lines that are moved and cut elsewhere', () => {
    const roads: [number[], number][] = [[[0, 0, 0, 900, 0, 0, 1700, 0, 500], 0 | ONE], [[0, 0, 40, 900, 0, 40, 1700, 0, 540], 0 | ONE | LINK], [[0, 0, -400, 1500, 0, -400], 3]], F: FlowLine[] = []; const z = 13, [x, y] = at(800, 100, z);
    for (const [p, k] of roads) { const flat = p.filter((_, i) => i % 3 !== 1); F.push(...flowLines(encode(traffic(flat, k & 7, !!(k & LINK), !!(k & ONE), 0), z, x, y), z, x, y, toX, toZ)); }
    const s = speeds(ribbon(pts(roads.flatMap(([p]) => [p.slice(0, 3), p.slice(3, 6), p.slice(6)]).filter((q) => q.length)), Uint16Array.of(3, 3, 2), Uint8Array.from(roads.flatMap(([, k]) => [k, 60, 2])), 0, 0, 1 / Q, 80), new Flow(F)); expect(s.known).toBeGreaterThan(55); expect(s.data.filter((v, i) => i % 4 === 1 && v === 0).length).toBeLessThan(3);
  });
});
