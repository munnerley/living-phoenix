import { defineAdapter, ts } from '../../../../server/src/core/adapter.ts';
import { CITY } from '../../../../shared/city.ts';

/** The wind over the map, 10 m above the ground, at 5 by 4 places: a weather model's (Open-Meteo), brought up to date every quarter of an hour. */
const MIN = 60e3; export const NX = 5, NY = 4; const B = CITY.bounds, num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
export const PLACES = Array.from({ length: NX * NY }, (_, k) => ({ lat: B.north + ((B.south - B.north) * Math.floor(k / NX)) / (NY - 1), lon: B.west + ((B.east - B.west) * (k % NX)) / (NX - 1) }));

/** East and north parts of the wind (m/s) from the north-west corner, row by row. A place the service leaves out makes the whole answer unusable. */
export function field(d: any): { t: number; east: number[]; north: number[]; gust: number } | undefined {
  if (!Array.isArray(d) || d.length !== PLACES.length) return undefined; const east: number[] = [], north: number[] = []; let gust = 0, t = 0;
  for (const p of d) {
    const v = num(p?.current?.wind_speed_10m), a = num(p?.current?.wind_direction_10m); if (v === undefined || a === undefined || v < 0 || v > 90) return undefined; const r = (a * Math.PI) / 180;  // the direction it comes from
    east.push(+(-v * Math.sin(r)).toFixed(2)); north.push(+(-v * Math.cos(r)).toFixed(2)); gust = Math.max(gust, num(p.current.wind_gusts_10m) ?? 0); t = Math.max(t, ts(p.current.time + 'Z') ?? 0);
  }
  return { t, east, north, gust };
}

export default defineAdapter({
  id: 'open-meteo-wind',
  intervalMs: 15 * MIN,
  staleAfterMs: 90 * MIN,
  async poll(ctx) {
    const q = (k: 'lat' | 'lon') => PLACES.map((p) => p[k].toFixed(3)).join(), f = field(await ctx.json(`https://api.open-meteo.com/v1/forecast?latitude=${q('lat')}&longitude=${q('lon')}&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=ms`)); if (!f) throw new Error('the wind is incomplete');
    ctx.env('wind', { box: [B.west, B.south, B.east, B.north], nx: NX, ny: NY, east: f.east, north: f.north, gust: f.gust, credit: 'Weather data by Open-Meteo.com' }, f.t || Date.now(), 'estimated');
  },
});
