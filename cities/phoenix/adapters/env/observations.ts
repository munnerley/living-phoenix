import { defineAdapter, ts } from '../../../../server/src/core/adapter.ts';
import { readings } from '../../../../server/src/adapters/env/_readings.ts';
import type { Entity } from '../../../../shared/model.ts';
import type { StationObs } from '../../../../shared/station.ts';

/**
 * What weather stations around the Valley measured last. The rest of the map's weather comes from a model; these are thermometers.
 * The airports send reports by the hour, and one request fetches them all. The others are the Salt River Project's, which the
 * Weather Service passes on every few minutes, each asked for by itself; their places are rounded to about a kilometre.
 * Left out: stations at people's homes, whose call signs name their owners, and the county's flood gauges, which may not be shown changed.
 */
export interface Station { id: string; name: string; lat: number; lon: number; /** who runs it, where that is not the airport or the Weather Service */ owner?: string }
export const STATION: Station = { id: 'KPHX', name: 'Phoenix Sky Harbor International Airport', lat: 33.427799, lon: -112.003465 };
export const AIRPORTS: Station[] = [STATION,
  { id: 'KDVT', name: 'Phoenix Deer Valley Airport', lat: 33.6902, lon: -112.0662 }, { id: 'KSDL', name: 'Scottsdale Airport', lat: 33.6123, lon: -111.9232 },
  { id: 'KFFZ', name: 'Falcon Field, Mesa', lat: 33.4659, lon: -111.7212 }, { id: 'KIWA', name: 'Mesa Gateway Airport', lat: 33.3008, lon: -111.6437 },
  { id: 'KCHD', name: 'Chandler Municipal Airport', lat: 33.2669, lon: -111.8086 }, { id: 'KGEU', name: 'Glendale Municipal Airport', lat: 33.528, lon: -112.293 },
  { id: 'KLUF', name: 'Luke Air Force Base', lat: 33.538, lon: -112.38 }, { id: 'KGYR', name: 'Phoenix Goodyear Airport', lat: 33.428, lon: -112.368 },
  { id: 'KBXK', name: 'Buckeye Municipal Airport', lat: 33.4178, lon: -112.6884 }];
const owner = 'Salt River Project';
export const OTHERS: Station[] = [
  { id: 'SRP40', name: 'Alameda, Tempe', lat: 33.39, lon: -111.92, owner }, { id: 'SRP33', name: 'Sun Lakes', lat: 33.22, lon: -111.88, owner }, { id: 'SRP26', name: 'Fountain Hills', lat: 33.6, lon: -111.71, owner },
  { id: 'SRP28', name: 'Collier, Avondale', lat: 33.46, lon: -112.29, owner }, { id: 'SRP25', name: 'Perkins, Peoria', lat: 33.71, lon: -112.32, owner }, { id: 'SRP27', name: 'Spurlock, Gold Canyon', lat: 33.35, lon: -111.45, owner },
  { id: 'SRP43', name: 'Mormon Flat Dam', lat: 33.55, lon: -111.44, owner }];
export const REPORTS = `https://aviationweather.gov/api/data/metar?ids=${AIRPORTS.map((s) => s.id).join()}&format=json`;
const DAY = 24 * 3600e3, KNOT = 0.514444, MILE = 1609.344;
type Reading = { t: number; obs: StationObs };
const said = (o: StationObs) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as StationObs;
const usable = (t: number | undefined, now: number): t is number => !!t && t <= now + 10 * 60e3;

interface Quantity { value?: number | null; unitCode?: string; qualityControl?: string }
/** To the units the map keeps, by the unit that was sent. One that is not listed is not guessed at. */
const TO: Record<string, (v: number) => number> = { 'wmoUnit:degC': (v) => v, 'wmoUnit:degF': (v) => (v - 32) / 1.8, 'wmoUnit:km_h-1': (v) => v / 3.6, 'wmoUnit:m_s-1': (v) => v, 'wmoUnit:m': (v) => v, 'wmoUnit:percent': (v) => v, 'wmoUnit:degree_(angle)': (v) => v };
const round = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits;
/** A value, unless it is missing or the service's own checks marked it wrong (X, B) or questioned it (Q). */
const value = (q: Quantity | undefined, digits: number) => {
  const to = TO[q?.unitCode ?? '']; if (!to || typeof q?.value !== 'number' || !Number.isFinite(q.value) || /^[XBQ]$/.test(q.qualityControl ?? '')) return undefined;
  return round(to(q.value), digits);
};

/** The reading in an answer of api.weather.gov, with the time it was taken. Null when there is none, or no usable time on it. */
export function observation(d: any, now: number): Reading | null {
  const p = d?.properties, t = ts(p?.timestamp); if (!usable(t, now)) return null;
  return { t, obs: said({
    tempC: value(p.temperature, 1), humidity: value(p.relativeHumidity, 0), windMps: value(p.windSpeed, 1), windDir: value(p.windDirection, 0) ?? (/\bVRB\d/.test(p.rawMessage ?? '') ? 'variable' : undefined),
    gustMps: value(p.windGust, 1), visibilityM: value(p.visibility, 0), sky: typeof p.textDescription === 'string' ? p.textDescription.trim().slice(0, 60) || undefined : undefined,
  }) };
}

