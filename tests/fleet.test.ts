import { describe, expect, it } from 'vitest';
import { busLine, dotShows, dotWide, lowered, Path, roadside } from '../web/src/live/fleet.ts';
import { CARRIERS } from '../server/src/adapters/air/_privacy.ts';

describe('the dot of a bus or train', () => {
  it('shows until the vehicle can be made out', () => { expect(dotShows(2)).toBe(1); expect(dotShows(36)).toBe(1); expect(dotShows(54)).toBeCloseTo(0.5); expect(dotShows(72)).toBe(0); });
  it('stays longer for the selected one, and goes when it is near', () => { expect(dotShows(60, true)).toBe(1); expect(dotShows(110, true)).toBe(0); });
  it('is large in a street and smaller over the whole city', () => { expect(dotWide(1)).toBe(21); expect(dotWide(40)).toBe(13); });
});
describe('the line of a bus', () => {
  // one road along x, with a lane for each way 16 m apart (z grows to the south, so eastbound keeps to the larger z)
  const line = (z: number, west: boolean, dir: number) => new Path(Float32Array.from([0, 1, 2, 3, 4].flatMap((i) => [(west ? 4 - i : i) * 250, z, -1, 0])), dir), east = line(8, false, 0), west = line(-8, true, 1), both = [east, west];
  it('is the one that goes its way, even when the fix lies nearer the other', () => { expect(busLine(both, 400, -9, 90)).toMatchObject({ path: east, sgn: 1, s: 400 }); expect(busLine(both, 400, 9, 268)).toMatchObject({ path: west, sgn: 1, s: 600 }); });
  it('is kept while the bus stands still or turns', () => { expect(busLine(both, 400, -9, undefined, undefined, east, 400)!.path).toBe(east); expect(busLine(both, 400, 8, 0, undefined, east, 400)).toMatchObject({ path: east, sgn: 1 }); });
  it('is run against only where there is no other', () => expect(busLine([east], 400, 8, 270)).toMatchObject({ path: east, sgn: -1 }));
  it('goes by the direction in the feed when there is no heading', () => expect(busLine(both, 400, 0, undefined, 1)!.path).toBe(west));
  it('is not found far from any', () => { expect(busLine(both, 400, 90, 90)).toBeUndefined(); expect(busLine([], 0, 0, 90)).toBeUndefined(); });
  it('puts the bus on its side of the road, farther out as the view widens', () => { expect(roadside(0.3, true)).toBe(0); expect(roadside(0.3, true, -1)).toBe(14); expect(roadside(0.3, false)).toBe(4); expect(roadside(3, true)).toBeCloseTo(9.5); expect(roadside(50, false)).toBe(30); });
});
describe('planes over a near view', () => {
  it('pass below a camera that looks down from less than their height', () => { const y = 2900, cam = 1500; expect(y - lowered(y, 340, cam, 70)).toBeLessThan(cam); });
  it('stay where they are when the camera is far above, when low, and towards the horizon', () => {
    expect(lowered(2900, 340, 14000, 80)).toBe(0); expect(lowered(600, 340, 700, 80)).toBe(0); expect(lowered(2900, 340, 1500, 20)).toBe(0);
  });
  it('are never brought down among the buildings', () => { expect(2900 - lowered(2900, 340, 500, 89)).toBeGreaterThanOrEqual(640); });
});
it('scheduled airlines seen at Sky Harbor are known to the backup feed', () => { for (const c of ['AAY', 'VTE', 'SWA', 'FFT']) expect(CARRIERS.has(c)).toBe(true); });
