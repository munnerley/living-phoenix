import { defineAdapter, localTime, plain, type AdapterContext } from '../../../../server/src/core/adapter.ts';
import type { CityEvent } from '../../../../shared/model.ts';
import { layerRows, type Row } from '../roads/_arcgis.ts';
import { street } from '../roads/phoenix-streets.ts';

/**
 * Fires, smoke and spills the Phoenix Fire Department was sent to in the last week. The city publishes each day's calls the next
 * morning, with the address already cut to its block; nothing is shown here before a day has passed. Medical calls are most of the
 * list and are never asked for. Alarms that rang, rescues, false calls and drills are left out too. A call is placed at the middle of
 * its block or at its corner, found in the city's own street map, and is not shown when it cannot be found there.
 */
const ID = 'phoenix-fire-calls', DAY = 864e5, SPAN = 7 * DAY, CKAN = 'https://www.phoenixopendata.com/api/3/action/';
const STREETS = 'https://maps.phoenix.gov/pub/rest/services/Public/';
const FIELDS = 'INCIDENT,REPORTED,INCIDENT_ADDRESS,NATURE_TEXT,CATEGORY', KINDS = ['FIRE', 'SPECIAL OPS'];
const SHOWN = /\b(fire|smoke|burning|gas leak|fuel spill|hazardous)\b/i, NOT = /reported out|rescue|drill|false|service|alarm indication|^alert\b/i;

export interface Call { id: string; t: number; what: string; address: string }
/** "12/27/2026 11:59:47 PM" */
const clock = (s: unknown) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):\d{2} ([AP])M$/.exec(String(s ?? '').trim()); return m ? localTime(`${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')} ${(+m[4] % 12) + (m[6] === 'P' ? 12 : 0)}:${m[5]}`) : undefined; };
export function calls(rows: any[], now = Date.now()): Call[] {
  const out: Call[] = [];
  for (const r of rows) {
    const t = clock(r?.REPORTED), what = plain(r?.NATURE_TEXT, 60).replace(/ with medical$/i, ''), address = plain(r?.INCIDENT_ADDRESS, 80).toUpperCase(); if (!t || now - t < DAY || now - t > SPAN + DAY || !r.INCIDENT || !KINDS.includes(r.CATEGORY) || !SHOWN.test(what) || NOT.test(what)) continue;
    out.push({ id: plain(r.INCIDENT, 20), t, what: what[0].toUpperCase() + what.slice(1).toLowerCase(), address });
  }
  return out;
}

