import { readFileSync } from 'node:fs';
import { defineAdapter, localTime, plain } from '../../../../server/src/core/adapter.ts';
import type { CityEvent, EventKind } from '../../../../shared/model.ts';
import { matchVenue, norm } from './_venues.ts';

/**
 * What Arizona State University's public calendar says is on in the Valley: performances, exhibitions, talks, home games.
 * Only events meant for the community are kept, and none that is only online. The feed also carries contact names, telephone
 * numbers, e-mail addresses and descriptions: none of them is read. A place is given by the name of the building and never by
 * the address in the feed, which for games away from home can be the wrong city.
 */
const ID = 'asu-events', H = 3600e3, DAY = 24 * H, MONTHS = 'janfebmaraprmayjunjulaugsepoctnovdec';

/** "Dec 29 2026 - 9:00am", which is Phoenix time. (The feed's other form of it ends in Z, as if it were UTC.) */
export function when(s: unknown): number | undefined {
  const m = /^([A-Z][a-z]{2})[a-z]* (\d{1,2}),? (\d{4})(?: - (\d{1,2}):(\d{2}) ?([ap])m)?$/i.exec(String(s ?? '').trim()), i = m ? MONTHS.indexOf(m[1].toLowerCase()) : -1; if (!m || i < 0 || i % 3) return undefined;
  const two = (n: number) => String(n).padStart(2, '0'); return localTime(`${m[3]}-${two(i / 3 + 1)}-${two(+m[2])} ${two((+(m[4] ?? 12) % 12) + (/p/i.test(m[6] ?? '') ? 12 : 0))}:${m[5] ?? '00'}`);
}

const MUSIC = /\b(concert|recital|symphony|orchestra|philharmonic|band|choir|chorale|jazz|quartet|ensemble|piano|organ|opera)\b/i;
export function kindOf(types: string[], title: string): EventKind {
  const has = (...l: string[]) => l.some((x) => types.includes(x));
  if (has('Sports', 'Game', 'Gameday', 'Athletic')) return 'sports';
  if (has('Film')) return 'film';
  if (has('Concert') || (has('Performance', 'Guest artist') && MUSIC.test(title))) return 'concert';
  if (has('Performance', 'Play')) return 'theater';
  if (has('Exhibition', 'Exhibit')) return 'museum';
  if (has('Lecture', 'Seminar', 'Panel', 'Symposium', 'Colloquium', 'Reading', 'Presentation', 'Conference')) return 'lecture';
  return 'university';
}

/** This map's own building models on ASU's campuses, by name: where an event is that is not at one of the known venues. */
export interface Building { name: string; at: number[] }
/** Names the calendar uses for buildings that the models call something else. SkySong is a point in OpenStreetMap. */
const ALSO: [string, string | number[]][] = [['skysong', [33.46369, -111.92405]], ['mirabella', 'ASU at Mirabella'], ['life sciences c wing', 'Life Sciences Center C']];
const SHARED = new Set(['student union', 'administration', 'classroom building', 'quad 1', 'quad 2', 'quad 3', 'quad 4', 'the annex', 'central plant', 'bookstore']);
export function buildings(list: Building[]): [string, Building][] {
  const tempe = ([lat, lon]: number[]) => lat > 33.408 && lat < 33.4285 && lon > -111.942 && lon < -111.9205;
  const also = ALSO.flatMap(([n, to]): [string, Building][] => { const b = typeof to === 'string' ? list.find((x) => x.name === to) : { name: 'ASU SkySong', at: to }; return b ? [[n, b]] : []; });
  return [...also, ...list.filter((b) => /^ASU /.test(b.name) || tempe(b.at)).map((b): [string, Building] => [norm(b.name.replace(/^ASU( (Downtown|Polytechnic|West Valley):)? /, '').replace(/,.*/, '').replace(/^Lattie F\. /, '')), b]).filter(([n]) => n.length > 7 && !SHARED.has(n))].sort((a, b) => b[0].length - a[0].length);
}
const spot = (text: string, all: [string, Building][]) => { const t = ` ${norm(text)} `; return all.find(([n]) => t.includes(` ${n} `))?.[1]; };

export function asuEvents(d: any, known: [string, Building][], now = Date.now()): CityEvent[] {
  if (!Array.isArray(d?.nodes)) throw new Error('unexpected answer');
  const out: CityEvent[] = [], seen = new Set<string>();
  const rows = d.nodes.map((x: any) => x?.node ?? {}).map((n: any) => ({ n, start: when(n.start_date), end: when(n.end_date) })).filter((r: any) => r.start).sort((a: any, b: any) => a.start - b.start);
  for (const { n, start, end } of rows) {
    const title = plain(n.title, 140), last = end && end >= start ? end : start + 2 * H, campus = String(n.campus ?? ''), where = plain(n.locations, 120); if (!title || !n.nid || last < now || start > now + 60 * DAY) continue;
    if (!/For the community/.test(n.audiences ?? '') && !/Open to the public/.test(n.event_topics ?? '')) continue;
    if (/^online event$/i.test(campus) || /^(zoom|online|virtual)\b/i.test(where) || /California|Los Angeles/.test(campus) || (n.venue_state && !/^(az|arizona)\b/i.test(String(n.venue_state).trim())) || /\b(cancell?ed|postponed)\b/i.test(title)) continue;
    const kind = kindOf(String(n.event_types ?? '').split(',').map((s) => s.trim()), title), venue = matchVenue(where), b = venue ? undefined : spot(where, known);
    // a game elsewhere is not the Valley's; the feed can give a Tempe address for one, so the arena has to be one of ours
    if (kind === 'sports' && (!venue || /\bArizona State at\b/i.test(title))) continue;
    if (!venue && !b && !/campus|skysong/i.test(campus.replace(/off campus/i, ''))) continue;
    // an exhibition is listed once for every day it is open, and some games twice: the next is enough
    const once = kind === 'sports' ? `${start}|${venue!.key}` : kind === 'museum' ? `${norm(title)}|${norm(where)}` : `${norm(title)}|${start}`; if (seen.has(once)) continue; seen.add(once);
    const url = /^https:\/\/asuevents\.asu\.edu\//.test(n.alias ?? '') ? n.alias : undefined, price = plain(n.asu_events_price_desc || n.field_cost_value, 60), room = venue && /room|suite|club|gallery|\d/i.test(where) && !norm(venue.name).includes(norm(where)) ? where : undefined;
    out.push({
      id: `${ID}:${n.nid}:${new Date(start).toISOString().slice(0, 13)}`, kind, source: ID, basis: 'scheduled', severity: 0, title, ...(venue ? { lat: venue.lat, lon: venue.lon } : b ? { lat: b.at[0], lon: b.at[1] } : {}), place: venue?.name ?? (where || plain(campus, 60)),
      t: Math.min(now, start), start, end: last, url, expires: last + H, props: { ...(venue ? { venue: venue.key } : {}), ...(room ? { room } : {}), ...(price ? { price } : {}), host: 'Arizona State University', ...(n.sda_all_day === 'Yes' ? { allDay: true } : {}) },
    });
  }
  return out;
}

let known: [string, Building][] | undefined;
export default defineAdapter({
  id: ID,
  intervalMs: 3 * H,
  staleAfterMs: DAY,
  async poll(ctx) {
    known ??= buildings(JSON.parse(readFileSync(new URL('../../landmarks.json', import.meta.url), 'utf8')));
    ctx.setEvents(asuEvents(await ctx.json('https://asuevents.asu.edu/feed-json', { timeoutMs: 30e3 }), known));
  },
});
