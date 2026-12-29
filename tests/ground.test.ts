import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Grounds, loadGrounds } from '../server/src/core/grounds.ts';
import { outline, within } from '../shared/ground.ts';
import { land } from '../shared/units.ts';

const box = (lon: number, lat: number, d: number) => [lon, lat, d, 0, 0, d, -d, 0], g = (n: string, r: number[][], a: number, k = 'Park') => ({ k, n, a, f: [['Address', '1 Main St']], by: ['osm'], r });
// a dog park within a park, and a golf course of two pieces in the next cell
const G = new Grounds([g('Big Park', [box(-11200000, 3340000, 1000)], 1e6), g('Dog Run', [box(-11199800, 3340200, 100)], 1e4, 'Dog park'), g('The Links', [box(-11197000, 3340000, 200), box(-11196000, 3340000, 200)], 8e4, 'Golf course')]);

describe('parks and golf courses', () => {
  it('reads an outline from its steps', () => { const [r] = outline({ r: [[-11200000, 3340000, 100, 0, 0, 100]] }); expect(r).toEqual([[-112, 33.4], [-111.999, 33.4], [-111.999, 33.401]]); expect(within(r!, -111.9992, 33.4002)).toBe(true); expect(within(r!, -111.9998, 33.4008)).toBe(false); });
  it('finds the one at a place, and the smaller where one lies in another', () => { expect(G.at(33.405, -111.995)).toMatchObject({ n: 'Big Park' }); expect(G.at(33.405, -111.995)!.in).toBeUndefined(); expect(G.at(33.4025, -111.9975)).toMatchObject({ n: 'Dog Run', in: 'Big Park' }); });
  it('finds every piece of one, and nothing between them', () => { expect(G.at(33.401, -111.969)?.n).toBe('The Links'); expect(G.at(33.401, -111.959)?.n).toBe('The Links'); expect(G.at(33.401, -111.964)).toBeNull(); expect(G.at(0, 0)).toBeNull(); });
  it('finds one by name, if it is near', () => { expect(G.named('the links!', 33.41, -111.96)?.n).toBe('The Links'); expect(G.named('The Links', 33.6, -111.96)).toBeNull(); expect(G.named('', 33.4, -112)).toBeNull(); expect(G.named('Nowhere', 33.4, -112)).toBeNull(); });
  it('tells only what is meant to be told', () => expect(Object.keys(G.at(33.405, -111.995)!).sort()).toEqual(['a', 'by', 'f', 'k', 'n', 'r']));
  it('leaves out what is broken', () => { expect(new Grounds([null, {}, g('No outline', [], 1), g('A line', [[0, 0, 1, 1]], 1), { ...g('Not numbers', [box(0, 0, 9)], 1), r: [['a', 'b', 'c', 'd', 'e', 'f']] }]).size).toBe(0); expect(new Grounds(undefined).size).toBe(0); });
  it('is nothing for a city without a list, or with an unreadable one', () => { const d = mkdtempSync(join(tmpdir(), 'grounds-')), f = join(d, 'grounds.json'), log = vi.spyOn(console, 'error').mockImplementation(() => {}); expect(loadGrounds(f)).toBeNull(); writeFileSync(f, '{"grounds":['); expect(loadGrounds(f)).toBeNull(); writeFileSync(f, '{"grounds":[]}'); expect(loadGrounds(f)).toBeNull(); log.mockRestore(); });
  it('gives land in acres', () => { expect(land(4046.86)).toBe('1 acre'); expect(land(48562)).toBe('12 acres'); expect(land(100)).toBe('less than 0.1 acres'); expect(land(66416985)).toBe('16,412 acres'); });
});