/** The dispatchers' street endings, and the street map's. */
const END: Record<string, string> = { AV: 'AVE', ST: 'ST', RD: 'RD', DR: 'DR', LN: 'LN', BL: 'BLVD', PL: 'PL', AC: 'AC', WY: 'WAY', PW: 'PKWY', TL: 'TRL', HW: 'HWY', TE: 'TER', GL: 'GLN', CI: 'CIR', LP: 'LOOP', CT: 'CT', PS: 'PASS' };
const road = (s: string) => { const m = /^([NSEW]) ([A-Z0-9' ]+)$/.exec(s.trim()); if (!m) return undefined; const w = m[2].trim().split(/ +/), end = w.length > 1 ? END[w[w.length - 1]] : undefined; return { dir: m[1], name: (end ? w.slice(0, -1) : w).join(' '), end }; };
type Road = NonNullable<ReturnType<typeof road>>;
export type Spot = { block: number; on: Road } | { a: Road; b: Road };
/** "42XX N 27TH AV" is a block, "N 23RD AV/W THUNDERBIRD RD" a corner. Ramps and mileposts are neither. */
export function parse(address: string): Spot | undefined {
  const m = /^(\d*)XX ([^/]+)$/.exec(address), on = m && road(m[2]); if (m) return on ? { block: +(m[1] || 0) * 100, on } : undefined;
  const [p, q, more] = address.split('/'), a = road(p), b = q ? road(q) : undefined; return a && b && !more ? { a, b } : undefined;
}
const full = (r: Road) => (r.end ? `${r.name} ${r.end}` : r.name), sql = (s: string) => `'${s.replace(/'/g, "''")}'`;
export const say = (s: Spot) => { const n = (r: Road) => `${r.dir} ${street(full(r))}`; return 'on' in s ? `${s.block || 'unit'} block of ${n(s.on)}` : `${n(s.a)} & ${n(s.b)}`; };

const over = (s: { block: number }, a: any) => [['LTFROMADD', 'LTTOADD'], ['RTFROMADD', 'RTTOADD']].some(([f, t]) => a[f] != null && a[t] != null && a[t] > 0 && Math.min(a[f], a[t]) <= s.block + 99 && Math.max(a[f], a[t]) >= s.block);
const same = (r: Road, a: any) => a.STREETPRE === r.dir && a.STREETNAME === r.name && (!r.end || a.STREETTYPE === r.end);
/** The middle one of the pieces of street that carry the block's numbers. */
export function placeBlock(s: Extract<Spot, { on: Road }>, rows: Row[]): [number, number] | undefined { const l = rows.filter((r) => same(s.on, r.a) && over(s, r.a)).sort((x, y) => (x.a.LTFROMADD ?? 0) - (y.a.LTFROMADD ?? 0)); return l[l.length >> 1]?.at; }
export function placeCorner(s: Extract<Spot, { a: Road }>, rows: Row[]): [number, number] | undefined { const k = [s.a, s.b].map((r) => `${r.dir} ${full(r)}`); return rows.find(({ a }) => { const h = [`${a.DIR1} ${a.STREET1}`, `${a.DIR2} ${a.STREET2}`]; return k.every((x) => h.includes(x)); })?.at; }

/** Where each address is, asked for a dozen at a time and remembered. */
async function locate(ctx: Pick<AdapterContext, 'json' | 'cacheGet' | 'cacheSet'>, list: string[]): Promise<Map<string, [number, number]>> {
  const out = new Map<string, [number, number]>(), ask: { address: string; s: Spot }[] = [];
  for (const address of new Set(list)) { const s = parse(address), hit = ctx.cacheGet<[number, number] | []>('at:' + address); if (hit) { if (hit.length) out.set(address, hit as [number, number]); } else if (s) ask.push({ address, s }); }
  for (const block of [true, false]) {
    const l = ask.filter((x) => 'on' in x.s === block);
    for (let i = 0; i < l.length; i += 12) {
      const part = l.slice(i, i + 12), where = part.map(({ s }) => ('on' in s ? `(STREETPRE=${sql(s.on.dir)} AND STREETNAME=${sql(s.on.name)} AND ((LTFROMADD<=${s.block + 99} AND LTTOADD>=${s.block}) OR (RTFROMADD<=${s.block + 99} AND RTTOADD>=${s.block})))` : [[s.a, s.b], [s.b, s.a]].map(([p, q]) => `(DIR1=${sql(p.dir)} AND STREET1=${sql(full(p))} AND DIR2=${sql(q.dir)} AND STREET2=${sql(full(q))})`).join(' OR '))).join(' OR ');
      const rows = await layerRows(ctx, STREETS + (block ? 'STR_StreetCenterline' : 'STR_StreetIntersections') + '/MapServer/0', block ? ['STREETPRE', 'STREETNAME', 'STREETTYPE', 'LTFROMADD', 'LTTOADD', 'RTFROMADD', 'RTTOADD'] : ['DIR1', 'STREET1', 'DIR2', 'STREET2'], where, 'OBJECTID');
      for (const { address, s } of part) { const at = 'on' in s ? placeBlock(s, rows) : placeCorner(s, rows); ctx.cacheSet('at:' + address, at ?? [], (at ? 180 : 14) * DAY); if (at) out.set(address, at); }
    }
  }
  return out;
}

export function fireEvents(list: Call[], at: Map<string, [number, number]>, now = Date.now()): CityEvent[] {
  return list.flatMap((c): CityEvent[] => {
    const p = at.get(c.address), s = parse(c.address); if (!p || !s) return [];
    return [{ id: `${ID}:${c.id}`, kind: 'fire-report', source: ID, basis: 'historical', severity: 0, title: `${c.what}, ${say(s)}`, lat: p[0], lon: p[1], place: 'Phoenix', t: c.t, start: c.t, expires: now + 4 * DAY, url: 'https://www.phoenixopendata.com/dataset/calls-for-service-fire', props: { approx: true } }];
  });
}

export default defineAdapter({
  id: ID,
  intervalMs: 6 * 3600e3,
  staleAfterMs: 3 * DAY,
  async poll(ctx) {
    const now = Date.now(), files = ((await ctx.json(CKAN + 'package_show?id=calls-for-service-fire')).result?.resources ?? []).map((r: any) => ({ id: String(r.id), year: +(/\b(20\d\d)\b/.exec(r.name ?? '')?.[1] ?? 0) })).filter((r: any) => r.year && /^[\w-]+$/.test(r.id)).sort((a: any, b: any) => b.year - a.year); if (!files.length) throw new Error('no list of calls found');
    // there is one file a year: early in January the week reaches back into the last one
    const rows: any[] = [];
    for (const f of files.slice(0, 2)) {
      const d = await ctx.json(`${CKAN}datastore_search?${new URLSearchParams({ resource_id: f.id, fields: FIELDS, filters: JSON.stringify({ CATEGORY: KINDS }), sort: '_id desc', limit: '1500' })}`), l = d?.result?.records; if (!Array.isArray(l)) throw new Error('unexpected answer'); rows.push(...l);
      const first = l.length ? clock(l[l.length - 1].REPORTED) : undefined; if (first && first < now - SPAN - DAY) break;
    }
    const list = calls(rows, now), at = await locate(ctx, list.map((c) => c.address)), ev = fireEvents(list, at, now); if (list.length > ev.length) ctx.log(`${list.length - ev.length} of ${list.length} calls not placed`);
    if (list.length && !ev.length) throw new Error('no call could be placed'); ctx.setEvents(ev);
  },
});
