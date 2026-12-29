import { defineAdapter, plain, type AdapterContext, type TripView } from '../../core/adapter.ts';
import { inBounds, type CityEvent, type Entity, type EntityKind } from '../../../../shared/model.ts';
import { CITY } from '../../../../shared/city.ts';
import { gtfsRoutes, gtfsStops, serviceAlerts, tripUpdates, vehiclePositions, type GtfsRoute, type GtfsStops, type RtAlert, type RtStop } from './_gtfs.ts';

/**
 * Buses, trains and trams from any agency that publishes GTFS-realtime vehicle positions. A city lists its agencies in
 * city.json ("transit") and each becomes a feed, transit-<id>. Route names, colours and kinds come from the agency's
 * static GTFS, fetched once a day; without it vehicles are drawn as buses and labelled with the route id.
 *
 * `props.route` matches the keys tools/bake/shapes.py writes (route_id for rail, the short name for buses), so vehicles
 * follow their baked lines. An agency with an `alerts` address has a second feed, transit-<id>-alerts. One with a `trips`
 * address can say where a vehicle is along its trip: that file is fetched only while a visitor has a vehicle selected. An agency with a richer API of its own deserves its own feed in the city's folder.
 */
/** GTFS-realtime's words for where a vehicle is about its stop; an agency that says nothing means the last. */
const STATUS = ['INCOMING_AT', 'STOPPED_AT', 'IN_TRANSIT_TO'];
const OCC = ['EMPTY', 'MANY_SEATS_AVAILABLE', 'FEW_SEATS_AVAILABLE', 'STANDING_ROOM_ONLY', 'CRUSHED_STANDING_ROOM_ONLY', 'FULL', 'NOT_ACCEPTING_PASSENGERS'];
/** GTFS route_type, basic and extended, to the kind of vehicle drawn. */
export function kindOf(t: number | undefined): EntityKind {
  if (t == null) return 'bus';
  if (t === 0 || t === 5 || t === 12 || (t >= 900 && t < 1000)) return 'lightrail';
  if (t === 1 || (t >= 400 && t < 500)) return 'subway';
  if (t === 2 || (t >= 100 && t < 200)) return 'commuter';
  if (t === 4 || (t >= 1000 && t < 1100)) return 'ferry';
  return 'bus';
}

/** What the static GTFS says of routes and stops: fetched once a day, for both feeds of an agency. A failed download keeps yesterday's and is tried again in an hour. */
interface Fixed { routes: Record<string, GtfsRoute>; stops: GtfsStops }
function fixed(url: string | undefined): (ctx: AdapterContext) => Promise<Fixed> {
  let next = 0, last: Fixed = { routes: {}, stops: {} }, going: Promise<Fixed> | undefined;
  return async (ctx) => {
    if (!url || Date.now() < next) return last;
    return (going ??= ctx.buffer(url, { timeoutMs: 60e3 }).then((z) => { last = { routes: gtfsRoutes(z), stops: gtfsStops(z) }; next = Date.now() + 24 * 3600e3; }, () => { next = Date.now() + 3600e3; }).then(() => { going = undefined; return last; }));
  };
}

/**
 * The stops ahead of a vehicle. Its own report of the stop it is making for comes first; without one, or when that stop is not
 * in the list, the first stop whose time has not gone by. "Stop 12 of 40" is told only where the stops are numbered one by one.
 */
export function tripView(list: RtStop[], stop: string | undefined, stops: GtfsStops, fetched: number, now = Date.now()): TripView | null {
  const ahead = (s: RtStop, slack: number) => s.t == null || s.t > now - slack;
  let i = list.findIndex((s) => stop != null && s.stop === stop && ahead(s, 10 * 60e3)); if (i < 0) i = list.findIndex((s) => s.t != null && ahead(s, 30e3)); if (i < 0) return null;
  const rest = list.slice(i).filter((s) => !s.skipped), next = rest[0], last = list[list.length - 1]; if (!next) return null;
  const even = list.every((s, k) => s.seq != null && s.seq === list[0].seq! + k);
  return {
    t: fetched, ...(even && next.seq! > 0 && last.seq! > 1 ? { at: next.seq, of: last.seq } : {}), delay: next.delay,
    stops: rest.map((s) => ({ name: (s.stop && stops[s.stop]?.name) || 'Stop ' + (s.stop ?? s.seq ?? ''), t: s.t })),
  };
}

/** An agency's trip updates, kept 20 seconds and shared by everyone looking. While they cannot be had, the last are used for two minutes. */
function updates(url: string): (ctx: AdapterContext) => Promise<{ at: number; trips: Map<string, RtStop[]> }> {
  let last = { at: 0, trips: new Map<string, RtStop[]>() }, tried = 0, going: Promise<typeof last> | undefined;
  return async (ctx) => {
    const now = Date.now(); if (going) return going; if (now - tried < 20e3 && last.at) return last; tried = now;
    return (going = ctx.buffer(url, { timeoutMs: 12e3 }).then((b) => (last = { at: Date.now(), trips: tripUpdates(b) }), (e) => { if (Date.now() - last.at < 120e3) return last; throw e; }).finally(() => { going = undefined; }));
  };
}

