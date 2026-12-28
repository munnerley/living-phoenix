import { defineAdapter } from '../../../../server/src/core/adapter.ts';
import type { CityEvent } from '../../../../shared/model.ts';
import { CITY } from '../../../../shared/city.ts';
import { AREA } from './clouds.ts';
import { began, open, since } from './_goes.ts';

/**
 * Lightning, as the mapper on GOES-West sees it: a camera that takes 500 pictures a second and finds the flashes in them. A file comes every
 * 20 seconds. It places a flash to within some 10 km, sees those inside clouds as well as those that strike, and cannot tell the two apart.
 */
const MIN = 60e3, KEEP = 15 * MIN, SAT = 18; export type Flash = [lat: number, lon: number, t: number];
const near = (lat: number, lon: number, m = 0) => lat > CITY.bounds.south - m && lat < CITY.bounds.north + m && lon > CITY.bounds.west - m && lon < CITY.bounds.east + m;

/** One line for the feed while there is lightning over the map or just beside it. */
export function lightningEvent(all: Flash[], now: number): CityEvent[] {
  const f = all.filter((x) => now - x[2] < KEEP && near(x[0], x[1], 0.1)).sort((a, b) => b[2] - a[2]); if (!f.length) return [];
  return [{
    id: 'goes-lightning:now', kind: 'lightning', source: 'goes-lightning', title: f.length === 1 ? 'Lightning: one flash in the last 15 minutes' : `Lightning: ${f.length} flashes in the last 15 minutes`,
    detail: 'Seen from space by the lightning mapper on NOAA’s GOES-West satellite, which places a flash to within about 10 km (6 miles). Most flashes stay inside the clouds. Not for safety: when you hear thunder, go indoors.',
    lat: f[0][0], lon: f[0][1], t: f[0][2], start: f.at(-1)![2], severity: f.length >= 10 ? 2 : 1, basis: 'observed', url: 'https://www.weather.gov/safety/lightning', expires: f[0][2] + KEEP, props: { flashes: f.length },
  }];
}

let last = '', kept: Flash[] = [], said = 0;
export default defineAdapter({
  id: 'goes-lightning',
  intervalMs: 30e3,
  staleAfterMs: 10 * MIN,
  async poll(ctx) {
    const now = Date.now(), newest = began(last) ?? 0, files = await since(ctx, SAT, 'GLM-L2-LCFA', newest > now - 5 * MIN ? last : now - 3 * MIN, 15); let fresh = 0;
    for (const key of files) {
      const f = await open(ctx, SAT, key), t0 = began(key) ?? now, [lat, lon, dt, ok] = await Promise.all([f.values('flash_lat'), f.values('flash_lon'), f.values('flash_time_offset_of_first_event', undefined, true), f.values('flash_quality_flag', undefined, true)]);
      for (let i = 0; i < lat.data.length; i++) { const a = lat.data[i], b = lon.data[i]; if (ok.data[i] === 0 && b > AREA[0] && b < AREA[2] && a > AREA[1] && a < AREA[3]) { kept.push([+a.toFixed(3), +b.toFixed(3), Math.round(t0 + dt.data[i] * 1000)]); fresh++; } }
      last = key;
    }
    const seenTo = began(last); if (!files.length && (!seenTo || now - seenTo > 5 * MIN)) throw new Error('no new files from the lightning mapper');
    const had = kept.length; kept = kept.filter((x) => now - x[2] < KEEP).slice(-600);
    if (fresh || had !== kept.length || now - said > 5 * MIN) { said = now; ctx.env('lightning', { active: kept.length > 0, flashes: kept, satellite: `GOES-${SAT}` }, seenTo ?? now, 'observed'); ctx.setEvents(lightningEvent(kept, now)); } else ctx.alive();
  },
});
