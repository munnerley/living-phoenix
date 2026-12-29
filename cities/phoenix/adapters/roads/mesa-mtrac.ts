import { defineAdapter, plain, redact, ts } from '../../../../server/src/core/adapter.ts';
import type { CityEvent } from '../../../../shared/model.ts';
import { layerRows, shape, type Row } from './_arcgis.ts';

/**
 * Street work and closures now in force in Mesa, from the city's mTrac map. Its records also hold customers, contractors
 * and comments: those fields are never asked for. Only approved entries are shown, and not the notices that forbid work on
 * a street, which mark nothing on the ground.
 */
const ID = 'mesa-mtrac', BASE = 'https://gis.mesaaz.gov/s_mesaaz/rest/services/Transportation/mTrac/MapServer/';
const FIELDS = ['OBJECTID', 'Location', 'R_Type', 'Start_Date', 'End_Date', 'Description', 'R_Status', 'Direction'];
const KIND: Record<string, CityEvent['kind']> = { 'Complete Closure': 'road-closure', 'Special Event': 'traffic' };
const WHAT: Record<string, string> = { 'Complete Closure': 'road closed', 'Special Event': 'special event', 'Steel Plate': 'steel plate', 'Sidewalk Closure': 'sidewalk closed', 'Flagging Operation': 'flaggers directing traffic', 'Haul Route': 'haul route' };

export function mesaEvents(rows: { layer: number; row: Row }[], now = Date.now()): CityEvent[] {
  const out: CityEvent[] = [];
  for (const { layer, row: r } of rows) {
    const a = r.a, start = ts(a.Start_Date), end = ts(a.End_Date), where = plain(a.Location, 90), text = redact(plain(a.Description, 500)), type = String(a.R_Type ?? '');
    if (a.R_Status !== 'Approved' || !where || !start || !end || end < start || end < now || /moratorium/i.test(`${where} ${text}`)) continue;
    const dir = String(a.Direction ?? '').replace(/([a-z])([A-Z])/g, '$1 and $2').toLowerCase();
    out.push({
      id: `${ID}:${layer}:${a.OBJECTID}`, source: ID, kind: KIND[type] ?? 'construction', basis: 'scheduled', severity: type === 'Complete Closure' ? 1 : 0,
      title: `${where}: ${WHAT[type] ?? 'partly restricted'}`, ...(text ? { detail: text } : {}), lat: r.at[0], lon: r.at[1], place: 'Mesa', t: Math.min(start, now), start, end, expires: Math.min(end + 3600e3, now + 6 * 3600e3),
      props: { ...(dir && dir !== 'all' ? { direction: dir } : {}), ...shape(r) },
    });
  }
  return out;
}

export default defineAdapter({
  id: ID,
  intervalMs: 30 * 60e3,
  staleAfterMs: 4 * 3600e3,
  async poll(ctx) {
    // points, lines and areas in force now
    const all = await Promise.all([1, 2, 3].map(async (layer) => (await layerRows(ctx, BASE + layer, FIELDS, "R_Status='Approved'", 'OBJECTID')).map((row) => ({ layer, row }))));
    ctx.setEvents(mesaEvents(all.flat()));
  },
});
