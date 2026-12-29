/**
 * The place this build shows. Everything that names it lives in cities/<id>/; the engine reads it here.
 * CITY=<id> picks the folder (phoenix when unset). The browser bundle and the tests get the file inlined by
 * Vite (`__CITY__`); the server reads it from disk.
 */
import type { Airfield } from './airfields.ts';
export interface Pose { x: number; z: number; dist: number; az: number; tilt: number }
export type RunwayPair = [a: string, alat: number, alon: number, b: string, blat: number, blon: number];
export interface City {
  /** format of this file; the engine refuses one it does not know */
  v: 1;
  /** folder name: lowercase letters, digits and hyphens */
  id: string;
  /** "Boston" */
  name: string;
  /** "Living Boston" */
  title: string;
  /** the wider area in words, "Greater Boston" */
  region: string;
  description: string;
  /** IANA time zone the city keeps */
  tz: string;
  /** origin of the local metric frame: x east and z south of here, in metres */
  center: { lat: number; lon: number };
  /** what is baked and what feeds are clipped to */
  bounds: { south: number; west: number; north: number; east: number };
  /** where ships are followed: [south, west, north, east]. Left out, the bounds are used. */
  sea?: [number, number, number, number];
  /** where aircraft are asked for: a point and a radius in nautical miles. Left out, the centre and 40. */
  air?: { lat: number; lon: number; nm: number };
  /** the main airport, for runway use and for telling an arrival from an overflight */
  airport?: {
    icao: string; iata: string; name: string; lat: number; lon: number;
    /** height drawn for aircraft on the ground here, metres */
    groundM?: number;
    /** GPS height minus sea-level height here (geoid undulation), metres */
    geoidM?: number;
    /** threshold coordinates of each runway's two ends (OurAirports publishes them) */
    runways?: RunwayPair[];
    /** which terminal each airline uses here, by the three letters its callsigns begin with, and where that is from */
    terminals?: { by: Record<string, string>; note: string };
  };
  /**
   * The airfields with runway lights, and when these are lit. Lights are then drawn at these alone, and only when they are on.
   * Left out, every runway has its lights on all night. `airfieldsNote` says where the hours are from.
   */
  airfields?: Airfield[]; airfieldsNote?: string;
  /**
   * Transit agencies that publish GTFS-realtime vehicle positions. Each becomes a feed named transit-<id>, with no code:
   * the engine reads `vehicles` every 15 seconds and `gtfs` (the agency's static GTFS zip) once a day for route names.
   * With `alerts`, the address of its GTFS-realtime service alerts, there is a second feed named transit-<id>-alerts.
   * Each needs a source record of that name in the city's registry.
   * With `trips`, the address of its GTFS-realtime trip updates, the panel shows a selected vehicle's next stops, how far
   * along its trip it is and whether it is late. That file is fetched only while someone is looking at a vehicle.
   * `labels: "destination"` is for an agency that writes where a vehicle is going in the field meant for its number.
   */
  transit?: { id: string; name: string; vehicles: string; gtfs?: string; alerts?: string; trips?: string; labels?: 'destination' }[];
  /**
   * The trains a rail route runs, by its route id: how many cars, how long one is over its couplers in metres, and what to
   * call them. Left out, light rail is drawn as one car of 21 m and called a trolley.
   */
  trains?: Record<string, { name: string; cars: number; carM: number }>;
  /**
   * How leaves and grass follow the year. "north" is a northern temperate city, tuned on Boston, and is what a city gets
   * when this is left out. "south" is the same calendar six months on. "evergreen" has no seasons: trees stay in leaf and
   * grass stays green.
   */
  seasons?: 'north' | 'south' | 'evergreen';
  /**
   * What open country looks like. Left out, scrub and nature reserves are green. "desert" makes them sand and bare rock, with
   * low shrubs in place of trees, and leaves lawns, golf courses and woods green. The shrubs are set when the city is baked.
   */
  ground?: 'desert';
  /**
   * How a day's traffic is spread, for a city baked with counts of its roads ("traffic" in bake.json): the part of the day's
   * vehicles that passes in each hour from midnight, on a weekday and at the weekend, and how those days compare with the
   * average day of the counts. The map then shows as many cars on each road as its count makes at that hour.
   */
  traffic?: { weekday: number[]; weekend: number[]; days: [weekday: number, weekend: number]; note?: string };
  /**
   * Other colors for rail lines while live traffic is shown, by route: { "B": "#c060ff" }. For a line whose own color is that
   * of slow traffic or of fast. Without the traffic every line has its own color.
   */
  trafficRail?: Record<string, string>;
  /** layers that start on or off here, by their id in web/src/live/layers.ts, whatever the engine does. A visitor's own choice, once made, comes first. */
  layers?: Record<string, boolean>;
  /** layers that have no place in this city (ferries, in a desert), by id: they are left out of the Layers panel and never drawn */
  without?: string[];
  /** false for a place inland: the welcome and About then leave out ferries and the tide */
  coast?: false;
  /** how numbers and times are written: "us" (the default) is °F, mph, feet and a 12-hour clock with the month first;
   * "metric" is °C, km/h, metres and a 24-hour clock with the day first. The words stay English either way. */
  units?: 'us' | 'metric';
  view: { open: Pose; openPhone?: Pose };
  /** saved views offered under Places */
  /** the name, the view, and if the place is long, another view for a phone held upright */
  places?: [string, Partial<Pose>, Partial<Pose>?][];
  labels?: {
    /** names drawn on water and other open ground: [name, x, z, most kilometres of camera distance it shows at] */
    water?: [string, number, number, number][];
    /** squares worth a label, as a regular expression on the name */
    squares?: string;
  };
  /** areas in areas.geojson that are only parts of a city, listed under its name: the location panel then says "Central City, Phoenix" */
  parts?: Record<string, string[]>;
  text?: {
    /** what the picture shown with a shared link (static/media/social.jpg, 1200 by 630) is of */
    picture?: string;
    searchHint?: string;
    /** where building shapes come from, inside the core model and outside it */
    buildingCore?: string; buildingRest?: string;
    form?: string;
    /** the Sources paragraph: strings, and [label, address] pairs for links */
    credits?: (string | [string, string])[];
    /** who runs this, and what it is not: a string, or strings and [label, address] pairs for links */
    standing?: string | (string | [string, string])[];
    /** the local name of the bike share, and of any layer in the Layers panel by its id */
    bikeshare?: string; layers?: Record<string, string>;
    /** short paragraphs for About, on what else this city has to find */
    more?: string[];
  };
  /** where the code is, for the About panel */
  repo?: string;
  /** who made this city's site: shown as "by <name>" under the title and in About, linked when there is a `url` */
  by?: { name: string; url?: string };
  /** the address this city is published at. The signup form is shown only there (and on localhost), so a copy elsewhere does not carry it. */
  home?: string;
  /**
   * An email signup, shown in About and at the end of a tour. It is a plain form posted to `action` in a new tab, with one
   * field named `email` and, when `tag` is given, a hidden field named `tag`. `label` is the field's label, `note` a line
   * under it, and `credit` a [text, address] link to the service that sends the mail.
   */
  newsletter?: { action: string; label: string; tag?: string; note?: string; credit?: [string, string] };
  /** false takes away the engine's own credit: "Part of Living World" under the title and in About, and "Built on Living Boston" in About */
  credit?: boolean;
}

