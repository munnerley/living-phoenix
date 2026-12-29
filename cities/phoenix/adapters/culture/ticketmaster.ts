import { defineAdapter, plain, ts } from '../../../../server/src/core/adapter.ts';
import { inBounds, type CityEvent, type EventKind } from '../../../../shared/model.ts';
import { CITY } from '../../../../shared/city.ts';
import { matchVenue } from './_venues.ts';

/**
 * Who is playing at the Valley's stages in the next 30 days, from Ticketmaster's Discovery API. It needs a free key, which
 * allows 5,000 calls a day: this makes at most five an hour. Only shows at a venue this map knows are kept. Ticketmaster's
 * terms ask that nothing is kept for long, so a listing goes when it is over or no longer in the answer.
 */
const ID = 'ticketmaster', H = 3600e3, DAY = 24 * H, PAGES = 5;
const KIND: Record<string, EventKind> = { Music: 'concert', 'Arts & Theatre': 'theater', Sports: 'sports', Film: 'film' };
/** what is sold beside a show, and is none */
const EXTRA = /\b(parking|suite|vip (package|upgrade|club)|upgrade|premium seating|club access|fast lane|gift card|season tickets?|deposit)\b/i;

export function shows(list: any[], now = Date.now()): CityEvent[] {
  const out = new Map<string, CityEvent>();
  for (const e of list) {
    const place = e?._embedded?.venues?.[0], v = matchVenue(String(place?.name ?? '')), d = e?.dates ?? {}, title = plain(e?.name, 140), kind = KIND[e?.classifications?.[0]?.segment?.name] ?? 'community';
    // a show whose hour is not set yet has only its day; the first moment of it, where the venue is
    const open = !d.start?.dateTime || d.start.timeTBA || d.start.noSpecificTime, start = open ? ts(d.start?.localDate ? `${d.start.localDate}T00:00:00-07:00` : undefined) : ts(d.start.dateTime);
    if (!v || !title || !e.id || !start || d.start?.dateTBD || d.start?.dateTBA || EXTRA.test(title) || /cancel|postpone/i.test(d.status?.code ?? '') || !inBounds(v.lat, v.lon)) continue;
    const over = start + (open ? DAY : 3 * H); if (over < now || start > now + 31 * DAY) continue;
    const acts = [...new Set(((e._embedded.attractions ?? []) as any[]).map((a) => plain(a?.name, 80)).filter(Boolean))].slice(0, 6), key = `${v.key}|${start}|${(acts[0] ?? title).toLowerCase()}`; if (out.has(key)) continue;
    const kindOf = plain(e.classifications?.[0]?.genre?.name, 40);
    out.set(key, { id: `${ID}:${e.id}`, kind, source: ID, basis: 'scheduled', severity: 0, title, lat: v.lat, lon: v.lon, place: v.name, t: Math.min(now, start), start, expires: over, url: /^https:\/\/([\w-]+\.)*(ticketmaster|ticketweb|livenation)\.com\//.test(e.url ?? '') ? e.url : undefined,
      props: { venue: v.key, ...(acts.length ? { acts } : {}), ...(kindOf && kindOf !== 'Undefined' ? { genre: kindOf } : {}), ...(open ? { allDay: true } : {}) } });
  }
  return [...out.values()].sort((a, b) => a.start! - b.start!);
}

export default defineAdapter({
  id: ID, intervalMs: H, staleAfterMs: 6 * H, requires: ['TICKETMASTER_API_KEY'],
  async poll(ctx) {
    const now = Date.now(), iso = (t: number) => new Date(t).toISOString().slice(0, 19) + 'Z', all: any[] = [];
    for (let page = 0; page < PAGES; page++) {
      const q = new URLSearchParams({ apikey: ctx.secret('TICKETMASTER_API_KEY')!, latlong: `${CITY.center.lat},${CITY.center.lon}`, radius: '40', unit: 'miles', size: '200', page: String(page), sort: 'date,asc', startDateTime: iso(now - 4 * H), endDateTime: iso(now + 30 * DAY) });
      const d = await ctx.json<any>(`https://app.ticketmaster.com/discovery/v2/events.json?${q}`); if (!d?.page) throw new Error('unexpected answer');
      all.push(...(d._embedded?.events ?? [])); if (!(d.page.totalPages > page + 1)) break;
    }
    ctx.setEvents(shows(all, now));
  },
});
