import { defineAdapter, ts, FT } from '../../../../server/src/core/adapter.ts';
import { readings } from '../../../../server/src/adapters/env/_readings.ts';
import type { Entity } from '../../../../shared/model.ts';
import type { Flow } from '../../../../shared/river.ts';

/**
 * The Salt and Verde rivers, from four USGS gauges, and the places people reach the water on the Lower Salt.
 *
 * At Priest Drive, below Tempe Town Lake, the bed is dry or nearly so for most of the year; it runs when the dams upstream
 * release water or a storm fills the washes. The other three are above Granite Reef Dam, where the river runs all year.
 * No gauge measures it between the mouth of the Verde and Granite Reef. Two gauges upstream could be added up, but the sum
 * would not be a measurement, so it is not made here: a place on that stretch lists both and has no flow of its own.
 */
export const GAUGES = [
  { site: '09512165', name: 'Salt River at Priest Drive', lat: 33.43411, lon: -111.96133, wx: 'priest' },
  { site: '09502000', name: 'Salt River below Stewart Mountain Dam', lat: 33.552841, lon: -111.576543, wx: 'corridor' },
  { site: '09511300', name: 'Verde River near Scottsdale', lat: 33.558656, lon: -111.669304, wx: 'corridor' },
  { site: '09510000', name: 'Verde River below Bartlett Dam', lat: 33.808289, lon: -111.661911, wx: 'bartlett' },
];
const SALT = 'salt-river:USGS-09502000', VERDE = 'salt-river:USGS-09511300', TONTO = 'https://www.fs.usda.gov/r03/tonto/recreation/';
/**
 * Day use areas of the Tonto National Forest, at the coordinates the forest publishes on each one's page (read 25 December
 * 2026), checked against OpenStreetMap. That is the middle of the site, not the exact spot where a boat goes in. The icon
 * tells which stretch a place is on: a kayak above the mouth of the Verde, a paddleboard from there down.
 */
export const SITES: { id: string; name: string; lat: number; lon: number; page: string; icon: 'kayak' | 'paddleboard'; gauges: string[]; note?: string }[] = [
  { id: 'water-users', name: 'Water Users', lat: 33.555518, lon: -111.543833, page: 'water-users-day-use-area', icon: 'kayak', gauges: [SALT] },
  { id: 'blue-point', name: 'Blue Point', lat: 33.555298, lon: -111.573748, page: 'blue-point-day-use-area', icon: 'kayak', gauges: [SALT] },
  { id: 'pebble-beach', name: 'Pebble Beach', lat: 33.552669, lon: -111.574027, page: 'pebble-beach-day-use-area', icon: 'kayak', gauges: [SALT] },
  { id: 'goldfield', name: 'Goldfield', lat: 33.553663, lon: -111.621131, page: 'goldfield-day-use-area', icon: 'kayak', gauges: [SALT] },
  { id: 'coon-bluff', name: 'Coon Bluff', lat: 33.546914, lon: -111.644048, page: 'raccoon-bluff-day-use-area', icon: 'kayak', gauges: [SALT], note: 'The Forest Service now lists this site as Raccoon Bluff.' },
  { id: 'phon-d-sutton', name: 'Phon D. Sutton', lat: 33.546971, lon: -111.657151, page: 'phon-d-sutton-day-use-area', icon: 'paddleboard', gauges: [SALT, VERDE], note: 'The Verde joins the Salt just below this site.' },
  { id: 'granite-reef', name: 'Granite Reef', lat: 33.513783, lon: -111.682901, page: 'granite-reef-day-use-area', icon: 'paddleboard', gauges: [SALT, VERDE] },
];

const API = 'https://api.waterdata.usgs.gov/ogcapi/v0/collections/', IDS = GAUGES.map((g) => 'USGS-' + g.site).join(','), H = 3600e3;
interface Reading { t: number; v: number }
/** Rows of the USGS service as numbers. Missing values, error codes (-999999) and words such as "Ice" are left out. */
const rows = (features: any[] | undefined) => (features ?? []).map((f) => f?.properties ?? {}).filter((p) => p.value != null && p.value !== '')
  .map((p) => ({ id: String(p.monitoring_location_id), code: String(p.parameter_code), t: ts(p.time) ?? 0, v: +p.value })).filter((r) => Number.isFinite(r.v) && r.v > -9000);

/** The newest flow (00060) and gauge height (00065) of each station. The service also returns series that ended years ago; a week is as old as a gauge that is only out of order gets. */
export function latest(features: any[] | undefined, now: number): Map<string, { flow?: Reading; stage?: Reading }> {
  const out = new Map<string, { flow?: Reading; stage?: Reading }>();
  for (const { id, code, t, v } of rows(features)) {
    const k = code === '00060' ? 'flow' : code === '00065' ? 'stage' : null; if (!k || now - t > 7 * 24 * H) continue;
    const g = out.get(id) ?? {}; if (!g[k] || g[k]!.t < t) g[k] = { t, v }; out.set(id, g);
  }
  return out;
}
/** Each station's flow over the last 24 hours, oldest first. The service sends the rows in no order. */
export function history(features: any[] | undefined, now: number): Map<string, Flow['hist']> {
  const out = new Map<string, Flow['hist']>();
  for (const { id, code, t, v } of rows(features)) if (code === '00060' && now - t <= 24.5 * H) out.set(id, [...(out.get(id) ?? []), [t / 1000, v]]);
  for (const h of out.values()) h.sort((a, b) => a[0] - b[0]);
  return out;
}

