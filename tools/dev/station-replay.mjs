/**
 * Loaded into the server before it starts (node --import), for tools/dev/conditions.mjs only. It answers the weather station's
 * address itself, so the four states can be seen on demand. MODE_FILE holds one word: good, old, outage or quiet (the service answers, with nothing from
 * the station). Waits of a minute or more are cut to a 120th, so ten minutes pass in five seconds. The reading is the one the
 * National Weather Service gave for KPHX on 26 December 2026 with its time moved; nothing here ever runs on a real site.
 */
import { readFileSync } from 'node:fs';
const wait = globalThis.setTimeout, fetch0 = globalThis.fetch, q = (unitCode, value, qualityControl = 'V') => ({ unitCode: 'wmoUnit:' + unitCode, value, qualityControl });
globalThis.setTimeout = Object.assign((f, ms, ...a) => wait(f, ms >= 60e3 ? ms / 120 : ms, ...a), wait);
globalThis.fetch = async (url, o) => {
  // the weather model, always the same and plainly not what the station says, so it shows which of the two the header used
  if (String(url).startsWith('https://api.open-meteo.com/')) return Response.json({ current: { time: Math.floor(Date.now() / 1000), interval: 900, temperature_2m: 13.3, weather_code: 3, cloud_cover: 100, is_day: 1, wind_speed_10m: 1 } });
  if (!String(url).startsWith('https://api.weather.gov/stations/')) return fetch0(url, o);
  const mode = readFileSync(process.env.MODE_FILE, 'utf8').trim(); if (mode === 'outage') return new Response('Service Unavailable', { status: 503 }); if (mode === 'quiet') return Response.json({ type: 'Feature', properties: { timestamp: null } });
  return Response.json({ type: 'Feature', properties: { station: 'https://api.weather.gov/stations/KPHX', timestamp: new Date(Date.now() - (mode === 'old' ? 5 * 3600e3 : 23 * 60e3)).toISOString(), rawMessage: 'KPHX 262351Z VRB04KT 10SM CLR 19/M08 A3021', textDescription: 'Clear', temperature: q('degC', 19.4), windDirection: q('degree_(angle)', null, 'Z'), windSpeed: q('km_h-1', 7.56), windGust: q('km_h-1', null, 'Z'), visibility: q('m', 16090, 'C'), relativeHumidity: q('percent', 15.148) } });
};
