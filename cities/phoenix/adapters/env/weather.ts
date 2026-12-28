import { defineAdapter, FT, ts, type AdapterContext } from '../../../../server/src/core/adapter.ts';
import { condition, modelWeather, WORDS } from '../../../../server/src/adapters/env/weather.ts';
import type { CloudCover } from '../../../../shared/cloud.ts';

/**
 * Phoenix's weather: the model that works anywhere, with the cloud put right. The model counts thin ice cloud as full cover (95% on a
 * morning when Sky Harbor saw "few"), so the cloud is taken from the hourly report of Sky Harbor, and what an airport's instrument
 * cannot see, above 12,000 feet, from the Weather Service's own hourly sky cover for downtown. Where the clouds are is not known:
 * these are amounts.
 */
const METAR = 'https://aviationweather.gov/api/data/metar?ids=KPHX&format=json';
/** The square of the Phoenix forecast office's grid that downtown is in (api.weather.gov/points/33.4484,-112.0740). */
const GRID = 'https://api.weather.gov/gridpoints/PSR/159,58';
const MIN = 60e3, OLD = 100 * MIN;
/** Eighths of the sky in a report's words, as the middle of what each word covers. */
const AMOUNT: Record<string, number> = { FEW: 0.19, SCT: 0.44, BKN: 0.75, OVC: 1, OVX: 1, VV: 1 };

export interface Report { t: number; low: number; mid: number; /** not given when the report cannot tell: "clear" there means below 12,000 feet */ high?: number }
/** The cloud in the newest report of the airport. Undefined when there is none, or it is too old. */
export function report(d: any, now: number): Report | undefined {
  const m = Array.isArray(d) ? d[0] : undefined, t = ts(m?.obsTime); if (!t || now - t > OLD || t - now > 10 * MIN) return undefined;
  const layers = (Array.isArray(m.clouds) ? m.clouds : []).filter((l: any) => l?.cover in AMOUNT).map((l: any) => ({ a: AMOUNT[l.cover], m: typeof l.base === 'number' ? l.base * FT : 0 }));
  if (!layers.length && !/^(CLR|SKC)$/.test(m.cover ?? '')) return undefined;
  const at = (lo: number, hi: number) => layers.filter((l: any) => l.m >= lo && l.m < hi).map((l: any) => l.a), high = at(6000, Infinity);
  return { t, low: Math.max(0, ...at(0, 2000)), mid: Math.max(0, ...at(2000, 6000)), high: high.length ? Math.max(...high) : m.cover === 'SKC' ? 0 : undefined };
}

type Hours = { validTime: string; value: number | null }[];
/** The Weather Service's sky cover for a moment, 0 to 1. Its times read "2026-12-28T17:00:00+00:00/PT3H". */
export function coverAt(hours: Hours, now: number): number | undefined {
  for (const h of hours) {
    const [from, len] = String(h.validTime).split('/'), t = Date.parse(from), p = /^P(?:(\d+)D)?(?:T(\d+)H)?$/.exec(len ?? ''); if (!p || !Number.isFinite(t) || typeof h.value !== 'number') continue;
    if (now >= t && now < t + (+(p[1] ?? 0) * 24 + +(p[2] ?? 0)) * 60 * MIN) return Math.min(1, Math.max(0, h.value / 100));
  }
  return undefined;
}

/** The airport's report first, the Weather Service for what it leaves open, and the model only where neither says anything. */
export function clouds(o: Report | undefined, nws: number | undefined, model: CloudCover): CloudCover {
  if (!o && nws === undefined) return model;
  const top = nws ?? 1, cloudLow = o?.low ?? Math.min(top, model.cloudLow ?? 0), cloudMid = o?.mid ?? Math.min(top, model.cloudMid ?? 0), deck = Math.max(cloudLow, cloudMid);
  const cloudHigh = o?.high ?? (nws === undefined ? model.cloudHigh ?? 0 : nws > deck ? nws : 0);
  return { cloud: Math.max(deck, cloudHigh), cloudLow, cloudMid, cloudHigh };
}

/** The airport's report. It holds for an hour, so the last one is used while the service does not answer. */
async function airport(ctx: AdapterContext): Promise<Report | undefined> {
  try { const o = report(await ctx.json(METAR), Date.now()); if (o) ctx.cacheSet('report', o, OLD); return o; }
  catch (e: any) { ctx.log('Sky Harbor report unavailable: ' + e.message.slice(0, 80)); const o = ctx.cacheGet<Report>('report'); return o && Date.now() - o.t <= OLD ? o : undefined; }
}

/** The forecast is large and changes a few times a day: asked for every half hour, and kept while the service does not answer. */
async function hours(ctx: AdapterContext): Promise<Hours> {
  const kept = ctx.cacheGet<{ at: number; list: Hours }>('sky-cover'); if (kept && Date.now() - kept.at < 30 * MIN) return kept.list;
  try {
    const list = (await ctx.json(GRID, { headers: { accept: 'application/geo+json' } }))?.properties?.skyCover?.values; if (!Array.isArray(list)) throw new Error('no sky cover in the forecast');
    const soon = list.slice(0, 60).map((h: any) => ({ validTime: h.validTime, value: h.value })); ctx.cacheSet('sky-cover', { at: Date.now(), list: soon }, 12 * 60 * MIN); return soon;
  } catch (e: any) { ctx.log('sky cover unavailable: ' + e.message.slice(0, 80)); return kept?.list ?? []; }
}

export default defineAdapter({
  id: 'weather-now',
  intervalMs: 10 * MIN,
  staleAfterMs: 60 * MIN,
  async poll(ctx) {
    const [m, o, list] = await Promise.all([modelWeather(ctx), airport(ctx), hours(ctx)]);
    const nws = coverAt(list, Date.now()), c = clouds(o, nws, m.value), dry = m.value.wx === 'clear' || m.value.wx === 'cloudy', wx = dry ? condition(0, c.cloud ?? 0) : m.value.wx;
    ctx.env('weather', { ...m.value, ...c, wx, text: WORDS[wx], sources: [...m.value.sources, o && 'Sky Harbor report (cloud)', nws !== undefined && 'National Weather Service sky cover (high cloud)'].filter(Boolean) }, m.t, 'estimated');
  },
});
