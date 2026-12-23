import { defineAdapter, ts, FT } from '../../../../server/src/core/adapter.ts';
import { readings } from '../../../../server/src/adapters/env/_readings.ts';

/**
 * The Salt River below Tempe Town Lake, from the USGS gauge at Priest Drive. The bed is dry or nearly so for most of the
 * year; it runs when the dams upstream release water or a storm fills the washes.
 */
const SITE = 'USGS-09512165', AT = { lat: 33.43411, lon: -111.96133 };
const URL = `https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items?f=json&monitoring_location_id=${SITE}&limit=50`;

export default defineAdapter({
  id: 'salt-river',
  intervalMs: 15 * 60e3,
  staleAfterMs: 3 * 3600e3,
  optional: ['USGS_API_KEY'],
  async poll(ctx) {
    const key = ctx.secret('USGS_API_KEY'), d = await ctx.json<{ features?: any[] }>(URL, { timeoutMs: 45000, headers: key ? { 'x-api-key': key } : {} });
    // the service also returns series that ended years ago
    const latest = (code: string) => (d.features ?? []).map((f) => f.properties).filter((p) => p.parameter_code === code && p.value != null && p.value !== '').map((p) => ({ t: ts(p.time) ?? 0, v: +p.value }))
      .filter((x) => Number.isFinite(x.v) && x.v > -9000 && Date.now() - x.t < 12 * 3600e3).sort((a, b) => b.t - a.t)[0];
    const flow = latest('00060'), stage = latest('00065'); if (!flow && !stage) throw new Error('no current reading from the Salt River gauge');
    ctx.setEntities([{
      id: `salt-river:${SITE}`, kind: 'gauge', source: 'salt-river', basis: 'observed', label: 'Salt River at Priest Drive', ...AT, t: Math.max(flow?.t ?? 0, stage?.t ?? 0),
      props: { readings: readings([['Flow', flow && flow.v * 0.0283168, 'm³/s'], ['Gauge height', stage && stage.v * FT, 'm']]), url: `https://waterdata.usgs.gov/monitoring-location/${SITE}/` },
    }]);
  },
});