const places = (): Entity[] => SITES.map((s) => ({ id: 'salt-river:site-' + s.id, kind: 'place', source: 'salt-river', basis: 'observed', label: s.name, lat: s.lat, lon: s.lon, t: Date.UTC(2026, 11, 25), props: { icon: s.icon, gauges: s.gauges, wx: 'corridor', ...(s.note ? { note: s.note } : {}), url: TONTO + s.page } }));

const gauges = defineAdapter({
  id: 'salt-river',
  intervalMs: 15 * 60e3,
  staleAfterMs: 3 * H,
  optional: ['USGS_API_KEY'],
  async poll(ctx) {
    ctx.setEntities(places(), 'sites');
    const key = ctx.secret('USGS_API_KEY'), opts = { timeoutMs: 45000, headers: key ? { 'x-api-key': key } : ({} as Record<string, string>) }, now = Date.now();
    const since = new Date(Math.floor((now - 24.5 * H) / 900e3) * 900e3).toISOString().slice(0, 19) + 'Z';
    const [a, b] = await Promise.allSettled([
      ctx.json<{ features?: any[] }>(`${API}latest-continuous/items?f=json&monitoring_location_id=${IDS}&parameter_code=00060,00065&limit=200`, opts),
      ctx.json<{ features?: any[] }>(`${API}continuous/items?f=json&monitoring_location_id=${IDS}&parameter_code=00060&datetime=${since}/..&limit=2000&skipGeometry=true&properties=monitoring_location_id,parameter_code,time,value`, opts),
    ]);
    if (a.status === 'rejected') throw a.reason;
    // the readings matter more than the graph: without a history they are still shown, over the last one that came
    if (b.status === 'rejected') ctx.log(`no 24-hour history this time: ${(b.reason as Error)?.message ?? b.reason}`); else ctx.cacheSet('history', b.value.features ?? [], 24 * H);
    const last = latest(a.value.features, now), hist = history(b.status === 'fulfilled' ? b.value.features : ctx.cacheGet<any[]>('history'), now);
    ctx.setEntities(GAUGES.flatMap((g): Entity[] => {
      const id = 'USGS-' + g.site, { flow, stage } = last.get(id) ?? {}; if (!flow && !stage) return [];
      return [{
        id: `salt-river:${id}`, kind: 'gauge', source: 'salt-river', basis: 'observed', label: g.name, lat: g.lat, lon: g.lon, t: Math.max(flow?.t ?? 0, stage?.t ?? 0),
        props: {
          ...(flow ? { flow: { cfs: flow.v, t: flow.t, hist: hist.get(id) ?? [] } satisfies Flow } : {}), ...(stage ? { stageFt: stage.v } : {}), wx: g.wx,
          readings: readings([['Flow', flow && flow.v * 0.0283168, 'm³/s'], ['Gauge height', stage && stage.v * FT, 'm']]), url: `https://waterdata.usgs.gov/monitoring-location/${id}/`,
        },
      }];
    }));
    if (![...last.values()].some((g) => now - Math.max(g.flow?.t ?? 0, g.stage?.t ?? 0) < 12 * H)) throw new Error('no current reading from any Salt or Verde River gauge');
  },
});

/** Wind and air temperature beside the river, from Open-Meteo's model: there is no weather station there to read, so they are estimates. */
const SPOTS = [['corridor', 33.55, -111.62], ['bartlett', 33.808, -111.662], ['priest', 33.434, -111.961]] as const;
const weather = defineAdapter({
  id: 'river-weather',
  intervalMs: 15 * 60e3,
  staleAfterMs: 2 * H,
  async poll(ctx) {
    const d = await ctx.json<any>(`https://api.open-meteo.com/v1/forecast?latitude=${SPOTS.map((s) => s[1])}&longitude=${SPOTS.map((s) => s[2])}&current=temperature_2m,wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&timeformat=unixtime`);
    const out: Record<string, { tempC: number; windMps: number; windDir: number }> = {}, r = (v: number) => Math.round(v * 10) / 10; let t = 0;
    SPOTS.forEach(([k], i) => { const c = d?.[i]?.current; if (![c?.temperature_2m, c?.wind_speed_10m, c?.wind_direction_10m].every((v) => typeof v === 'number')) return; t = Math.max(t, ts(c.time) ?? 0); out[k] = { tempC: r(c.temperature_2m), windMps: r(c.wind_speed_10m), windDir: Math.round(c.wind_direction_10m) }; });
    if (!t) throw new Error('no current weather for the river');
    ctx.env('riverWeather', out, t, 'estimated');
  },
});

export default [gauges, weather];
