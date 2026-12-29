import { CITY } from '../../../shared/city.ts';
import { inBounds, type Entity, type SourceHealth } from '../../../shared/model.ts';
import { nearest, readingState, type ReadingState, type StationObs } from '../../../shared/station.ts';
import { distance, METRIC, speed, temp } from '../../../shared/units.ts';
import { ago, compass, fHere, safeUrl } from '../ui/dom.ts';

/**
 * What the location panel says about a place. The page draws it (web/src/ui/location.ts); this file only decides on the
 * words, so all of it can be tested without a browser. Each subject (weather now; air, rain or heat later) is one Topic.
 */
export interface Spot { lat: number; lon: number; /** what the place is called */ name: string; /** what a sentence calls it when the name does not read as one: "this point" */ ref?: string; /** the city or village it is in */ where?: string }
export interface Card {
  state: ReadingState;
  title: string; headline: string; /** a few words under the headline */ sub?: string;
  rows: [name: string, value: string][];
  /** what is wrong with the reading: old, or the service is out */ warning?: string;
  /** what is right but needs saying: the station is far away */ caution?: string;
  link?: { url: string; text: string };
}
export interface Topic { id: string; name: string; /** whether this city has the feed at all */ on(): boolean; cards(spot: Spot, now: number): Card[] }
interface Feeds { entities: Map<string, Entity>; health: Map<string, SourceHealth> }

/** Over this far from the station (10 miles) the weather can differ enough that the panel says so. */
const FAR_M = 16093;
const STATIONS = 'nws-observations', AGENCY = 'National Weather Service', DEG = METRIC ? 'C' : 'F', NOT = 'Not reported';

function wind(o: StationObs): string {
  if (o.windMps === undefined) return NOT; if (o.windMps < 0.3) return 'Calm';
  return speed(o.windMps) + (o.windDir === 'variable' ? ', from varying directions' : o.windDir === undefined ? '' : ` from the ${compass(o.windDir)}`) + (o.gustMps ? `, gusts to ${speed(o.gustMps)}` : '');
}
/** Stations measure no further than ten miles, so the top of the scale means "at least". */
const sight = (m: number) => (m >= 16000 ? `${distance(16093)} or more` : distance(m));

/**
 * The nearest station with a temperature that is not old, and how far it is: some airports send no reports at night. Where no station has one,
 * the nearest that has reported in the last day. `quiet` is the nearer one that was passed over.
 */
function station(live: Feeds, at: { lat: number; lon: number }, now: number) {
  const all = [...live.entities.values()].filter((e) => e.source === STATIONS && e.props.obs && !(e.expires && e.expires < now)), first = nearest(all, at.lat, at.lon);
  const good = nearest(all.filter((e) => (e.props.obs as StationObs).tempC !== undefined && readingState(e.t, undefined, now) === 'current'), at.lat, at.lon);
  return good && first && good.of !== first.of ? { ...good, quiet: first.of } : first && { ...first, quiet: undefined };
}

/** The latest reading of the nearest weather station. */
export function stationTopic(live: Feeds): Topic {
  return {
    id: 'weather', name: 'Weather', on: () => live.health.has(STATIONS),
    cards(spot, now) {
      const title = 'Weather now';
      if (!inBounds(spot.lat, spot.lon)) return [{ state: 'none', title, headline: 'Outside this map', rows: [], warning: `This map covers ${CITY.region}. It has no reading for this place.` }];
      const near = station(live, spot, now), e = near?.of, state = readingState(e?.t, live.health.get(STATIONS), now), agency = String(e?.props.agency ?? AGENCY);
      if (!near || !e) return [{ state, title, headline: 'No reading', rows: [], warning: state === 'outage' ? `The ${agency} is not answering, and there is no earlier reading to show. It is tried again every few minutes.` : 'No weather station has reported here in the last day.' }];
      const o = e.props.obs as StationObs, since = ago(now - e.t), url = safeUrl(e.props.url), q = near.quiet, owner = typeof e.props.owner === 'string' ? e.props.owner : '';
      return [{
        state, title, headline: o.tempC === undefined ? 'Temperature not reported' : temp(o.tempC) + DEG, sub: o.sky,
        rows: [
          ['Humidity', o.humidity === undefined ? NOT : `${Math.round(o.humidity)}%`], ['Wind', wind(o)], ...(o.visibilityM === undefined ? [] : [['Visibility', sight(o.visibilityM)] as [string, string]]),
          ['Observed', `${fHere(e.t, now)}, ${since} ago`], ['Station', e.label], ['Distance', near.m < 50 && !e.props.rough ? 'At this place' : `${e.props.rough ? 'About ' : ''}${distance(near.m)} from ${spot.ref ?? spot.name}`], ['Agency', owner ? `${owner}, by way of the ${agency}` : agency],
        ],
        warning: state === 'outage' ? `The ${agency} is not answering. This is the last reading it gave, ${since} ago.` : state === 'old' ? `This station last reported ${since} ago. Conditions may have changed since.` : undefined,
        caution: near.m > FAR_M ? `This is the nearest station the map follows, ${distance(near.m)} away. The weather in between may differ.` : q ? `${q.label} is nearer, but ${readingState(q.t, undefined, now) === 'old' ? `its last reading is ${ago(now - q.t)} old` : 'it reports no temperature now'}.` : undefined,
        link: url ? { url, text: `Station page at the ${agency}` } : undefined,
      }];
    },
  };
}

