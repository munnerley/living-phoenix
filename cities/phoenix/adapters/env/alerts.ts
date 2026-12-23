import { defineAdapter, ts, plain } from '../../../../server/src/core/adapter.ts';
import { inBounds, type CityEvent } from '../../../../shared/model.ts';
import { CITY } from '../../../../shared/city.ts';

/**
 * National Weather Service watches and warnings for the valley: extreme heat, blowing dust, flash floods, air quality.
 * The zones are the NWS Phoenix forecast zones with a real share of the map (not those that only clip its edge), plus the counties, which flood products use.
 */
const ZONES = ['AZZ537', 'AZZ538', 'AZZ540', 'AZZ541', 'AZZ542', 'AZZ543', 'AZZ544', 'AZZ545', 'AZZ546', 'AZZ547', 'AZZ548', 'AZZ549', 'AZZ550', 'AZZ551', 'AZZ553', 'AZZ555', 'AZZ557', 'AZZ558', 'AZZ559', 'AZC013', 'AZC021'];
/** Messages about people and police matters are not weather, and are left out. */
const CIVIL = /child abduction|amber|blue alert|civil|law enforcement|911|local area emergency|evacuation|shelter|hazardous materials|nuclear|radiological|administrative|test|missing|ashanti|silver|demo/i;

const sentence = (s: string) => s[0] + s.slice(1).toLowerCase();
const clock = (t: number) => new Intl.DateTimeFormat('en-US', { timeZone: CITY.tz, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(t);
type Ring = [number, number][];
/** Asking for a county also returns alerts for its far deserts, a hundred kilometres away: keep those that name one of our zones, and any drawn area must touch the map. */
const ours = (codes: string[] | undefined) => !codes?.length || codes.some((c) => ZONES.includes(c));
const touches = (r: Ring) => { const la = r.map((q) => q[0]), lo = r.map((q) => q[1]), b = CITY.bounds; return Math.max(...la) > b.south && Math.min(...la) < b.north && Math.max(...lo) > b.west && Math.min(...lo) < b.east; };

/** The active alerts in an NWS answer, as events. */
export function alertEvents(d: any, now = Date.now()): CityEvent[] {
  const ev: CityEvent[] = [], seen = new Set<string>();
  for (const f of d.features ?? []) {
    const p = f.properties; if (!p?.event || p.status !== 'Actual' || p.messageType === 'Cancel' || CIVIL.test(p.event) || !ours(p.geocode?.UGC)) continue;
    const end = ts(p.ends) ?? ts(p.expires); if (end && end < now) continue;
    const start = ts(p.onset) ?? ts(p.effective), name: string = p.event, key = name + p.areaDesc + start; if (seen.has(key)) continue; seen.add(key);
    let severity: 0 | 1 | 2 | 3 = p.severity === 'Extreme' ? 3 : p.severity === 'Severe' ? 2 : p.severity === 'Moderate' ? 1 : 0;
    if (/^Tornado Warning|^Flash Flood Emergency/.test(name)) severity = 3; else if (/Warning$/.test(name) && severity < 2 && !/Freez/.test(name)) severity = 2;
    // the service rates every air quality alert "Unknown"; a pollution advisory for the whole valley is worth listing.
    // It goes out as a weather alert, too: the engine keeps its air-quality kind in a sensor layer that starts switched off.
    if (/Air Quality/.test(name) && severity < 1) severity = 1;
    const g = f.geometry, outer = g?.type === 'Polygon' ? g.coordinates[0] : g?.type === 'MultiPolygon' ? g.coordinates[0][0] : undefined;
    const ring: Ring | undefined = outer?.map(([x, y]: number[]) => [y, x]); if (ring && !touches(ring)) continue;
    const c = ring?.reduce((s, q) => [s[0] + q[0] / ring.length, s[1] + q[1] / ring.length], [0, 0]);
    ev.push({
      id: 'nws-alerts:' + p.id, kind: 'weather-alert', source: 'nws-alerts',
      title: sentence(name) + (start && start > now + 3600e3 ? ` from ${clock(start)}` : '') + (end ? ` until ${clock(end)}` : ''),
      detail: plain([p.parameters?.NWSheadline?.[0], String(p.description ?? '').replace(/\n(?!\n)/g, ' ')].filter(Boolean).join('. '), 700),
      ...(c && inBounds(c[0], c[1], 0.3) ? { lat: c[0], lon: c[1] } : {}), place: plain(p.areaDesc, 120), t: ts(p.sent) ?? now, start, end, severity,
      basis: p.certainty === 'Observed' ? 'observed' : 'estimated', url: 'https://www.weather.gov/psr/', expires: end,
      props: { event: name, urgency: p.urgency, certainty: p.certainty, office: p.senderName, ...(ring ? { polygon: ring } : {}) },
    });
  }
  return ev;
}

export default defineAdapter({
  id: 'nws-alerts',
  intervalMs: 60e3,
  staleAfterMs: 10 * 60e3,
  async poll(ctx) { ctx.setEvents(alertEvents(await ctx.json(`https://api.weather.gov/alerts/active?zone=${ZONES.join()}`, { headers: { accept: 'application/geo+json' } }))); },
});
