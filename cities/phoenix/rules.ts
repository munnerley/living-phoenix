import type { CityEvent, Entity } from '../../shared/model.ts';
import type { StationObs } from '../../shared/station.ts';
import type { Ctx, Rule } from '../../server/src/intel/engine.ts';
import { CITY } from '../../shared/city.ts';
import { speed, temp } from '../../shared/units.ts';

/**
 * What City activity says about Phoenix. Each line is a plain reading or count of what the map's own feeds hold, with the
 * records it rests on; a line whose feed is quiet or old is left out.
 */
const MIN = 60e3, H = 3600e3;
const T = (t: number) => new Date(t).toLocaleTimeString('en-US', { timeZone: CITY.tz, hour: 'numeric', minute: '2-digit' });
const plural = (n: number, s: string, p = s + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? s : p}`;
const WAY = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'], way = (deg: number) => WAY[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
const and = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`);
const AIR = CITY.airport!, HUB = { lat: AIR.lat, lon: AIR.lon };

/** "66°, cloudy, wind from the east at 10 mph" */
export function reading(o: StationObs, model?: string): string {
  const wind = o.windMps === undefined ? '' : o.windMps < 0.5 ? 'calm' : `wind ${typeof o.windDir === 'number' ? `from the ${way(o.windDir)} at ` : o.windDir === 'variable' ? 'from no steady direction at ' : ''}${speed(o.windMps)}${o.gustMps && o.gustMps > o.windMps + 2 ? `, gusting to ${speed(o.gustMps)}` : ''}`;
  return [o.tempC === undefined ? '' : temp(o.tempC), o.sky ? o.sky.toLowerCase() : model ? `${model.toLowerCase()} by the weather model` : '', wind].filter(Boolean).join(', ');
}
const inForce = (e: CityEvent, now: number) => (e.start ?? 0) <= now && (e.end ?? Infinity) > now;
/** the large two-aisle types, which are few here */
const WIDE = /^(B74|B76|B77|B78|A33|A34|A35|A38)/;

