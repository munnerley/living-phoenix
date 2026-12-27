import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { check, CITY } from '../shared/city.ts';
import { dayShare } from '../web/src/live/traffic.ts';

const T = { weekday: Array.from({ length: 24 }, (_, i) => (i === 17 ? 0.08 : i ? 0.04 : 0.04)), weekend: Array.from({ length: 24 }, (_, i) => (i === 13 ? 0.08 : 0.04)), days: [1.1, 0.8] as [number, number] };
describe('traffic by the hour', () => {
  it('gives each hour its share, in the middle of the hour, and goes evenly between', () => {
    expect(dayShare(T, 17.5, 3)).toBeCloseTo(0.088, 6); expect(dayShare(T, 17, 3)).toBeCloseTo(0.066, 6); expect(dayShare(T, 13.5, 3)).toBeCloseTo(0.044, 6);
  });
  it('follows the weekend, and changes over at midnight without a jump', () => {
    expect(dayShare(T, 13.5, 0)).toBeCloseTo(0.064, 6); expect(dayShare(T, 13.5, 6)).toBeCloseTo(0.064, 6);
    for (const d of [5, 6, 0, 1]) expect(dayShare(T, 23.999, d)).toBeCloseTo(dayShare(T, 0, (d + 1) % 7), 4);
  });
  it('adds up to a day', () => { let s = 0; for (let h = 0; h < 24; h += 0.25) s += dayShare(T, h, 3) / 4; expect(s).toBeCloseTo((23 * 0.04 + 0.08) * 1.1, 3); });
  it('refuses a pattern that is not a day', () => { expect(() => check({ ...CITY, traffic: { ...T, weekday: [1] } }, CITY.id)).toThrow(/traffic/); });
  it('uses a city pattern whose hours add up to the whole day, and whose days add up to the week', () => {
    if (!CITY.traffic) return; const t = CITY.traffic, sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
    for (const v of [t.weekday, t.weekend]) { expect(v).toHaveLength(24); expect(sum(v)).toBeCloseTo(1, 3); } expect(t.days[0] * 5 + t.days[1] * 2).toBeCloseTo(7, 1);
  });
  it('writes the volume of a road in the map as the page reads it', () => {
    const py = readFileSync(new URL('../tools/bake/traffic.py', import.meta.url), 'utf8'), gl = readFileSync(new URL('../web/src/engine/ground.ts', import.meta.url), 'utf8');
    expect(py).toContain('return STEP + 3 * (l - 1) + (mat - 30) if l else mat'); expect(py).toMatch(/^STEP = 64 /m); expect(gl).toContain('float q=A.x-64., v=floor(q/3.+.01); vVol=v+1.; A.x=30.+q-3.*v;'); expect(gl).toContain('floor(vVol+.5)*floor(vVol+.5)*8.'); expect(py).toContain('def volume(l): return l * l * 8');
  });
});