const SOON = 3 * 864e5, UNKNOWN = 8, SEVERE = 4;
/**
 * Alerts that hold now or within three days. The marker stands at the named stop nearest the middle of all those named, which
 * is a real stop on the route and not a point between them. An alert for a whole route has no one place and gets no marker, nor
 * does one of "unknown effect": there an agency may name a stop only because its system asks for one.
 */
export function alertEvents(source: string, agency: string, alerts: RtAlert[], { routes, stops }: Fixed, now = Date.now()): CityEvent[] {
  const out: CityEvent[] = [];
  for (const a of alerts) {
    const when = a.periods.length ? a.periods.filter((p) => (p.end ?? Infinity) > now && (p.start ?? 0) < now + SOON).sort((p, q) => (p.start ?? 0) - (q.start ?? 0))[0] : {}; if (!a.title || !when) continue;
    const at = a.effect === UNKNOWN ? [] : a.stops.map((s) => stops[s]).filter((s) => s && inBounds(s.lat, s.lon)), mid = [0, 1].map((i) => at.reduce((s, q) => s + (i ? q.lon : q.lat), 0) / at.length);
    const stop = at.reduce<(typeof at)[0] | undefined>((b, q) => (!b || Math.hypot(q.lat - mid[0], q.lon - mid[1]) < Math.hypot(b.lat - mid[0], b.lon - mid[1]) ? q : b), undefined), names = a.routes.map((r) => routes[r]?.short ?? r);
    out.push({
      id: `${source}:${a.id}`, kind: 'transit-alert', source, basis: 'observed', severity: a.severity === SEVERE ? 2 : 1, title: plain(a.title, 160), detail: plain(a.text, 1200) || undefined,
      ...(stop ? { lat: stop.lat, lon: stop.lon, place: stop.name + (at.length > 1 ? ` and ${at.length - 1} more ${at.length > 2 ? 'stops' : 'stop'}` : '') } : {}), t: Math.min(when.start ?? now, now), start: when.start, end: when.end,
      url: a.url && /^https?:/.test(a.url) ? a.url : undefined, expires: Math.min(when.end ?? Infinity, now + 30 * 60e3), props: { agency, ...(names.length ? { [names.length > 1 ? 'routes' : 'route']: names.join(', ') } : {}) },
    });
  }
  return out;
}

export default (CITY.transit ?? []).flatMap((f) => {
  const id = 'transit-' + f.id, gtfs = fixed(f.gtfs), trips = f.trips ? updates(f.trips) : undefined;
  const vehicles = defineAdapter({
    id,
    intervalMs: 15e3,
    staleAfterMs: 120e3,
    async poll(ctx) {
      const d = vehiclePositions(await ctx.buffer(f.vehicles, { timeoutMs: 12e3 })), now = Date.now();
      const { routes, stops } = await gtfs(ctx);
      const out: Entity[] = [];
      for (const v of d.vehicles) {
        if (!v.id || !inBounds(v.lat, v.lon, 0.05)) continue;
        const t = v.t ?? d.t ?? now; if (now - t > 10 * 60e3) continue;
        const r = v.route ? routes[v.route] : undefined, kind = kindOf(r?.type), rail = kind !== 'bus';
        const short = r?.short ?? v.route ?? '', name = r?.name || short;
        out.push({
          id: `${id}:${v.id}`, kind, source: id, basis: 'observed', label: rail ? name || f.name : short ? `${short}` : f.name,
          lat: v.lat, lon: v.lon, heading: v.bearing, speed: v.speed, t, expires: now + 90e3,
          props: {
            route: rail ? v.route : short || v.route, routeName: name || undefined, agency: f.name, color: r?.color, trip: v.trip,
            // some agencies put where the vehicle is going in the field meant for its number
            ...(f.labels === 'destination' ? { vehicle: v.id, to: v.label } : { vehicle: v.label ?? v.id }),
            ...(v.stop && stops[v.stop] ? { stop: stops[v.stop].name, stopId: v.stop, status: STATUS[v.status ?? 2] } : {}),
            occupancy: v.occupancy == null ? undefined : OCC[v.occupancy]?.toLowerCase().replace(/_/g, ' '),
          },
        });
      }
      ctx.setEntities(out);
    },
    ...(trips ? { async trip(ctx: AdapterContext, e: Entity) {
      const { at, trips: all } = await trips(ctx), list = all.get(String(e.props.trip ?? '')); if (!list) return null;
      return tripView(list, e.props.stopId as string | undefined, (await gtfs(ctx)).stops, at);
    } } : {}),
  });
  if (!f.alerts) return [vehicles];
  const url = f.alerts, src = id + '-alerts';
  return [vehicles, defineAdapter({
    id: src,
    intervalMs: 60e3,
    staleAfterMs: 15 * 60e3,
    async poll(ctx) { const { alerts } = serviceAlerts(await ctx.buffer(url, { timeoutMs: 12e3 })); ctx.setEvents(alertEvents(src, f.name, alerts, await gtfs(ctx))); },
  })];
});
