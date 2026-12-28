import { defineAdapter, ts } from '../../../../server/src/core/adapter.ts';
import { CITY } from '../../../../shared/city.ts';

/**
 * Rain and snow on the weather radars, from RainViewer: a new picture every ten minutes, free for personal, educational and small community
 * use with its name and a link. The picture is asked for round the middle of the map, at the closest the service has (zoom 7: about 500 m to
 * a point; the radars themselves see about 1 km). Visitors get it through this server, which keeps it, so the service is asked once.
 */
const MIN = 60e3, ZOOM = 7, SIZE = 512, WORLD = SIZE * 2 ** ZOOM;
/** What a picture of SIZE points round a place covers: it is drawn in Web Mercator, where north to south is stretched. */
export function covers(lat: number, lon: number): { west: number; south: number; east: number; north: number } {
  const R = Math.PI / 180, y = 0.5 - Math.asinh(Math.tan(lat * R)) / (2 * Math.PI), h = SIZE / 2 / WORLD, back = (v: number) => Math.atan(Math.sinh((0.5 - v) * 2 * Math.PI)) / R; return { west: lon - h * 360, south: back(y + h), east: lon + h * 360, north: back(y - h) };
}
export function newest(d: any): { t: number; path: string } | undefined { const f = (Array.isArray(d?.radar?.past) ? d.radar.past : []).filter((x: any) => ts(x?.time) && /^\/v2\/radar\/[\w-]+$/.test(x?.path)).at(-1); return f && { t: ts(f.time)!, path: f.path }; }

export default defineAdapter({
  id: 'rainviewer-radar',
  intervalMs: 5 * MIN,
  staleAfterMs: 40 * MIN,
  async poll(ctx) {
    const d = await ctx.json('https://api.rainviewer.com/public/weather-maps.json'), f = newest(d), host = String(d?.host ?? ''); if (!f || !/^https:\/\/[\w.-]+\.rainviewer\.com$/.test(host)) throw new Error('no radar picture listed');
    if (Date.now() - f.t > 60 * MIN) throw new Error(`the newest radar picture is ${Math.round((Date.now() - f.t) / MIN)} minutes old`);
    const lat = +((CITY.bounds.south + CITY.bounds.north) / 2).toFixed(4), lon = +((CITY.bounds.west + CITY.bounds.east) / 2).toFixed(4);
    ctx.env('radar', { url: `${host}${f.path}/${SIZE}/${ZOOM}/${lat}/${lon}/2/1_0.png`, bounds: covers(lat, lon), mercator: true, colors: 'universal-blue', credit: 'Weather data by RainViewer', link: 'https://www.rainviewer.com/' }, f.t, 'observed');
  },
});
