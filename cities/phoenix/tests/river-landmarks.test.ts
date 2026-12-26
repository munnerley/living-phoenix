import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CITY_DIR } from '../../../server/src/core/load.ts';
import { toX, toZ } from '../../../shared/geo.ts';
import { canPlace, type Landmark, type RiverAccess } from '../../../shared/landmark.ts';
import type { Entity } from '../../../shared/model.ts';
import { layerOfEntity } from '../../../web/src/live/layers.ts';
import { iconPath } from '../../../web/src/live/world.ts';
import feed, { entities, places, SITES } from '../adapters/env/river-landmarks.ts';
import { beside, plain } from '../../../web/src/live/river.ts';

const { landmarks: M, access: A } = JSON.parse(readFileSync(join(CITY_DIR, 'river-landmarks.json'), 'utf8')) as { landmarks: Landmark[]; access: RiverAccess[] };
const R = JSON.parse(readFileSync(join(CITY_DIR, 'static/river.json'), 'utf8')).reaches as { id: string; gauge?: string; branch?: string; line: number[] }[];
const river = (p: { lat: number; lon: number }) => { let d = Infinity; for (const { line: l } of R) for (let i = 0; i < l.length; i += 3) d = Math.min(d, Math.hypot(l[i] - toX(p.lon), l[i + 1] + toZ(p.lat))); return d; };

describe('Lower Salt River landmarks', () => {
  it('has the ten places, each once', () => { expect(M).toHaveLength(10); expect(new Set(M.map((l) => l.id)).size).toBe(10); });
  it('gives no position to a place nothing locates', () => { for (const l of M) { expect(canPlace(l), l.name).toBe(l.status !== 'unverified'); if (!canPlace(l)) expect([l.lat, l.lon, l.accuracyM, l.verified], l.name).toEqual([null, null, null, null]); } });
  it('says where each position comes from, how good it is and when it was checked', () => { for (const l of M.filter(canPlace)) { expect(l.sources.length, l.name).toBeGreaterThan(1); expect(l.accuracyM, l.name).toBeGreaterThan(0); expect(l.verified).toMatch(/^\d{4}-\d\d-\d\d$/); expect(river(l), l.name).toBeLessThan(200); } });
  it('tells the shore from the parking lot at every access point', () => { expect(A.map((a) => a.id)).toEqual(SITES.map((s) => s.id)); for (const a of A) if (a.shore) { expect(river(a.shore), a.id).toBeLessThan(90); expect(river(a.shore), a.id).toBeLessThan(river(a.parking)); } });
});

describe('Lower Salt River landmarks on the map', () => {
  const E = entities(M);
  it('publishes only the places that have a position, in the River conditions layer', () => {
    expect(E.map((e) => e.id.split(':')[1]).sort()).toEqual(['bulldog-island', 'bulldog-rapid', 'confluence', 'foxtail', 'sheeps-crossing', 'snaggletooth']);
    for (const e of E) { expect(layerOfEntity(e)?.id, e.label).toBe('river'); expect(Number.isFinite(e.lat) && Number.isFinite(e.lon)).toBe(true); }
  });
  it('calls a probable position estimated, never observed', () => { for (const e of E) expect(e.basis, e.label).toBe((e.props.landmark as Landmark).status === 'verified' ? 'observed' : 'estimated'); });
  it('has an icon of its own for every kind', () => { for (const k of ['rapid', 'island', 'bend', 'cliff', 'tree', 'confluence', 'ramp', 'kayak']) expect(iconPath(k), k).not.toBe(iconPath('dot')); for (const e of E) expect(iconPath(e.props.icon as string)).not.toBe(iconPath('dot')); });
  it('says that a private ramp is private', () => expect((E.find((e) => e.label === 'Foxtail')!.props.landmark as Landmark).private).toBe(true));
  it('rates no rapid and calls nothing safe', () => { for (const l of M) expect([l.description, l.history ?? ''].join(' '), l.name).not.toMatch(/class\s+[IV1-5]|\bsafe|danger|easy|difficult/i); });
  it('is read again whenever the server starts, and asks no outside service', async () => { let out: Entity[] = []; await feed.poll!({ setEntities: (l: Entity[]) => (out = l) } as any); expect(out).toHaveLength(6 + 7); expect(feed.intervalMs).toBeLessThan(5 * 60e3); });
  it('marks an access point at the shore where that is known, and gives the parking lot apart from it', () => {
    const out = places();
    expect(out).toHaveLength(7);
    for (const a of A) { const e = out.find((x) => x.id === 'river-landmarks:site-' + a.id)!, s = SITES.find((x) => x.id === a.id)!, at = a.shore ?? s; expect([e.lat, e.lon], a.id).toEqual([at.lat, at.lon]); expect(e.props.access).toMatchObject({ shoreM: a.shore?.accuracyM ?? null, parking: a.parking }); }
  });
});

