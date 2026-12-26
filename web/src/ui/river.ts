import type { Entity } from '../../../shared/model.ts';
import { CITY } from '../../../shared/city.ts';
import { asOf, before, dayAgo, isStale, trend, TREND_HOURS, type Flow } from '../../../shared/river.ts';
import { HM, LOCALE, METRIC, speed, temp } from '../../../shared/units.ts';
import type { AccessInfo, Landmark } from '../../../shared/landmark.ts';
import { ago, dayKey, fDay, fTime, h, safeUrl } from './dom.ts';

/** What the card of a river gauge or a river access point needs from the page around it. */
export interface RiverCard {
  now: number; entity(id: string): Entity | undefined;
  weather: { t: number; at: Record<string, { tempC: number; windMps: number; windDir: number }> } | null;
  color(gauge: string): string; compass(deg: number): string; row(k: string, v: unknown): Node | null; prov(source: string, t: number, basis: string): Node; select(id: string): void; go(e: Entity): void;
}

/** Flow as a gauge reports it: to three figures or so. */
export const cfs = (q: number) => q.toLocaleString(LOCALE, { maximumFractionDigits: q < 10 ? 2 : q < 100 ? 1 : 0 });
/** The hour in the city, named as such: "4:00 PM MST", with the day when it is not today. */
const when = (t: number, now: number) => (dayKey(t) === dayKey(now) ? '' : `${fDay(t)}, `) + new Date(t).toLocaleTimeString(LOCALE, { timeZone: CITY.tz, ...HM, timeZoneName: 'short' });
const far = (a: Entity, b: Entity) => { const m = Math.hypot((a.lat - b.lat) * 110912, (a.lon - b.lon) * 111320 * Math.cos((a.lat * Math.PI) / 180)); return METRIC ? `${(m / 1000).toFixed(1)} km` : `${(m / 1609.34).toFixed(1)} miles`; };
const WAY = { rising: '↗ Rising', falling: '↘ Falling', steady: '→ Steady' };
const NS = 'http://www.w3.org/2000/svg', el = (tag: string, a: Record<string, string>) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); return e; };

/** The last 24 hours of one gauge as a line. It is scaled between the day's lowest and highest flow, which are written above it. */
function graph(f: Flow, color: string, now: number): Node | null {
  const H = f.hist; if (H.length < 8) return h('p', { class: 'quiet' }, 'The last 24 hours are not available right now.');
  const q = H.map((p) => p[1]), lo = Math.min(...q), hi = Math.max(...q), t0 = H[0][0], t1 = H.at(-1)![0], span = Math.max(hi - lo, hi * 0.08, 2), mid = (hi + lo) / 2, y0 = Math.max(0, mid - span / 2);
  const x = (t: number) => ((t - t0) / (t1 - t0)) * 100, y = (v: number) => 92 - ((v - y0) / span) * 84;
  // a gap of over an hour stays a gap
  const d = H.map(([t, v], i) => `${i && t - H[i - 1][0] <= 3700 ? 'L' : 'M'}${x(t).toFixed(2)} ${y(v).toFixed(2)}`).join('');
  const s = el('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' }); s.append(el('path', { d, style: `stroke:${color}`, 'vector-effect': 'non-scaling-stroke' }));
  const range = lo === hi ? `${cfs(lo)} CFS throughout` : `${cfs(lo)} to ${cfs(hi)} CFS`, say = h('span', {}, range), dot = h('i', { style: `--c:${color}` }), hair = h('u');
  const at = (i: number | null) => { const p = H[i ?? H.length - 1]; dot.style.left = `${x(p[0])}%`; dot.style.top = `${y(p[1])}%`; hair.hidden = i === null; hair.style.left = dot.style.left; say.textContent = i === null ? range : `${cfs(p[1])} CFS at ${fTime(p[0] * 1000)}`; };
  let k = H.length - 1; const plot = h('div', { class: 'plot', tabIndex: 0, role: 'img', 'aria-label': `Flow over the last 24 hours: from ${cfs(q[0])} to ${cfs(q.at(-1)!)} CFS, lowest ${cfs(lo)}, highest ${cfs(hi)}` }, s as unknown as Node, hair, dot);
  const point = (e: PointerEvent) => { const r = plot.getBoundingClientRect(), t = t0 + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (t1 - t0); k = H.reduce((b, p, i) => (Math.abs(p[0] - t) < Math.abs(H[b][0] - t) ? i : b), 0); at(k); };
  plot.addEventListener('pointermove', point); plot.addEventListener('pointerdown', point); plot.addEventListener('pointerleave', () => at(null)); plot.addEventListener('blur', () => at(null));
  plot.addEventListener('keydown', (e) => { const n = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (!n) return; e.preventDefault(); e.stopPropagation(); k = Math.min(H.length - 1, Math.max(0, k + n)); at(k); });
  at(null); const day = (t: number) => (dayKey(t * 1000) === dayKey(now) ? '' : `${new Date(t * 1000).toLocaleDateString(LOCALE, { timeZone: CITY.tz, weekday: 'short' })} `) + fTime(t * 1000);
  return h('div', { class: 'flow' }, h('p', {}, isStale(f.t, now) ? 'The 24 hours before it' : 'Last 24 hours', say), plot, h('p', { class: 'ends' }, h('span', {}, day(t0)), h('span', {}, day(t1))));
}

