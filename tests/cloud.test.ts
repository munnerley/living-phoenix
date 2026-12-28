import { describe, expect, it } from 'vitest';
import { cover } from '../shared/cloud.ts';
import { applySky } from '../web/src/engine/sky.ts';
import { U } from '../web/src/engine/env.ts';

describe('cloud: what hides the sun, and what only veils it', () => {
  it('draws high cloud as a veil and the rest as a deck', () => {
    expect(cover({ cloud: 0.95, cloudLow: 0, cloudMid: 0, cloudHigh: 0.95 })).toEqual({ deck: 0, veil: 0.95 });
    expect(cover({ cloud: 0.8, cloudLow: 0.2, cloudMid: 0.8, cloudHigh: 0.1 })).toEqual({ deck: 0.8, veil: 0.1 });
  });
  it('takes cloud of unknown height for a deck, as before', () => { expect(cover({ cloud: 0.72 })).toEqual({ deck: 0.72, veil: 0 }); expect(cover({ cloud: 0.6, cloudLow: 0.1, cloudMid: 0 })).toEqual({ deck: 0.6, veil: 0 }); });
  it('has a little cloud when nothing is known, and stays between none and all', () => { expect(cover({})).toEqual({ deck: 0.3, veil: 0 }); expect(cover({ cloud: 7 })).toEqual({ deck: 1, veil: 0 }); expect(cover({ cloud: 1, cloudLow: -1, cloudMid: 0, cloudHigh: 3 })).toEqual({ deck: 0, veil: 1 }); });
});

describe('cloud: the light under it', () => {
  const season = { leaf: 1, autumn: 0, spring: 0, grass: 1, snow: 0, wet: 0 }, noon = Date.parse('2026-12-28T19:30:00Z');
  const sun = (cloud: number, veil: number) => { applySky(noon, { cloud, veil }, season); return U.uSunCol.value.x + U.uSunCol.value.y + U.uSunCol.value.z; };
  it('stays bright under a sky full of high cloud, and does not under a low one', () => { const clear = sun(0, 0); expect(sun(0, 0.95) / clear).toBeGreaterThan(0.8); expect(sun(0, 0.95)).toBeLessThan(clear); expect(sun(0.95, 0) / clear).toBeLessThan(0.3); });
  it('is as it was where the high cloud is not told apart', () => { applySky(noon, { cloud: 0.75 }, season); const a = U.uSunCol.value.x; applySky(noon, { cloud: 0.75, veil: 0 }, season); expect(U.uSunCol.value.x).toBe(a); expect(U.uCloud.value).toBe(0.75); });
});