describe('Salt River side channels', () => {
  const B = R.filter((r) => r.branch), pts = (l: number[]) => Array.from({ length: l.length / 3 }, (_, i) => [l[i * 3], l[i * 3 + 1]] as const);
  const from = (p: readonly [number, number], l: number[]) => Math.min(...pts(l).map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])));
  it('has the two that maps and ground heights agree on', () => expect(B.map((r) => [r.id, r.branch])).toEqual([['bulldog', 'salt'], ['coon-bluff', 'salt']]));
  it('claims no gauge for them: how the flow divides is not measured', () => { for (const r of B) expect(r.gauge).toBeUndefined(); });
  it('leaves the main channel and joins it again, with an island between', () => {
    for (const r of B) { const main = R.find((x) => x.id === r.branch)!.line, p = pts(r.line); expect(from(p[0], main), r.id).toBeLessThan(15); expect(from(p.at(-1)!, main), r.id).toBeLessThan(15); expect(Math.max(...p.map((q) => from(q, main))), r.id).toBeGreaterThan(80); }
  });
  it('runs downstream, like the river', () => { for (const r of B) { const main = pts(R.find((x) => x.id === r.branch)!.line), at = (q: readonly [number, number]) => main.reduce((b, m, i) => (Math.hypot(m[0] - q[0], m[1] - q[1]) < Math.hypot(main[b][0] - q[0], main[b][1] - q[1]) ? i : b), 0), p = pts(r.line); expect(at(p.at(-1)!), r.id).toBeGreaterThan(at(p[0])); } });
  it('puts the rapid in the left channel at Bulldog Island, and the island between the two', () => {
    const w = (id: string) => { const l = M.find((x) => x.id === id)!; return [toX(l.lon!), -toZ(l.lat!)] as const; }, side = B[0].line, main = R[0].line;
    expect(from(w('bulldog-rapid'), side)).toBeLessThan(40); expect(from(w('bulldog-rapid'), main)).toBeGreaterThan(100); expect(from(w('bulldog-island'), side)).toBeGreaterThan(50); expect(from(w('bulldog-island'), main)).toBeGreaterThan(50);
  });
  it('knows the plain ground that hides a narrow valley from afar', () => {
    const flat = (x: number, z: number) => 2 * x + z, valley = (x: number) => Math.min(50, Math.abs(x - 60));
    expect(plain(flat, 40, 90)).toBeCloseTo(170); expect(plain(flat, -30, -310)).toBeCloseTo(-370); expect(valley(60)).toBe(0); expect(plain(valley, 60, 10)).toBeGreaterThan(45);
  });
  it('knows where the main channel ends, and its level there', () => {
    const line = [0, 0, 20, 100, 0, 40], level = [10, 8];
    expect(beside(line, level, 50, 0)).toEqual({ d: -15, y: 9 }); expect(beside(line, level, 0, 30)).toEqual({ d: 20, y: 10 });
    for (const r of B) { const main = R.find((x) => x.id === r.branch)!.line, flat = Array(main.length / 3).fill(0), p = pts(r.line); expect(beside(main, flat, p[0][0], -p[0][1]).d, r.id).toBeLessThan(0); expect(beside(main, flat, p.at(-1)![0], -p.at(-1)![1]).d, r.id).toBeLessThan(0); }
  });
});
