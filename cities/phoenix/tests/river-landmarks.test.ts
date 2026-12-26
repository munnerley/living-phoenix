import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CITY_DIR } from '../../../server/src/core/load.ts';
import { toX, toZ } from '../../../shared/geo.ts';
import { canPlace, type Landmark, type RiverAccess } from '../../../shared/landmark.ts';
import { SITES } from '../adapters/env/river.ts';

const { landmarks: M, access: A } = JSON.parse(readFileSync(join(CITY_DIR, 'river-landmarks.json'), 'utf8')) as { landmarks: Landmark[]; access: RiverAccess[] };
const R = JSON.parse(readFileSync(join(CITY_DIR, 'static/river.json'), 'utf8')).reaches as { line: number[] }[];
const river = (p: { lat: number; lon: number }) => { let d = Infinity; for (const { line: l } of R) for (let i = 0; i < l.length; i += 3) d = Math.min(d, Math.hypot(l[i] - toX(p.lon), l[i + 1] + toZ(p.lat))); return d; };

describe('Lower Salt River landmarks', () => {
  it('has the ten places, each once', () => { expect(M).toHaveLength(10); expect(new Set(M.map((l) => l.id)).size).toBe(10); });
  it('gives no position to a place nothing locates', () => { for (const l of M) { expect(canPlace(l), l.name).toBe(l.status !== 'unverified'); if (!canPlace(l)) expect([l.lat, l.lon, l.accuracyM, l.verified], l.name).toEqual([null, null, null, null]); } });
  it('says where each position comes from, how good it is and when it was checked', () => { for (const l of M.filter(canPlace)) { expect(l.sources.length, l.name).toBeGreaterThan(1); expect(l.accuracyM, l.name).toBeGreaterThan(0); expect(l.verified).toMatch(/^\d{4}-\d\d-\d\d$/); expect(river(l), l.name).toBeLessThan(200); } });
  it('tells the shore from the parking lot at every access point', () => { expect(A.map((a) => a.id)).toEqual(SITES.map((s) => s.id)); for (const a of A) if (a.shore) { expect(river(a.shore), a.id).toBeLessThan(90); expect(river(a.shore), a.id).toBeLessThan(river(a.parking)); } });
});
