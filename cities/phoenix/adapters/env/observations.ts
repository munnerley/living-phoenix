import { defineAdapter, ts } from '../../../../server/src/core/adapter.ts';
import { readings } from '../../../../server/src/adapters/env/_readings.ts';
import type { StationObs } from '../../../../shared/station.ts';

/**
 * What the National Weather Service's station at Sky Harbor measured last. The rest of the map's weather comes from a model;
 * this is a thermometer. The position is the station's own: the one sent with each reading is rounded to about a kilometre.
 */
export const STATION = { id: 'KPHX', name: 'Phoenix Sky Harbor International Airport', lat: 33.427799, lon: -112.003465 };
const DAY = 24 * 3600e3;

interface Quantity { value?: number | null; unitCode?: string; qualityControl?: string }
/** To the units the map keeps, by the unit that was sent. One that is not listed is not guessed at. */
const TO: Record<string, (v: number) => number> = { 'wmoUnit:degC': (v) => v, 'wmoUnit:degF': (v) => (v - 32) / 1.8, 'wmoUnit:km_h-1': (v) => v / 3.6, 'wmoUnit:m_s-1': (v) => v, 'wmoUnit:m': (v) => v, 'wmoUnit:percent': (v) => v, 'wmoUnit:degree_(angle)': (v) => v };
/** A value, unless it is missing or the service's own checks marked it wrong (X, B) or questioned it (Q). */
const value = (q: Quantity | undefined, digits: number) => {
  const to = TO[q?.unitCode ?? '']; if (!to || typeof q?.value !== 'number' || !Number.isFinite(q.value) || /^[XBQ]$/.test(q.qualityControl ?? '')) return undefined;
  return Math.round(to(q.value) * 10 ** digits) / 10 ** digits;
};

/** The reading in an answer of the service, with the time it was taken. Null when there is none, or no usable time on it. */
export function observation(d: any, now: number): { t: number; obs: StationObs } | null {
  const p = d?.properties, t = ts(p?.timestamp); if (!t || t > now + 10 * 60e3) return null;
  const all: StationObs = {
    tempC: value(p.temperature, 1), humidity: value(p.relativeHumidity, 0), windMps: value(p.windSpeed, 1), windDir: value(p.windDirection, 0) ?? (/\bVRB\d/.test(p.rawMessage ?? '') ? 'variable' : undefined),
    gustMps: value(p.windGust, 1), visibilityM: value(p.visibility, 0), sky: typeof p.textDescription === 'string' ? p.textDescription.trim().slice(0, 60) || undefined : undefined,
  };
  return { t, obs: Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)) };
}

export default defineAdapter({
  id: 'nws-observations',
  intervalMs: 10 * 60e3,
  async poll(ctx) {
    const r = observation(await ctx.json(`https://api.weather.gov/stations/${STATION.id}/observations/latest`, { headers: { accept: 'application/geo+json' } }), Date.now());
    if (!r) throw new Error(`no usable observation from ${STATION.id}`);
    const o = r.obs;
    ctx.setEntities([{
      id: `nws-observations:${STATION.id}`, kind: 'sensor', source: 'nws-observations', basis: 'observed', label: STATION.name, lat: STATION.lat, lon: STATION.lon, t: r.t, expires: r.t + DAY,
      props: { agency: 'National Weather Service', obs: o, readings: readings([['Temperature', o.tempC, '°C'], ['Humidity', o.humidity, '%'], ['Wind', o.windMps, 'm/s']]), url: `https://www.weather.gov/wrh/timeseries?site=${STATION.id}` },
    }]);
  },
});
