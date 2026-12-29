import { defineAdapter, ts, plain, localDate, localTime } from '../../core/adapter.ts';
import { BOUNDS, CENTER, inBounds, type CityEvent, type Entity } from '../../../../shared/model.ts';

const ICON: Record<string, string> = { Aves: 'Bird', Mammalia: 'Mammal', Reptilia: 'Reptile', Amphibia: 'Amphibian', Actinopterygii: 'Fish', Insecta: 'Insect', Arachnida: 'Spider', Mollusca: 'Mollusk', Plantae: 'Plant', Fungi: 'Fungus', Animalia: 'Animal', Chromista: 'Seaweed', Protozoa: 'Slime mold' };
const r3 = (v: number) => Math.round(v * 1000) / 1000;

const CC = /^(cc0|cc-by(-(nc|sa|nd|nc-sa|nc-nd))?)$/, licence = (code: string) => (code === 'cc0' ? 'CC0' : code.replace('cc-by', 'CC BY').toUpperCase());
export function picture(o: any): { image: string; attribution: string; imageOf: 'sighting' | 'species' } | undefined {
  const ok = (u: unknown): u is string => typeof u === 'string' && u.startsWith('https://'), own = (o?.photos ?? []).find((p: any) => CC.test(p?.license_code ?? '') && ok(p.url));
  if (own) return { image: own.url.replace('/square.', '/medium.'), attribution: `Photo of this sighting, ${licence(own.license_code)}. Its maker is named on iNaturalist`, imageOf: 'sighting' };
  const d = o?.taxon?.default_photo; if (!d || !CC.test(d.license_code ?? '') || !ok(d.medium_url)) return undefined;
  return { image: d.medium_url, attribution: `A picture of the species, not of this sighting. ${plain(d.attribution ?? '', 140)}`.trim(), imageOf: 'species' };
}

/**
 * iNaturalist, last 48 hours. People are excluded, positions are rounded to about 100 m, and whatever iNaturalist
 * obscured (threatened species, observer's choice) stays obscured. No observer names. Photos only under a Creative Commons
 * license or CC0: a photo of the sighting itself is credited by a link to its iNaturalist page, which names its maker, as the
 * license allows; without one, iNaturalist's own picture of the species stands in, and says so.
 */
const inat = defineAdapter({
  id: 'inaturalist',
  intervalMs: 15 * 60e3,
  async poll(ctx) {
    const now = Date.now(), fields = '(id:!t,quality_grade:!t,time_observed_at:!t,location:!t,obscured:!t,uri:!t,taxon:(name:!t,preferred_common_name:!t,iconic_taxon_name:!t,threatened:!t,default_photo:(medium_url:!t,license_code:!t,attribution:!t)),photos:(url:!t,license_code:!t))';
    const base = `https://api.inaturalist.org/v2/observations?nelat=${BOUNDS.north}&nelng=${BOUNDS.east}&swlat=${BOUNDS.south}&swlng=${BOUNDS.west}&d1=${localDate(now - 2 * 864e5)}&order_by=created_at&order=desc&captive=false&geo=true&without_taxon_id=43584&quality_grade=research,needs_id&per_page=200&fields=${fields}`;
    // animals first: they are what moves through the city
    const [a, b] = [await ctx.json(base + '&iconic_taxa=Aves,Mammalia,Reptilia,Amphibia,Actinopterygii,Mollusca,Animalia,Insecta,Arachnida', { timeoutMs: 40000 }), await ctx.json(base.replace('per_page=200', 'per_page=80') + '&iconic_taxa=Plantae,Fungi,Chromista,Protozoa', { timeoutMs: 40000 })];
    const out: Entity[] = [];
    for (const o of [...a.results, ...b.results]) {
      const t = ts(o.time_observed_at), [lat, lon] = String(o.location ?? '').split(',').map(Number); if (!t || !o.taxon || !Number.isFinite(lat) || !inBounds(lat, lon) || now - t > 50 * 36e5 || t > now + 36e5) continue;
      const common = o.taxon.preferred_common_name as string | undefined, photo = picture(o), group = ICON[o.taxon.iconic_taxon_name] ?? 'Living thing';
      out.push({
        id: 'inaturalist:' + o.id, kind: 'wildlife', source: 'inaturalist', basis: 'observed', label: common ?? o.taxon.name, lat: o.obscured ? Math.round(lat * 10) / 10 : r3(lat), lon: o.obscured ? Math.round(lon * 10) / 10 : r3(lon), t, expires: t + 50 * 36e5,
        props: { group, species: o.taxon.name, status: o.quality_grade === 'research' ? 'Identification confirmed' : 'Awaiting identification', threatened: o.taxon.threatened || undefined, obscured: o.obscured || undefined, precision: o.obscured ? 'hidden within about 20 km' : 'about 100 m', image: photo?.image, attribution: photo?.attribution, imageOf: photo?.imageOf, url: `https://www.inaturalist.org/observations/${o.id}` },
      });
    }
    ctx.setEntities(out);
    const groups: Record<string, number> = {}; for (const e of out) groups[e.props.group as string] = (groups[e.props.group as string] ?? 0) + 1;
    ctx.env('wildlife', { observations48h: (a.total_results ?? 0) + (b.total_results ?? 0), shown: out.length, groups }, out.length ? Math.max(...out.map((e) => e.t)) : now);
  },
});

const ebird = defineAdapter({
  id: 'ebird',
  intervalMs: 30 * 60e3,
  requires: ['EBIRD_API_KEY'],
  async poll(ctx) {
    const headers = { 'x-ebirdapitoken': ctx.secret('EBIRD_API_KEY')! }, q = `lat=${CENTER.lat.toFixed(3)}&lng=${CENTER.lon.toFixed(3)}&dist=30&back=2&maxResults=400`;
    const [recent, notable] = [await ctx.json<any[]>(`https://api.ebird.org/v2/data/obs/geo/recent?${q}&hotspot=true`, { headers }), await ctx.json<any[]>(`https://api.ebird.org/v2/data/obs/geo/recent/notable?${q}&hotspot=true&detail=simple`, { headers })];
    const rare = new Set(notable.map((o) => o.speciesCode)), seen = new Set<string>(), out: Entity[] = [], ev: CityEvent[] = [];
    for (const o of [...notable, ...recent]) {
      const t = localTime(o.obsDt), key = o.locId + o.speciesCode; if (!t || o.locationPrivate || o.obsValid === false || seen.has(key) || !inBounds(o.lat, o.lng)) continue; seen.add(key);
      out.push({ id: `ebird:${key}`, kind: 'wildlife', source: 'ebird', basis: 'observed', label: o.comName, lat: o.lat, lon: o.lng, t, expires: t + 50 * 36e5, props: { group: 'Bird', species: o.sciName, count: o.howMany, place: plain(o.locName, 60), notable: rare.has(o.speciesCode) || undefined, url: `https://ebird.org/hotspot/${o.locId}` } });
      if (rare.has(o.speciesCode) && !ev.some((x) => x.props.code === o.speciesCode)) ev.push({ id: `ebird:rare-${o.speciesCode}-${localDate(t)}`, kind: 'wildlife', source: 'ebird', title: `Rare bird: ${o.comName} at ${plain(o.locName, 50)}`, lat: o.lat, lon: o.lng, place: plain(o.locName, 60), t, severity: 1, basis: 'observed', expires: t + 2 * 864e5, url: `https://ebird.org/hotspot/${o.locId}`, props: { code: o.speciesCode, species: o.sciName } });
    }
    ctx.setEntities(out.slice(0, 400)); ctx.setEvents(ev.slice(0, 30));
  },
});

export default [inat, ebird];