/** One gauge's reading: the flow, which way it is going, the day's graph, and when it was taken. */
function reading(e: Entity | undefined, c: RiverCard, color: string): (Node | null)[] {
  const f = asOf(e?.props.flow as Flow | undefined, c.now); if (!e || !f) return [h('p', { class: 'quiet' }, 'No flow reading from this gauge right now.')];
  const old = isStale(f.t, c.now), way = old ? null : trend(f.hist), was = before(f.hist), then = dayAgo(f.hist);
  return [
    h('p', { class: 'score' + (old ? ' old' : '') }, `${cfs(f.cfs)} CFS`, h('em', {}, old ? 'old reading' : way ? WAY[way] : '')),
    old ? h('p', { class: 'warn' }, `This gauge last reported ${ago(c.now - f.t)} ago. The flow may have changed since.`) : null,
    graph(f, color, c.now),
    h('dl', {}, ...([c.row('Observed', `${when(f.t, c.now)}, ${ago(c.now - f.t)} ago`), way && was !== null ? c.row('Trend', way === 'steady' ? `Steady over ${TREND_HOURS} hours${then === null ? '' : `, ${then < f.cfs ? 'up' : 'down'} from ${cfs(then)} CFS a day ago`}` : `${way === 'rising' ? 'Rising' : 'Falling'}, from ${cfs(was)} CFS ${TREND_HOURS} hours earlier`) : null] as (Node | null)[]).filter((n): n is Node => !!n)),
  ];
}

/** A short distance on foot, to the nearest 10 m or 50 ft. */
const near = (m: number) => (METRIC ? `${Math.max(1, Math.round(m / 10)) * 10} m` : `${Math.max(1, Math.round((m * 3.281) / 50)) * 50} ft`);
const dl = (...rows: (Node | null)[]) => h('dl', {}, ...rows.filter((n): n is Node => !!n));

/** Where a boat goes in, and where the car stays: two places, and the mark on the map is the first one where it is known. */
function reach(e: Entity, a: AccessInfo, c: RiverCard): (Node | null)[] {
  const lot = { ...e, ...a.parking };
  return [h('h3', { class: 'part' }, 'Getting to the water'), h('p', { class: 'detail' }, a.note), dl(
    c.row('Shore', a.shoreM === null ? 'Not confirmed. The mark is in the middle of the site.' : `Marked at the water, to within about ${near(a.shoreM)}`),
    c.row('Parking', h('span', {}, a.shoreM === null ? '' : `${near(Math.hypot((e.lat - lot.lat) * 110912, (e.lon - lot.lon) * 111320 * Math.cos((e.lat * Math.PI) / 180)))} away. `, h('button', { class: 'lk', onclick: () => c.go(lot) }, 'Show the lot'))),
  )];
}

