import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodeTile } from '../../../web/src/engine/codec.ts';
import { along, between, facing, surface } from '../../../web/src/live/riverlife.ts';

const file = (f: string) => readFileSync(new URL(`../static/${f}`, import.meta.url));
const life = JSON.parse(file('river-life.json').toString()), river = JSON.parse(file('river.json').toString()) as { reaches: { id: string; line: number[] }[] };
const b = gunzipSync(file('river-cast.bin.gz')), cast = decodeTile(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer);

describe('what lives on the river', () => {
  it('goes round its moves and comes back to the first', () => {
    expect(between(0, 2, 24)).toEqual([0, 1, 0]);
    const [i, j, f] = between(1.99, 2, 24); expect([i, j]).toEqual([23, 0]); expect(f).toBeGreaterThan(0.8);
    expect(between(5, 0, 1)).toEqual([0, 0, 0]);
  });
  it('faces the way the water goes', () => {
    // a turn about the upright by a takes x to (cos a, -sin a) in x and z
    for (const [x, z] of [[1, 0], [0, 1], [-0.6, 0.8], [0, -1]]) { const a = facing(x, z); expect(Math.cos(a)).toBeCloseTo(x); expect(-Math.sin(a)).toBeCloseTo(z); }
  });
  it('finds a place along a line', () => {
    const w = { p: new Float32Array([0, 5, 0, 10, 0, 100, 4, 0, 20, 100, 100, 3, 50, 20, 150]), len: 150 };
    expect(along(w, 50)).toMatchObject({ x: 50, y: 4.5, z: 0, half: 15, tx: 1, tz: 0 }); expect(along(w, 125)).toMatchObject({ x: 100, z: 25, tx: 0, tz: 1 }); expect(along(w, 999)).toMatchObject({ x: 100, z: 50 });
  });
  it('floats on a surface that is not level from bank to bank', () => {
    const w = { p: new Float32Array([0, 5, 0, 10, 0, 100, 4, 0, 10, 100]), len: 100, across: [6, 5, 5, 5, 7, 4, 4, 4, 4, 5] }, o = along(w, 50);
    expect(surface(w, o, 0)).toBeCloseTo(4.5); expect(surface(w, o, -10)).toBeCloseTo(5); expect(surface(w, o, 10)).toBeCloseTo(6); expect(surface(w, o, 7.5)).toBeCloseTo(5.25); expect(surface(w, o, 99)).toBeCloseTo(6); expect(surface(w, along(w, 100), 0)).toBeCloseTo(4);
  });
  it('names only models and reaches there are', () => {
    const ids = new Set(Object.keys(cast.head.models)), reaches = new Set(river.reaches.map((r) => r.id));
    for (const d of life.drift) { expect(reaches.has(d.reach)).toBe(true); for (const m of d.models) expect(ids.has(m)).toBe(true); }
    for (const d of [...life.fly, ...life.bank]) { expect(reaches.has(d.reach)).toBe(true); expect(ids.has(d.model)).toBe(true); }
    for (const s of life.stand) expect(ids.has(s.model)).toBe(true);
  });
  it('stands beside or in the river, horses on the bank', () => {
    for (const s of life.stand) {
      let far = Infinity; for (const r of river.reaches) for (let i = 0; i < r.line.length; i += 3) far = Math.min(far, Math.hypot(r.line[i] - s.at[0], r.line[i + 1] - s.at[1]) - r.line[i + 2] / 2);
      expect(far).toBeLessThan(40); if (s.model.startsWith('EQ')) expect(far).toBeGreaterThan(1);
    }
  });
  it('has whole models, their feet or keels about the ground', () => {
    const { p, i, k } = cast.s;
    for (const [id, m] of Object.entries<{ parts: number[][] }>(cast.head.models)) for (const [v0, nv, i0, ni, first, n] of m.parts) {
      expect(ni % 3).toBe(0); expect((first + n) * 10).toBeLessThanOrEqual(k.length); let hi = 0, low = Infinity; for (let a = i0; a < i0 + ni; a++) hi = Math.max(hi, i[a]); for (let v = v0; v < v0 + nv; v++) low = Math.min(low, p[v * 3 + 1] / 1024);
      expect(hi, id).toBeLessThan(nv); expect(low, id).toBeGreaterThan(-4);
    }
  });
});
