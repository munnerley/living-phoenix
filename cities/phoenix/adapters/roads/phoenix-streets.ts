import { defineAdapter, localDate, localTime, plain, redact } from '../../../../server/src/core/adapter.ts';
import type { CityEvent } from '../../../../shared/model.ts';
import { layerRows, shape, type Row } from './_arcgis.ts';

/**
 * Street closures and lane restrictions the City of Phoenix has permitted. The city renews the list every hour. It says
 * what is allowed on the street, not what is there: every entry is shown as scheduled. Sidewalk and parking meter permits
 * are not asked for. The city gives no key to its short work codes ("BO, TR"), so they are passed on as written.
 */
const ID = 'phoenix-streets', BASE = 'https://maps.phoenix.gov/pub/rest/services/Public/TrafficRestrictions/MapServer/', DAY = 864e5;
const COMMON = ['StartTime', 'EndTime', 'RestrictionType', 'WorkType', 'ClosureType', 'LanesMaintained', 'TRACSPermit', 'StartDate', 'EndDate'];
/** The two layers spell the same fields differently. */
const POINT = ['CrossStreet1', 'CrossStreet2', ...COMMON.map((f) => (f === 'TRACSPermit' ? f : f.toLowerCase()))], LINE = ['OnStreet', 'FromStreet', 'ToStreet', ...COMMON];

/** "MCDOWELL RD" as it is written on a sign: McDowell Rd. */
export const street = (s: unknown) => plain(s, 60).toLowerCase().replace(/(^|[\s/-])([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/\bMc([a-z])/g, (_, a) => 'Mc' + a.toUpperCase());
/** "8:30AM" on a day; undefined when no time is given. */
function at(day: unknown, clock: unknown): number | undefined {
  const m = /^(\d{1,2}):(\d{2}) ?([AP])M$/i.exec(String(clock ?? '').trim()); if (!m || !/^\d{4}-\d{2}-\d{2}/.test(String(day))) return undefined;
  return localTime(`${String(day).slice(0, 10)} ${(+m[1] % 12) + (/p/i.test(m[3]) ? 12 : 0)}:${m[2]}`);
}

export function streetEvents(rows: Row[], now = Date.now()): CityEvent[] {
  const out = new Map<string, CityEvent>(), same = new Map<string, CityEvent>();
  for (const r of rows) {
    const a: Record<string, any> = Object.fromEntries(Object.entries(r.a).map(([k, v]) => [k.toLowerCase(), v])); if (a.restrictiontype !== 'Street') continue;
    const first = localTime(String(a.startdate ?? '')), last = localTime(String(a.enddate ?? '')); if (!first || !last || last < first) continue;
    const start = at(a.startdate, a.starttime) ?? first, close = at(a.enddate, a.endtime);
    // an end of 12:00AM means the end of that day, as does none at all
    const end = close && close > last && close > start ? close : last + DAY - 60e3; if (end < now) continue;
    const full = a.closuretype === 'Full', work = redact(plain(a.worktype, 120)), lanes = plain(a.lanesmaintained, 60), clock = [a.starttime, a.endtime].map((t) => plain(t, 10)), event = /\bevent\b|\bparade\b|\bmarathon\b/i.test(work);
    const on = street(a.onstreet ?? a.crossstreet1), [from, to] = [street(a.fromstreet), street(a.tostreet)], cross = street(a.crossstreet2); if (!on) continue;
    const where = cross ? `${on} & ${cross}` : on;
    const permit = plain(a.tracspermit, 30), title = `${where} ${full ? 'closed' : 'partly restricted'}${from && to ? ` from ${from} to ${to}` : ''}`;
    // two permits for the same work on the same street and days are one thing to a passer-by
    const twin = `${title}|${start}|${end}|${work}|${lanes}`, twinned = same.get(twin);
    if (twinned) { if (permit && !String(twinned.props.permit ?? '').split(', ').includes(permit)) twinned.props.permit = [twinned.props.permit, permit].filter(Boolean).join(', '); continue; }
    let id = `${ID}:${r.lines ? 'l' : 'p'}:${permit || `${where}:${from}:${a.startdate}`}`;
    // one permit can cover several streets
    for (let n = 2, base = id; out.has(id); n++) id = `${base}:${n}`;
    const ev: CityEvent = {
      id, source: ID, kind: full ? 'road-closure' : event ? 'traffic' : 'construction', basis: 'scheduled', severity: full ? 1 : 0,
      title, lat: r.at[0], lon: r.at[1], place: 'Phoenix', t: Math.min(start, now), start, end, expires: Math.min(end + 3600e3, now + 6 * 3600e3),
      props: { ...(work ? { work } : {}), ...(lanes ? { lanesKeptOpen: lanes } : {}), ...(clock[0] && clock[1] ? { hoursListed: clock.join(' to ') } : {}), ...(permit ? { permit } : {}), ...shape(r) },
    };
    out.set(id, ev); same.set(twin, ev);
  }
  return [...out.values()];
}

export default defineAdapter({
  id: ID,
  intervalMs: 30 * 60e3,
  staleAfterMs: 4 * 3600e3,
  async poll(ctx) {
    const now = Date.now(), where = (f: (s: string) => string) => `${f('RestrictionType')}='Street' AND ${f('EndDate')}>='${localDate(now)}' AND ${f('StartDate')}<='${localDate(now + 7 * DAY)}'`;
    const [p, l] = await Promise.all([layerRows(ctx, BASE + 0, POINT, where((s) => s.toLowerCase()), 'ESRI_OID'), layerRows(ctx, BASE + 1, LINE, where((s) => s), 'ESRI_OID')]);
    ctx.setEvents(streetEvents([...l, ...p], now));
  },
});
