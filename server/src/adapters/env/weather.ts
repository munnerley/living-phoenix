import { defineAdapter, ts, type AdapterContext } from '../../core/adapter.ts';
import { CENTER } from '../../../../shared/model.ts';
import { CITY } from '../../../../shared/city.ts';

/**
 * Current weather anywhere, from Open-Meteo's model for the city's centre. It is what makes the sky, cloud, rain and
 * snow in the scene follow the real ones on a city's first day. A model is not an observation, so readings are marked
 * estimated. A city with a weather service of its own writes a feed with this same name in its folder, and that one
 * is used instead (Boston does, with the National Weather Service station at Logan).
 */
const OM = `https://api.open-meteo.com/v1/forecast?latitude=${CENTER.lat}&longitude=${CENTER.lon}&wind_speed_unit=ms&timeformat=unixtime&timezone=${encodeURIComponent(CITY.tz)}`;
type Wx = 'clear' | 'cloudy' | 'fog' | 'rain' | 'snow' | 'sleet' | 'thunder';

/** WMO weather code → the condition the scene draws. */
export function condition(code: number, cloud: number): Wx {
  if (code >= 95) return 'thunder';
  if ([56, 57, 66, 67].includes(code)) return 'sleet';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if ((code >= 51 && code <= 65) || (code >= 80 && code <= 82)) return 'rain';
  if (code === 45 || code === 48) return 'fog';
  return code >= 3 || cloud >= 0.6 ? 'cloudy' : 'clear';
}
export const WORDS: Record<Wx, string> = { clear: 'Clear', cloudy: 'Cloudy', fog: 'Fog', rain: 'Rain', snow: 'Snow', sleet: 'Sleet', thunder: 'Thunderstorm' };
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const r = (v: number | undefined, n = 1) => (v === undefined ? undefined : Math.round(v * 10 ** n) / 10 ** n);
const pct = (v: unknown) => (num(v) === undefined ? undefined : (v as number) / 100);

/** The model's weather now, with the time it is for. A city may use this and put right what it knows better (Phoenix does, for cloud). */
export async function modelWeather(ctx: Pick<AdapterContext, 'json'>) {
  const d = await ctx.json<any>(OM + '&current=temperature_2m,apparent_temperature,dew_point_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl,visibility,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,precipitation,rain,snowfall,snow_depth,weather_code,is_day');
  const c = d?.current, t = ts(c?.time); if (!c || !t) throw new Error('no current weather');
  // amounts are per reporting interval; the scene wants a rate
  const per = 3600 / (c.interval || 900), cloud = pct(c.cloud_cover) ?? 0, wx = condition(num(c.weather_code) ?? 0, cloud), sn = num(c.snowfall);
  const out = {
    tempC: r(num(c.temperature_2m)), feelsC: r(num(c.apparent_temperature)), dewC: r(num(c.dew_point_2m)), humidity: r(num(c.relative_humidity_2m), 0),
    windMps: r(num(c.wind_speed_10m)), windDir: r(num(c.wind_direction_10m), 0), gustMps: r(num(c.wind_gusts_10m)), pressureHpa: r(num(c.pressure_msl)), visibilityM: r(num(c.visibility), 0),
    cloud: r(cloud, 2), cloudLow: r(pct(c.cloud_cover_low), 2), cloudMid: r(pct(c.cloud_cover_mid), 2), cloudHigh: r(pct(c.cloud_cover_high), 2),
    precipMmH: r(num(c.precipitation) === undefined ? undefined : c.precipitation * per, 2), rainMmH: r(num(c.rain) === undefined ? undefined : c.rain * per, 2),
    snowMmH: r(sn === undefined ? undefined : sn * 10 * per, 2), snowDepthM: r(num(c.snow_depth), 3),
    text: WORDS[wx], isDay: c.is_day === 1, wx, sources: ['Open-Meteo current (model)'],
  };
  return { t, value: Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined && v !== null)) as typeof out };
}

export default defineAdapter({
  id: 'weather-now',
  intervalMs: 10 * 60e3,
  staleAfterMs: 60 * 60e3,
  async poll(ctx) { const m = await modelWeather(ctx); ctx.env('weather', m.value, m.t, 'estimated'); },
});