/** The engine's own credit, which every city shows in About unless its file says `"credit": false`. */
export const ENGINE = { title: 'Living Boston', repo: 'https://github.com/RealMithrandir/living-boston', world: ['Living World', 'https://world.pja.fyi'] as [string, string] };

declare const __CITY__: City | undefined;
// held in a name so the bundler does not take the paths below for assets to ship
const HERE = import.meta.url;

function read(): City {
  if (typeof __CITY__ !== 'undefined') return __CITY__;
  const p = (globalThis as any).process, fs = p?.getBuiltinModule?.('node:fs'), url = p?.getBuiltinModule?.('node:url');
  if (!fs || !url) throw new Error('The city file could not be read: this needs Node 20.19 or newer, or a Vite build.');
  const id = cityId(), f = url.fileURLToPath(new URL(`../cities/${id}/city.json`, HERE));
  if (!fs.existsSync(f)) throw new Error(`No city "${id}": ${f} is missing. Set CITY to a folder under cities/.`);
  return check(JSON.parse(fs.readFileSync(f, 'utf8')), id);
}

/** The folder under cities/ in use. */
export function cityId(): string {
  if (typeof __CITY__ !== 'undefined') return __CITY__.id;
  const p = (globalThis as any).process; let id = p?.env?.CITY;
  // the .env file is read later than this module, so look there for this one name
  if (!id) try { const fs = p?.getBuiltinModule?.('node:fs'), url = p?.getBuiltinModule?.('node:url'); id = /^\s*CITY\s*=\s*['"]?([a-z0-9-]+)/m.exec(fs.readFileSync(url.fileURLToPath(new URL('../.env', HERE)), 'utf8'))?.[1]; } catch { /* no .env */ }
  id ||= 'phoenix';
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) throw new Error(`CITY must be lowercase letters, digits and hyphens, not "${id}"`);
  return id;
}

/** Say plainly what is wrong with a city file. */
export function check(c: any, id: string): City {
  const bad = (m: string): never => { throw new Error(`cities/${id}/city.json: ${m}`); };
  if (!c || typeof c !== 'object') bad('must hold one JSON object');
  if (c.v !== 1) bad(`"v" is ${JSON.stringify(c.v)}; this engine reads version 1`);
  if (c.id !== id) bad(`"id" is ${JSON.stringify(c.id)} but the folder is "${id}"`);
  for (const k of ['name', 'title', 'region', 'description', 'tz']) if (typeof c[k] !== 'string' || !c[k]) bad(`"${k}" is required`);
  const num = (v: unknown, lo: number, hi: number) => typeof v === 'number' && v >= lo && v <= hi;
  if (!num(c.center?.lat, -90, 90) || !num(c.center?.lon, -180, 180)) bad('"center" needs lat and lon');
  const b = c.bounds ?? {};
  if (!num(b.south, -90, 90) || !num(b.north, -90, 90) || !num(b.west, -180, 180) || !num(b.east, -180, 180) || b.south >= b.north || b.west >= b.east) bad('"bounds" needs south < north and west < east');
  if (c.center.lat < b.south || c.center.lat > b.north || c.center.lon < b.west || c.center.lon > b.east) bad('"center" must lie inside "bounds"');
  try { new Intl.DateTimeFormat('en', { timeZone: c.tz }); } catch { bad(`"tz" is not a time zone name: ${c.tz}`); }
  if (!c.view?.open || !['x', 'z', 'dist', 'az', 'tilt'].every((k) => typeof c.view.open[k] === 'number')) bad('"view.open" needs x, z, dist, az and tilt');
  const web = (v: unknown) => { try { return typeof v === 'string' && new URL(v).protocol === 'https:'; } catch { return false; } };
  if (c.units !== undefined && c.units !== 'us' && c.units !== 'metric') bad('"units" is "us" or "metric"');
  if (c.by !== undefined && (typeof c.by?.name !== 'string' || !c.by.name || (c.by.url !== undefined && !web(c.by.url)))) bad('"by" needs a name, and its "url" must be an https address');
  if (c.home !== undefined && !web(c.home)) bad('"home" must be an https address');
  if (c.repo !== undefined && !web(c.repo)) bad('"repo" must be an https address');
  const n = c.newsletter;
  if (n !== undefined && (!web(n?.action) || typeof n.label !== 'string' || !n.label || (n.tag !== undefined && !/^[a-z0-9-]+$/.test(n.tag)) || (n.credit !== undefined && !(Array.isArray(n.credit) && typeof n.credit[0] === 'string' && web(n.credit[1]))))) bad('"newsletter" needs an https "action" and a "label"; "tag" is lowercase letters, digits and hyphens; "credit" is [text, https address]');
  if (c.credit !== undefined && typeof c.credit !== 'boolean') bad('"credit" is true or false');
  if (c.seasons !== undefined && !['north', 'south', 'evergreen'].includes(c.seasons)) bad('"seasons" is "north", "south" or "evergreen"');
  if (c.ground !== undefined && c.ground !== 'desert') bad('"ground" is "desert", or left out');
  if (c.layers !== undefined && !(c.layers && typeof c.layers === 'object' && !Array.isArray(c.layers) && Object.values(c.layers).every((v) => typeof v === 'boolean'))) bad('"layers" is a list of layer ids, each true or false');
  if (c.without !== undefined && !(Array.isArray(c.without) && c.without.every((v: unknown) => typeof v === 'string' && v))) bad('"without" is a list of layer ids');
  if (c.trafficRail !== undefined && !(c.trafficRail && typeof c.trafficRail === 'object' && !Array.isArray(c.trafficRail) && Object.values(c.trafficRail).every((v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)))) bad('"trafficRail" is a list of rail routes, each with a color such as "#c060ff"');
  if (c.trains !== undefined && !(c.trains && typeof c.trains === 'object' && !Array.isArray(c.trains) && Object.values(c.trains).every((v: any) => typeof v?.name === 'string' && v.name && Number.isInteger(v.cars) && num(v.cars, 1, 12) && num(v.carM, 8, 60)))) bad('"trains" is a list of rail routes, each with a "name", "cars" (1 to 12) and "carM", the length of one car in metres');
  const tm = c.airport?.terminals; if (tm !== undefined && !(typeof tm?.note === 'string' && tm.note && tm.by && Object.entries(tm.by).every(([k, v]) => /^[A-Z]{3}$/.test(k) && typeof v === 'string' && v))) bad('"airport.terminals" needs a "note" and "by", terminals by an airline\'s three letters');
  if (c.coast !== undefined && c.coast !== false) bad('"coast" is false, or left out');
  const tr = c.traffic, day = (v: any) => Array.isArray(v) && v.length === 24 && v.every((x: unknown) => num(x, 0, 1)) && Math.abs(v.reduce((s: number, x: number) => s + x, 0) - 1) < 0.01;
  if (tr !== undefined && !(day(tr?.weekday) && day(tr?.weekend) && Array.isArray(tr.days) && tr.days.length === 2 && tr.days.every((x: unknown) => num(x, 0, 3)))) bad('"traffic" needs "weekday" and "weekend", 24 parts of a day that add up to 1, and "days", two numbers');
  return c as City;
}

export const CITY: City = read();