/** The newest reading with a temperature in a list of them: the service passes a station's reading on in parts, the gusts first and the rest once it is checked. */
export function newest(d: any, now: number): Reading | null {
  if (!Array.isArray(d?.features)) return null;
  return d.features.map((f: any) => observation(f, now)).filter((r: Reading | null): r is Reading => r?.obs.tempC !== undefined).sort((a: Reading, b: Reading) => b.t - a.t)[0] ?? null;
}

const COVER: Record<string, string> = { CLR: 'Clear', SKC: 'Clear', CAVOK: 'Clear', FEW: 'Mostly Clear', SCT: 'Partly Cloudy', BKN: 'Mostly Cloudy', OVC: 'Cloudy', OVX: 'Sky hidden' };
/** What falls or hangs in the air comes before the cloud. The first that fits. */
const AIR: [RegExp, string][] = [[/TS/, 'Thunderstorm'], [/(DS|SS)/, 'Dust storm'], [/FZ(RA|DZ)/, 'Freezing Rain'], [/(GR|GS|PL)/, 'Hail'], [/SN/, 'Snow'], [/\+\w*RA/, 'Heavy Rain'], [/-\w*RA/, 'Light Rain'], [/RA/, 'Rain'], [/DZ/, 'Drizzle'], [/BLDU/, 'Blowing Dust'], [/(DU|SA|PO)/, 'Dust'], [/FG/, 'Fog'], [/FU/, 'Smoke'], [/BR/, 'Mist'], [/HZ/, 'Haze']];
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
/** The reading in one airport's report. Reports give the dew point; the humidity follows from it and the temperature (Magnus formula). */
export function airport(r: any, now: number): Reading | null {
  const t = ts(r?.obsTime); if (!usable(t, now)) return null;
  const T = num(r.temp), D = num(r.dewp), k = (c: number) => (17.625 * c) / (243.04 + c), kt = num(r.wspd), gust = num(r.wgst), miles = /^(\d+(?:\.\d+)?)\+?$/.exec(String(r.visib ?? ''))?.[1], wx = typeof r.wxString === 'string' ? r.wxString.split(/\s+/).filter((w: string) => !w.startsWith('VC')).join(' ') : '';
  return { t, obs: said({
    tempC: T === undefined ? undefined : round(T, 1), humidity: T === undefined || D === undefined ? undefined : Math.min(100, round(100 * Math.exp(k(D) - k(T)), 0)),
    windMps: kt === undefined ? undefined : round(kt * KNOT, 1), windDir: r.wdir === 'VRB' ? 'variable' : num(r.wdir), gustMps: gust === undefined ? undefined : round(gust * KNOT, 1),
    visibilityM: miles === undefined ? undefined : round(+miles * MILE, 0), sky: (wx && AIR.find(([w]) => w.test(wx))?.[1]) || COVER[r.cover],
  }) };
}

function entity(s: Station, { t, obs: o }: Reading): Entity {
  return {
    id: `nws-observations:${s.id}`, kind: 'sensor', source: 'nws-observations', basis: 'observed', label: s.name, lat: s.lat, lon: s.lon, t, expires: t + DAY,
    props: { agency: 'National Weather Service', owner: s.owner, /* its place is rounded */ rough: s.owner ? true : undefined, obs: o, readings: readings([['Temperature', o.tempC, '°C'], ['Humidity', o.humidity, '%'], ['Wind', o.windMps, 'm/s']]), url: `https://www.weather.gov/wrh/timeseries?site=${s.id}` },
  };
}

export default defineAdapter({
  id: 'nws-observations',
  intervalMs: 10 * 60e3,
  /** set to 1 once NOAA has answered that the Salt River Project's readings may be shown; until then those stations are not asked */
  optional: ['SRP_STATIONS'],
  async poll(ctx) {
    let got = 0; const others = ctx.secret('SRP_STATIONS') === '1' ? OTHERS : [], why: { what: string; e: any }[] = [];
    if (!others.length) for (const s of OTHERS) ctx.setEntities([], s.id);
    // each station by itself: one that does not answer keeps its last reading, which grows old on the map
    const put = (s: Station, r: Reading | null) => { if (r) { ctx.setEntities([entity(s, r)], s.id); got++; } };
    const fail = (what: string) => (e: any) => { why.push({ what, e }); };
    await Promise.all([
      ctx.json(REPORTS).then((d) => {
        if (!Array.isArray(d)) throw new Error('no list of reports');
        for (const s of AIRPORTS) put(s, d.filter((r: any) => r?.icaoId === s.id).map((r: any) => airport(r, Date.now())).sort((a: Reading | null, b: Reading | null) => (b?.t ?? 0) - (a?.t ?? 0))[0] ?? null);
      }).catch(fail('airports')),
      ...others.map((s) => ctx.json(`https://api.weather.gov/stations/${s.id}/observations?limit=12`, { headers: { accept: 'application/geo+json' } }).then((d) => put(s, newest(d, Date.now()))).catch(fail(s.id))),
    ]);
    if (!got) throw why[0]?.e ?? new Error('no usable observation from any station'); // the error itself, for it may say when to ask again
    if (why.length) ctx.log('not answering: ' + why.map((w) => `${w.what}: ${String(w.e?.message ?? w.e).slice(0, 80)}`).join('; '));
  },
});
