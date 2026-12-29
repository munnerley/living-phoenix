import { defineAdapter, localDate, localTime, plain } from '../../../../server/src/core/adapter.ts';
import { inBounds, type CityEvent } from '../../../../shared/model.ts';

/**
 * Crashes on Tempe's streets that the police wrote a report on: the last 90 days for which the city has published them, which end
 * months ago. The city's table also gives each driver's age, gender, violations, and alcohol and drug use: none of that is asked
 * for. The place is rounded to about a hundred metres and the time to the hour, so that a marker does not point at one person's day.
 */
const ID = 'tempe-crashes', DAY = 864e5, SPAN = 90 * DAY;
const LAYER = 'https://services.arcgis.com/lQySeXwbBg53XWDi/arcgis/rest/services/CrashDataReportforGISstory/FeatureServer/0/query?';
export const FIELDS = ['Incidentid', 'DateTime', 'StreetName', 'CrossStreet', 'Injuryseverity', 'Collisionmanner', 'Lightcondition', 'Unittype_One', 'Unittype_Two'];
/** The table's clock runs on Phoenix time but is stored as if it were UTC. */
const real = (t: number) => localTime(new Date(t).toISOString().slice(0, 19))!;
const near = (v: number) => Math.round(v * 1000) / 1000;

export function crashEvents(d: any, now = Date.now()): CityEvent[] {
  if (!Array.isArray(d?.features)) throw new Error('unexpected answer' + (d?.error?.message ? ': ' + String(d.error.message).slice(0, 100) : ''));
  const out = new Map<string, CityEvent>();
  for (const { attributes: a, geometry: g } of d.features) {
    if (!a?.Incidentid || !a.DateTime || !inBounds(g?.y, g?.x)) continue; const t = Math.floor(real(a.DateTime) / 3600e3) * 3600e3; if (now - t < DAY) continue;
    const who = `${a.Unittype_One} ${a.Unittype_Two}`, on = plain(a.StreetName, 50), cross = plain(a.CrossStreet, 50), how = plain(a.Collisionmanner, 60).replace(/ \d+$/, ''), hurt = plain(a.Injuryseverity, 40);
    out.set(`${ID}:${a.Incidentid}`, {
      id: `${ID}:${a.Incidentid}`, kind: 'crash', source: ID, basis: 'historical', severity: 0, title: `${/Pedestrian/.test(who) ? 'Crash involving a pedestrian' : /cyclist/i.test(who) ? 'Crash involving a cyclist' : 'Vehicle crash'}, ${on}${cross ? ` near ${cross}` : ''}`,
      lat: near(g.y), lon: near(g.x), place: 'Tempe', t, start: t, expires: now + 4 * DAY, url: 'https://data.tempe.gov/',
      props: { approx: true, ...(how && !/^(other|unknown)$/i.test(how) ? { collision: how } : {}), ...(hurt && hurt !== 'Unknown' ? { injuries: hurt === 'No Injury' ? 'None reported' : 'Reported' } : {}), ...(a.Lightcondition && !/unknown/i.test(a.Lightcondition) ? { light: plain(a.Lightcondition, 30) } : {}) },
    });
  }
  return [...out.values()];
}

export default defineAdapter({
  id: ID,
  intervalMs: 24 * 3600e3,
  staleAfterMs: 4 * DAY,
  async poll(ctx) {
    const ask = (q: Record<string, string>) => ctx.json(LAYER + new URLSearchParams({ outFields: 'DateTime', orderByFields: 'DateTime DESC', outSR: '4326', f: 'json', ...q }));
    const last = (await ask({ where: '1=1', resultRecordCount: '1', returnGeometry: 'false' })).features?.[0]?.attributes?.DateTime; if (!last) throw new Error('no crashes returned');
    ctx.setEvents(crashEvents(await ask({ where: `DateTime>=DATE '${localDate(last - SPAN)}'`, outFields: FIELDS.join(), resultRecordCount: '1500' })));
  },
});