export const RULES: Rule[] = [
  { id: 'airport-weather', run(c) {
    const e = c.store.entities.get('nws-observations:' + AIR.icao), o = e?.props.obs as StationObs | undefined; if (!e || !o || c.now - e.t > 2.5 * H) return;
    const w = c.env('weather'), said = reading(o, o.sky ? undefined : w?.text); if (!said) return;
    c.emit({ id: 'airport-weather', kind: 'weather', text: `Sky Harbor at ${T(e.t)}: ${said}.`, certainty: 'observed', lat: e.lat, lon: e.lon, weight: 1, evidence: [e], sources: !o.sky && w?.text ? ['weather-now'] : [] });
  } },
  { id: 'airport-traffic', run(c) {
    const r = c.env('runways'); if (!r) return; const sum = (o: Record<string, number> = {}) => Object.values(o).reduce((s, n) => s + n, 0), arr = sum(r.arrivalCounts), dep = sum(r.departureCounts); if (arr + dep < 6) return;
    const rwy = String(r.arrivals?.[0] ?? r.departures?.[0] ?? ''), hdg = parseInt(rwy, 10) * 10;
    c.emit({ id: 'airport-traffic', kind: 'air', text: `Sky Harbor is landing and taking off toward the ${way(hdg)}: ${plural(arr, 'landing')} and ${plural(dep, 'takeoff')} seen in the last ${r.windowMin} minutes.`, certainty: 'observed', ...HUB, weight: 0.75, sources: ['aircraft'] });
  } },
  { id: 'big-jets', run(c) {
    for (const e of c.entities('aircraft')) {
      const p = e.props as any; if (!WIDE.test(String(p.type ?? '')) || !p.airline || !p.from || !p.to || c.now - e.t > 2 * MIN || (p.onGround && !p.landed)) continue; const out = p.fromIata === AIR.iata; if (!out && p.toIata !== AIR.iata) continue;
      c.emit({ id: 'big-jet:' + e.id, kind: 'air', text: p.landed ? `${e.label} from ${p.from} is down at Sky Harbor.` : out ? `${e.label} is on its way out to ${p.to}.` : `${e.label} is coming in from ${p.from}.`, certainty: 'observed', lat: e.lat, lon: e.lon, weight: 0.7, evidence: [e], sources: ['vrs-standing-data'] });
    }
  } },
  { id: 'transit', run(c) {
    const on = c.entities('bus', 'lightrail').filter((e) => c.now - e.t < 5 * MIN && e.props.trip), rail = on.filter((e) => e.kind === 'lightrail').length, bus = on.length - rail; if (on.length >= 20) c.emit({ id: 'transit', kind: 'transit', text: `Valley Metro has ${plural(bus, 'bus', 'buses')} and ${plural(rail, 'train')} out on trips.`, certainty: 'observed', weight: 0.55, sources: ['transit-valleymetro'] });
    const al = c.events('transit-alert').filter((e) => inForce(e, c.now)); if (al.length > 1) c.emit({ id: 'transit-alerts', kind: 'transit', text: `${al.length} Valley Metro service alerts are in force.`, certainty: 'observed', weight: 0.6, evidence: al });
  } },
  { id: 'closures', run(c) {
    const l = c.events('road-closure').filter((e) => inForce(e, c.now)), by = (s: string) => l.filter((e) => e.source === s).length, px = by('phoenix-streets'), mesa = by('mesa-mtrac'), parts = [px ? `${px} in Phoenix` : '', mesa ? `${mesa} in Mesa` : ''].filter(Boolean);
    if (l.length) c.emit({ id: 'closures', kind: 'streets', text: `Streets listed as closed today: ${and(parts)}.`, certainty: 'observed', weight: 0.6, evidence: l.sort((a, b) => (b.start ?? 0) - (a.start ?? 0)) });
  } },
  { id: 'wildlife', run(c) {
    const n = c.env('wildlife')?.observations48h, ANIMAL = /Bird|Mammal|Reptile|Amphibian|Fish/, seen = c.entities('wildlife').filter((e) => ANIMAL.test(String(e.props.group))).sort((a, b) => b.t - a.t), pic = seen.find((e) => e.props.image) ?? seen[0];
    if (pic) c.emit({ id: 'wildlife', kind: 'nature', text: `${pic.label} seen ${c.now - pic.t < 90 * MIN ? 'in the last hour or so' : `at ${T(pic.t)}`}${n > 1 ? `, one of ${n.toLocaleString('en-US')} plants and animals reported in two days` : ''}.`, certainty: 'observed', lat: pic.lat, lon: pic.lon, weight: 0.65, evidence: [pic, ...seen.filter((e) => e !== pic && e.props.image).slice(0, 5)] });
  } },
  { id: 'river', run(c) {
    const g = c.entities('gauge').map((e) => ({ e, f: e.props.flow as { cfs?: number; t?: number } | undefined })).filter((x) => x.f && (x.f.cfs ?? 0) >= 20 && c.now - (x.f.t ?? 0) < 3 * H).sort((a, b) => b.f!.cfs! - a.f!.cfs!)[0];
    if (g) c.emit({ id: 'river', kind: 'water', text: `${g.e.label}: ${Math.round(g.f!.cfs!).toLocaleString('en-US')} cubic feet of water a second at ${T(g.f!.t!)}.`, certainty: 'observed', lat: g.e.lat, lon: g.e.lon, weight: 0.6, evidence: [g.e] });
  } },
  { id: 'sky', run(c) {
    const s = c.env('sky'), clear = (c.env('weather')?.cloud ?? 1) < 0.6; if (s?.sun?.el < -6 && clear) {
      const up = (s.planets ?? []).filter((p: any) => p.visible && p.name !== 'Uranus' && p.name !== 'Neptune') as { name: string; az: number }[];
      if (up.length) c.emit({ id: 'planets', kind: 'sky', text: `${and(up.map((p) => `${p.name} in the ${way(p.az)}`))}: up now and bright enough to see.`, certainty: 'observed', weight: 0.5, sources: ['astronomy'] });
    }
    const iss = c.events('satellite-pass').find((e) => e.start && e.start > c.now && e.start - c.now < 12 * H && e.props.visible && /space station/i.test(e.title)); if (iss) c.emit({ id: 'iss:' + iss.id, kind: 'sky', text: `${iss.title.replace(/\.$/, '')}.`, certainty: 'observed', weight: 0.55, evidence: [iss] });
  } },
  { id: 'extremes', run(c) {
    const e = c.store.entities.get('nws-observations:' + AIR.icao) as Entity | undefined, o = e?.props.obs as StationObs | undefined; if (e && o?.tempC !== undefined && c.now - e.t < 2.5 * H) {
      const f = Math.round(o.tempC * 1.8 + 32); if (f >= 110) c.emit({ id: 'heat', kind: 'weather', text: `${f}° at Sky Harbor.`, certainty: 'observed', lat: e.lat, lon: e.lon, weight: 0.95, evidence: [e] });
    }
    const l = c.env('lightning'); if (l?.active && l.flashes?.length) c.emit({ id: 'lightning', kind: 'weather', text: `${plural(l.flashes.length, 'lightning flash', 'lightning flashes')} seen from space over the area just now.`, certainty: 'observed', weight: 0.95, sources: ['goes-lightning'] });
  } },
];
