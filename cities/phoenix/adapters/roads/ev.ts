import { defineAdapter, localTime, plain, ts } from '../../../../server/src/core/adapter.ts';
import { inBounds, type Entity } from '../../../../shared/model.ts';

/**
 * Public charging stations for electric cars, from the US Department of Energy's list. It tells where they are and what they
 * have, not whether one is free. The list is asked for once a day: the shared key, used where a copy has none of its own,
 * allows only a few dozen requests.
 */
const ID = 'afdc-ev', DAY = 864e5, URL_ = 'https://developer.nlr.gov/api/alt-fuel-stations/v1/nearest.json?fuel_type=ELEC&status=E&access=public&latitude=33.51&longitude=-112.06&radius=50&limit=all';
const words = (s: string) => (/[a-z]/.test(s) ? s : s.toLowerCase().replace(/(^|[\s/&-])([a-z])/g, (_, a, b) => a + b.toUpperCase()));

export function chargers(d: any, now = Date.now()): Entity[] {
  if (!Array.isArray(d?.fuel_stations)) throw new Error('unexpected answer');
  const out: Entity[] = [];
  for (const s of d.fuel_stations) {
    const fast = s?.ev_dc_fast_num || 0, level2 = s?.ev_level2_evse_num || 0; if (!s?.id || !inBounds(s.latitude, s.longitude)) continue;
    const kw = Math.max(0, ...(s.ev_charging_units ?? []).flatMap((u: any) => Object.values(u?.connectors ?? {}).map((c: any) => c?.power_kw ?? 0)));
    const t = (s.date_last_confirmed ? localTime(s.date_last_confirmed + ' 00:00') : undefined) ?? ts(s.updated_at); if (!t) continue;
    out.push({
      id: `${ID}:${s.id}`, kind: 'ev', source: ID, basis: 'observed', label: words(plain(s.station_name, 60)) || 'Charging station', lat: s.latitude, lon: s.longitude, t: Math.min(t, now), // a date with no time can be tomorrow's here
      props: {
        ...(s.ev_network && s.ev_network !== 'Non-Networked' ? { network: plain(s.ev_network, 40) } : {}), ...(fast ? { fastChargers: fast } : {}), ...(level2 ? { level2Chargers: level2 } : {}), ...(kw ? { power: `up to ${kw} kW` } : {}),
        ...(s.ev_connector_types?.length ? { plugs: s.ev_connector_types.map((p: string) => ({ J1772COMBO: 'CCS', TESLA: 'NACS' })[p] ?? p).join(', ') } : {}), ...(s.access_days_time ? { hours: plain(s.access_days_time, 60) } : {}),
      },
    });
  }
  return out;
}

export default defineAdapter({
  id: ID,
  intervalMs: 6 * 3600e3,
  optional: ['NREL_API_KEY'],
  staleAfterMs: 3 * DAY,
  async poll(ctx) {
    const kept = ctx.cacheGet<Entity[]>('list'); if (kept) return ctx.setEntities(kept);
    const list = chargers(await ctx.json(URL_, { headers: { 'x-api-key': ctx.secret('NREL_API_KEY') ?? 'DEMO_KEY' }, timeoutMs: 60e3 })); if (!list.length) throw new Error('no stations returned');
    ctx.cacheSet('list', list, DAY); ctx.setEntities(list);
  },
});
