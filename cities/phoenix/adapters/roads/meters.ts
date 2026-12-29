import { defineAdapter, plain } from '../../../../server/src/core/adapter.ts';
import type { Entity } from '../../../../shared/model.ts';
import { layerRows, type Row } from './_arcgis.ts';
import { street } from './phoenix-streets.ts';

/** Phoenix's parking meters, one marker for each side of a block. The city lists where they are and what they charge, not which are free. */
const ID = 'phoenix-meters', LAYER = 'https://maps.phoenix.gov/pub/rest/services/Public/STR_ParkMtrs/MapServer/0';
const FIELDS = ['RateTimeLimits', 'Status', 'HC_METER', 'BIKERACK', 'MOTORCYCLE_METER', 'StreetAddress'];

export function meterBlocks(rows: Row[], now = Date.now()): Entity[] {
  const by = new Map<string, { name: string; at: [number, number][]; rates: Map<string, number>; accessible: number; loading: number }>();
  for (const { a, at } of rows) {
    const m = /^(\d+) +(.{3,})$/.exec(plain(a.StreetAddress, 60)); if (a.Status !== 'Active' || a.BIKERACK === 'Y' || !m) continue;
    const no = +m[1], block = Math.floor(no / 100) * 100, on = street(m[2]), key = `${block}-${no % 2 ? 'odd' : 'even'}-${on.toLowerCase().replace(/\W+/g, '-')}`;
    const g = by.get(key) ?? by.set(key, { name: `${block || 'Unit'} block of ${on}`, at: [], rates: new Map(), accessible: 0, loading: 0 }).get(key)!;
    // a group code stands before some of the rates
    const rate = plain(a.RateTimeLimits, 100).replace(/^(MK\d+|ASU) (?=\$)/, ''); g.at.push(at); if (a.HC_METER === 'Y') g.accessible++;
    if (/^loading/i.test(rate)) g.loading++; else if (rate) g.rates.set(rate, (g.rates.get(rate) ?? 0) + 1);
  }
  return [...by].map(([key, g]): Entity => {
    const rates = [...g.rates].sort((a, b) => b[1] - a[1]).map(([r]) => r), mean = (i: 0 | 1) => +(g.at.reduce((s, p) => s + p[i], 0) / g.at.length).toFixed(6);
    return { id: `${ID}:${key}`, kind: 'parking', source: ID, basis: 'observed', label: `Parking meters, ${g.name}`, lat: mean(0), lon: mean(1), t: now, props: { meters: g.at.length, ...(rates[0] ? { rate: rates[0] } : {}), ...(rates.length > 1 ? { alsoHere: rates.slice(1, 3).join('; ') } : {}), ...(g.accessible ? { accessible: g.accessible } : {}), ...(g.loading ? { loadingZones: g.loading } : {}) } };
  });
}

export default defineAdapter({
  id: ID,
  intervalMs: 24 * 3600e3,
  staleAfterMs: 4 * 864e5,
  async poll(ctx) { const l = meterBlocks(await layerRows(ctx, LAYER, FIELDS, "Status='Active'", 'OBJECTID')); if (!l.length) throw new Error('no meters returned'); ctx.setEntities(l); },
});