const KIND: Record<Landmark['kind'], string> = { rapid: 'Rapid', island: 'Island', bend: 'Bend in the river', cliff: 'Cliffs', tree: 'Landmark tree', access: 'River access', confluence: 'Where two rivers meet' };
/** The card for a named place on the river. It says how sure the position is, and rates nothing. */
function landmarkCard(e: Entity, l: Omit<Landmark, 'lat' | 'lon'>, c: RiverCard): (Node | null)[] {
  return [
    h('p', { class: 'kick' }, KIND[l.kind] ?? 'River landmark'), h('h2', {}, e.label), l.aliases.length ? h('p', { class: 'sub' }, `Also called ${l.aliases.join(', ')}`) : null, h('p', { class: 'detail' }, l.description),
    ...l.photos.map((p) => h('figure', {}, h('img', { src: p.file, alt: e.label, loading: 'lazy' }), h('figcaption', {}, [p.credit, p.license, p.taken].filter(Boolean).join(' · ')))),
    dl(c.row('Position', `${l.status === 'verified' ? 'Confirmed' : 'Probable'}${l.accuracyM ? `, to within about ${near(l.accuracyM)}` : ''}`), l.nameFound ? null : c.row('Name', 'In local use. No published source was found for it.'), l.private ? c.row('Access', 'Private') : null, c.row('Checked', l.verified ? new Date(`${l.verified}T12:00:00Z`).toLocaleDateString(LOCALE, { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' }) : null)),
    l.history ? h('h3', { class: 'part' }, 'Reported in the past') : null, l.history ? h('p', { class: 'detail' }, l.history) : null,
    h('div', { class: 'acts' }, h('button', { onclick: () => c.go(e) }, 'Go there')),
    h('h3', { class: 'part' }, 'Based on'), h('ul', { class: 'from' }, ...l.sources.map((s) => { const u = safeUrl(s.url); return h('li', {}, u ? h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, s.name) : s.name, `: ${s.says}`); })),
    h('p', { class: 'note' }, 'Checked against maps, photographs and guides, not on the river. Rivers move: channels, rocks and branches may have changed since.'),
  ];
}

/** The card for anything in the River conditions layer. */
export function riverCard(e: Entity, c: RiverCard): (Node | null)[] {
  if (e.props.landmark) return landmarkCard(e, e.props.landmark as Landmark, c);
  const p = e.props as any, site = e.kind === 'place', url = safeUrl(p.url), w = c.weather?.at[p.wx], link = (href: string | undefined, text: string) => (href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text) : null);
  const ids: string[] = site ? (p.gauges ?? []) : [e.id], G = ids.map((id) => [id, c.entity(id)] as const), src = G.find(([, g]) => g)?.[1], body: (Node | null)[] = [];
  if (site && ids.length > 1) body.push(h('p', { class: 'detail' }, 'No gauge measures the river here. These are the nearest gauges on the two rivers that meet beside this place. They are separate readings, not a total.'));
  for (const [id, g] of G) {
    if (site) body.push(h('h3', { class: 'part' }, g ? h('button', { class: 'lk', onclick: () => c.select(id) }, g.label) : 'Gauge'), g ? h('p', { class: 'sub' }, `${far(e, g)} from here`) : null);
    body.push(...reading(g, c, c.color(id)));
    if (site) body.push(h('div', { class: 'acts' }, link(safeUrl(g?.props.url), 'Official USGS gauge')));
  }
  const rows = [!site && p.stageFt != null ? c.row('Gauge height', `${p.stageFt} ft`) : null, w ? c.row('Wind', h('span', {}, `${speed(w.windMps)} from the ${c.compass(w.windDir)}`, h('small', {}, ' estimated'))) : null, w ? c.row('Air', h('span', {}, `${temp(w.tempC)}${METRIC ? 'C' : 'F'}`, h('small', {}, ' estimated'))) : null].filter((n): n is Node => !!n);
  return [
    h('p', { class: 'kick' }, site ? 'River access' : 'River gauge'), h('h2', {}, e.label), site && p.note ? h('p', { class: 'detail' }, p.note) : null, ...(site && p.access ? reach(e, p.access as AccessInfo, c) : []), ...body,
    site && rows.length ? h('h3', { class: 'part' }, 'Weather by the river') : null, h('dl', {}, ...rows),
    h('div', { class: 'acts' }, h('button', { onclick: () => c.go(e) }, 'Go there'), link(url, site ? 'Forest Service page' : 'Official USGS gauge')),
    src ? c.prov(src.source, Math.max(...G.map(([, g]) => (g?.props.flow as Flow | undefined)?.t ?? 0)), 'observed') : null, w ? c.prov('river-weather', c.weather!.t, 'estimated') : null,
    h('p', { class: 'note' }, `Flow is what the gauge measured, and is provisional until USGS reviews it. Wind and temperature come from a weather model. The streaks on the water are simulated: more of them means more measured flow, but their speed is not the river's. Dotted gray streaks mark water that no gauge measures, such as a side channel: how the flow divides around an island is not known.`),
  ];
}