interface HeaderWeather { tempC?: number; text?: string; wx?: string; windMps?: number; windDir?: number }
/**
 * The weather in the page header: what the station nearest the center measured, so the header and the panel agree, and the
 * model's where there is no such station or its reading is old. Only its age counts: a fresh reading is no worse because
 * the service stopped answering after it.
 */
export function headerWeather<T extends HeaderWeather>(live: Feeds, model: T | undefined, now: number): T | HeaderWeather | undefined {
  const e = station(live, CITY.center, now)?.of, o = e?.props.obs as StationObs | undefined;
  if (!e || o?.tempC === undefined || readingState(e.t, undefined, now) !== 'current') return model;
  const own = o.windMps !== undefined; // speed and direction go together: one of each would describe a wind nobody reported
  return { tempC: o.tempC, text: o.sky ?? model?.text ?? model?.wx, windMps: own ? o.windMps : model?.windMps, windDir: own ? (typeof o.windDir === 'number' ? o.windDir : undefined) : model?.windDir };
}

/** One card as a screen reader hears it when a place is chosen: what is wrong comes before the numbers it casts doubt on. */
export function spoken(spot: Spot, c: Card): string {
  const r = Object.fromEntries(c.rows), line = [c.headline, c.sub].filter(Boolean).join(', ') + '.';
  return [`${[spot.name, spot.where].filter(Boolean).join(', ')}.`, ...(c.rows.length ? [c.warning, line, r.Observed ? `Observed ${r.Observed}, ${r.Distance?.replace(/^At/, 'at')}.` : ''] : [line, c.warning]), c.caution].filter(Boolean).join(' ');
}

/** Where to point the camera so a place sits in the middle of the part of the map nothing covers: `top` to `bottom`, in pixels of a view `h` high. */
export function framed(at: { x: number; z: number }, goal: { dist: number; az: number; tilt: number }, view: { h: number; top: number; bottom: number }): { x: number; z: number } {
  // 0.3526 is the height in view at distance 1 with the camera's 20 degree lens
  const d = ((view.h / 2 - (view.top + view.bottom) / 2) * ((goal.dist * 0.3526) / view.h)) / Math.sin((goal.tilt * Math.PI) / 180), a = (goal.az * Math.PI) / 180;
  return { x: at.x - Math.sin(a) * d, z: at.z + Math.cos(a) * d };
}

/** Notices when a feed that was out gives good readings again, so the panel can say so for a minute. */
export class Returns {
  private was = new Map<string, ReadingState>(); private at = new Map<string, number>();
  see(id: string, state: ReadingState, now: number): boolean {
    if (state === 'current' && this.was.get(id) === 'outage') this.at.set(id, now); else if (state !== 'current') this.at.delete(id);
    this.was.set(id, state); return now - (this.at.get(id) ?? -Infinity) < 60e3;
  }
}

/** The area a place is in, with its city where the area is only part of one: "Central City, Phoenix". */
export function cityLine(area: string | null | undefined): string {
  if (!area) return 'Outside city limits';
  const city = cityOf(area); return city ? `${area}, ${city}` : area;
}
const cityOf = (area: string) => Object.entries(CITY.parts ?? {}).find(([, parts]) => parts.includes(area))?.[0];
/** The line under a place's name in the list and in the panel: where it is, without saying its own name again. */
export function whereabouts(p: { name: string; kind: string }, area: string | null): string {
  if (area !== p.name) return cityLine(area); const city = cityOf(area); return city ? `Part of ${city}` : p.kind;
}

export interface ListPlace { name: string; kind: string; /** more for what most people would mean by the name */ rank: number; x: number; z: number }
/** What areas are called in the list; they are what it offers before anything is typed. */
export const AREA = 'City or neighborhood';
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** The places a person may mean by what they typed, the likeliest first. */
export function findPlaces(typed: string, all: ListPlace[], most = 8): ListPlace[] {
  const q = fold(typed); if (!q) return all.filter((p) => p.kind === AREA).sort((a, b) => a.name.localeCompare(b.name));
  const words = q.split(' '), hits: { p: ListPlace; s: number }[] = [];
  for (const p of all) { const n = fold(p.name); if (!words.every((w) => n.includes(w))) continue; hits.push({ p, s: (n === q ? 100 : n.startsWith(q) ? 50 : words.every((w) => (' ' + n).includes(' ' + w)) ? 20 : 0) + p.rank - n.length / 100 }); }
  return hits.sort((a, b) => b.s - a.s || a.p.name.localeCompare(b.p.name)).slice(0, most).map((h) => h.p);
}
