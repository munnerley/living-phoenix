import { describe, expect, it } from 'vitest';
import type { SourceHealth } from '../shared/model.ts';
import { nearest, OLD_MS, readingState } from '../shared/station.ts';

const NOW = Date.parse('2026-12-27T00:14:00Z'), MIN = 60e3;
const health = (state: SourceHealth['state'], failures = 0) => ({ state, failures });

describe('a station reading: what to call it', () => {
  it('is current while the station keeps its hourly habit, which can leave the newest reading over an hour old', () => { for (const m of [0, 23, 75, 119]) expect(readingState(NOW - m * MIN, health('ok'), NOW), `${m} min`).toBe('current'); });
  it('is old once two hours have passed, though the service answers', () => { expect(readingState(NOW - OLD_MS, health('ok'), NOW)).toBe('current'); expect(readingState(NOW - OLD_MS - 1, health('ok'), NOW)).toBe('old'); });
  it('is an outage when the service does not answer, however fresh the last reading is', () => { expect(readingState(NOW - 5 * MIN, health('error', 3), NOW)).toBe('outage'); expect(readingState(NOW - 5 * MIN, health('stale', 2), NOW)).toBe('outage'); });
  it('does not call one missed request an outage: it is tried again within minutes', () => expect(readingState(NOW - 5 * MIN, health('stale', 1), NOW)).toBe('current'));
  it('is an outage when the feed stopped without an error', () => expect(readingState(NOW - 5 * MIN, health('stale', 0), NOW)).toBe('outage'));
  it('says there is none, rather than guess, when nothing was reported', () => { expect(readingState(undefined, health('ok'), NOW)).toBe('none'); expect(readingState(undefined, undefined, NOW)).toBe('none'); expect(readingState(undefined, health('error', 1), NOW)).toBe('outage'); });
  it('goes by its age alone when the health of the feed is not known', () => { expect(readingState(NOW - MIN, undefined, NOW)).toBe('current'); expect(readingState(NOW - 3 * OLD_MS, undefined, NOW)).toBe('old'); });
});

describe('the nearest station', () => {
  const S = [{ id: 'sky', lat: 33.4278, lon: -112.0035 }, { id: 'mesa', lat: 33.4667, lon: -111.7333 }];
  it('is the one the fewest metres away, with that distance', () => { const n = nearest(S, 33.4152, -111.8315)!; expect(n.of.id).toBe('mesa'); expect(n.m).toBeGreaterThan(10500); expect(n.m).toBeLessThan(11000); });
  it('is no distance from itself', () => expect(nearest(S, 33.4278, -112.0035)!.m).toBe(0));
  it('is nothing where there are no stations', () => expect(nearest([], 33, -112)).toBeNull());
});
