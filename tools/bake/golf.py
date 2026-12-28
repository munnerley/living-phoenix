"""Golf courses: what the bake paints on the ground of one, and the flags in its greens.

  golf.py <pack> <second pack> <folder of the city's data>    writes cities/<CITY>/golf.json, adds the courses to campuses.json, and packs their flags into campuses/golf.npz

A course in the pack is a plate of land with everything on it, drawn from the same maps as the city, its trees and buildings from the city itself. So the plate is not set down here:
its fairways, greens, tees and bunkers are painted on the city's own ground, from the outlines in the maps (osm_golf.py, osm/golf.pkl), and what lies between them, grass or bare
earth, is read from the aerial photographs (aerial.py, bare). From the pack come which courses there are, what they are called, where one lies that the maps have no outline of, which are
no longer played, and where their flags stand. The flags are taller than real ones, as the pack made them, or nobody would see them. The second pack divides six clubs into their courses:
they are listed one by one, and a flag there is named for its course.

golf.json: {"id", "name", "city", "at" [lat, lon], "holes", "flags"}, and where they apply "closed", and "outline", rings of [lat, lon], with "near" if it was drawn around the holes by
guess: then only what is close to them is ground of the course."""
import json, math, os, pickle, re, sys
import numpy as np, shapely

ORDER = ('rough', 'range', 'fairway', 'tee', 'green', 'bunker')  # what lies over what
COLLAR, LIP = 2.2, .7                     # the longer grass around a green, and around the sand of a bunker, in metres
PLAIN, DARK = 255, 254                    # instead of a direction: not mown in stripes; the longer grass around something
NEAR = 20.                                # how far from its holes the ground of a course goes, if its outline was drawn around them
SAND = 3000.                              # a patch of sand on a course that is no larger is a bunker, whether the map says so or not

def sound(g): return g if g.is_valid else g.buffer(0)
def whole(g): return [p for p in shapely.get_parts(g) if p.geom_type == 'Polygon' and p.area > 1]
def bearing(dx, dn):
    """The direction of a line, either way along it, in 250 steps of half a turn from the east."""
    return int(round((math.degrees(math.atan2(dn, dx)) % 180) / 180 * 250)) % 250

def eased(g, times):
    """An outline whose corners are cut, and the corners of that again: the maps draw a green with a dozen of them, and the mower goes round."""
    def ring(r):
        c = shapely.get_coordinates(r)
        for _ in range(times): a, b = c[:-1], c[1:]; c = np.stack([.75 * a + .25 * b, .25 * a + .75 * b], 1).reshape(-1, 2); c = np.concatenate([c, c[:1]])
        return c
    if not times: return g
    q = shapely.union_all([shapely.Polygon(ring(p.exterior), [ring(r) for r in p.interiors]) for p in shapely.get_parts(g) if p.geom_type == 'Polygon']).simplify(.06); return q if q.is_valid and not q.is_empty else g
class Golf:
    """The courses of a city. areas, water: the outlines of the maps [(outline, kind, name, sport)], [(outline, kind, name, ...)], which it changes: a course or a pond they lack is added, and what is painted here is not drawn twice. wet: whether there is water in a pond that is only known as a hazard of the course."""
    def __init__(s, city, data, fwd, areas, water, wet=lambda g: True):
        f, m = city + '/golf.json', data + '/osm/golf.pkl'; s.on = os.path.exists(f) and os.path.exists(m); s.items, s.areas, s.water = [], areas, water
        if os.path.exists(f) and not s.on: raise SystemExit(f'{m} is missing: osm_golf.py makes it, and without it no course in golf.json can be drawn')
        if not s.on: return
        M = pickle.load(open(m, 'rb')); C = json.load(open(f, encoding='utf8')); own = lambda r: np.column_stack(fwd(np.array(r)[:, 1], np.array(r)[:, 0])); mapped = [sound(g) for g, c, *_ in areas if c == 'golf']; feats = [(sound(g), k) for g, k in M['area']]
        shape = {c['id']: sound(shapely.union_all([sound(shapely.Polygon(own(r[0]), [own(h) for h in r[1:]])) for r in c['outline']])) for c in C if 'outline' in c}; shut = [shape[c['id']] for c in C if c.get('closed') and c['id'] in shape]
        tree = shapely.STRtree([g for g, _ in feats]); more = []
        for c in C:
            if c['id'] not in shape: continue
            g = shape[c['id']]
            if c.get('near'): g = g.intersection(shapely.union_all([feats[k][0] for k in tree.query(g, predicate='intersects')]).buffer(NEAR))
            more += [p for p in whole(g.difference(shapely.union_all([m for m in mapped if m.intersects(g)]).buffer(.5))) if p.area > 300]
        ground = [p for g in mapped for p in whole(g)] + more; land = shapely.STRtree(ground); gone = shapely.STRtree(shut) if shut else None
        on = lambda p: len(land.query(p, predicate='intersects')) > 0; dead = lambda p: gone is not None and len(gone.query(p, predicate='intersects')) > 0
        play = [(g, k) for g, k in feats if k != 'water' and not dead(g.representative_point())]; same = shapely.STRtree([g for g, _ in play]); keep = []
        for a in areas:  # the grass, the sand and the greens of a course are in the maps a second time, as grass, as sand and as pitches
            g, c = a[:2]
            if c in ('grass', 'beach', 'pitch') and on(m := g.representative_point()):
                j = [k for k in same.query(m, predicate='intersects') if .8 < play[k][0].area / max(g.area, 1e-6) < 1.25]
                if j or c == 'grass' and len(k := land.query(m, predicate='intersects')) and ground[k[0]].intersection(sound(g)).area > .9 * g.area: continue
                if c == 'beach' and g.area < SAND:
                    if not dead(m): play.append((sound(g), 'bunker'))
                    continue
            keep.append(a)
        s.areas = keep + [(p, 'golf', '', '') for p in more]
        have = shapely.STRtree([w[0] for w in water]) if len(water) else None
        s.water = list(water) + [(g, 'pond', '', '', '') for g, k in feats if k == 'water' and g.area > 200 and not dead(g.representative_point()) and (have is None or not len(j := have.query(g, predicate='intersects')) or sound(shapely.union_all([sound(water[i][0]) for i in j])).intersection(g).area < .2 * g.area) and wet(g)]
        ways = [h[0] for h in M['hole']]; way = shapely.STRtree(ways) if ways else None
        for g, k in sorted(play, key=lambda q: ORDER.index(q[1])):
            info = PLAIN
            if k == 'fairway':
                c = g.centroid; j = way.query_nearest(c, max_distance=120) if way is not None else []
                if len(j): w = ways[int(j[0])]; d = w.project(c); a, b = w.interpolate(max(0, d - 15)), w.interpolate(min(w.length, d + 15)); v = (b.x - a.x, b.y - a.y)
                else: r = shapely.get_coordinates(shapely.minimum_rotated_rectangle(g))[:4]; e = np.diff(r[:3], axis=0); v = e[int(np.argmax(np.hypot(*e.T)))]
                info = (bearing(*v) + 62) % 250  # aslant, an eighth of a turn from the way it is played
            t = g.simplify(.25); t = eased(t if t.is_valid else g, {'green': 2, 'bunker': 2, 'fairway': 1, 'rough': 1}.get(k, 0)); around = COLLAR if k == 'green' else LIP if k == 'bunker' else 0
            if around: s.items.append((t.buffer(around, quad_segs=2).simplify(.2), 'rough', DARK, ORDER.index(k) - .5, g.area))
            s.items.append((t, {'range': 'fairway'}.get(k, k), info, ORDER.index(k), g.area))
        s.items.sort(key=lambda q: q[3]); s.tree = shapely.STRtree([q[0] for q in s.items])
    def open(s, bx):
        """The greens and bunkers here: no tree grows in them."""
        return [s.items[k][0] for k in s.tree.query(bx, predicate='intersects') if s.items[k][1] in ('green', 'bunker')] if s.on and s.items else []
    def under(s, bx, least=0.):
        """What is painted on this ground, the lowest first: (outline, material, info). least: how large it has to be, for the map seen from afar."""
        return [(g, m, i) for g, m, i, _, a in (s.items[k] for k in sorted(s.tree.query(bx, predicate='intersects'))) if a >= least and (not least or i != DARK)] if s.on and s.items else []

# -------------------------------------------------------------- packing

def flags(p, c, count):
    """The flags of a course one by one, as (triangles, colours). They come one after another, all with as many triangles."""
    n, odd = divmod(len(p), count)
    if odd or np.ptp(p.reshape(count, -1, 3)[..., :2], axis=1).max() > 64 * 6: raise SystemExit('its flags cannot be told apart')
    return [(p[i:i + n], c[i:i + n]) for i in range(0, len(p), n)]
def number(ref):
    """The number of a hole, from "7", "#10" or "Hole #11"; '' for anything else."""
    m = re.fullmatch(r'\D*(\d{1,2})\D*', ref or ''); return m[1] if m and 1 <= int(m[1]) <= 27 else ''
def title(course, ref, par):
    n = number(ref); return course + (f', hole {n}' + (f' (par {par})' if par in ('3', '4', '5', '6') else '') if n else '')
def plain(name):
    """The name of a course as people say it: '' for a piece of land that the pack only numbered."""
    name = re.sub(r'\s*•.*$', '', name).strip(); return '' if re.search(r'· golf parcel \d+$|^Private golf course$', name) else re.sub(r'\s+·\s+', ', ', name)

def gather(first, second, data, fwd):
    """What campuses.pack needs of the flags of every course, the courses for campuses.json, and golf.json."""
    from campuses import WALL, read
    load = lambda f: json.load(open(f, encoding='utf8')); M = load(first + '/Data/Models.json'); part = {h['properties']['route']: h['properties']['site'] for h in load(second + '/Data/Holes.geojson')['features']}; kids = {}
    for m in sorted(load(second + '/Data/Models.json'), key=lambda m: m['id']): kids.setdefault(m.get('parent') or None, []).append(m)
    B = {f['properties']['id']: f for f in load(first + '/Data/Boundaries.geojson')['features']}; mapped = [sound(g) for g, c, *_ in pickle.load(open(data + '/osm/layers.pkl', 'rb'))['area'] if c == 'golf']; tree = shapely.STRtree(mapped); rows, sites, list_ = {}, [], []
    for m in sorted(M, key=lambda m: m['id']):
        shut, own = m['category'] == 'Former course', kids.get(m['id'], [m]); row = {}
        geo = shapely.from_geojson(json.dumps(B[m['id']]['geometry'])); g = sound(shapely.transform(geo, lambda c: np.column_stack(fwd(c[:, 0], c[:, 1])))); near = m['mode'] != 'Mapped boundary'
        if shapely.union_all([mapped[k] for k in tree.query(g, predicate='intersects')]).intersection(g).area < .95 * g.area: row |= {'near': True} if near else {}; row['outline'] = [[[[round(y, 5), round(x, 5)] for x, y in r.coords[:-1]] for r in (p.exterior, *p.interiors)] for p in shapely.get_parts(geo.simplify(1e-5))]
        if shut: row['closed'] = True
        out = {k['id']: [] for k in own}
        if m['flags'] and not shut:
            for p, c in flags(*read(os.path.join(first, m['path']), ('Flags',))['Flags'], m['flags']):
                at = p.reshape(-1, 3)[p.reshape(-1, 3)[:, 2].argmin(), :2] / 64; best = min(m['holes'], key=lambda h: math.hypot(h['line'][-1][0] - at[0], -h['line'][-1][2] - at[1]), default=None)
                if best is None or math.hypot(best['line'][-1][0] - at[0], -best['line'][-1][2] - at[1]) > 45: best = {'ref': '', 'par': '', 'id': ''}
                k = next((k for k in own if k['id'] == part.get(best['id'])), own[0]); p = p.copy(); p[..., 2] -= p[..., 2].min(); out[k['id']].append((p, c, np.full(len(p), WALL), title(plain(k['name']), best['ref'], best['par'])))
        for k in own:
            head = {'id': k['id'], 'name': plain(k['name'])}; there = {'city': k['city'], 'at': k['at']}; o = out[k['id']]; n = {number(h['ref']) for h in k['holes']} - {''}
            list_.append({**head, **there, 'holes': len(n) if m['category'] in ('Course', 'Former course') or k is not m else len(k['holes']), 'flags': len(o), **row}); sites.append({**head, 'kind': 'Golf', **there, **({} if o else {'stands': 0})}); rows[k['id']] = {**head, 'kind': 'Golf', 'xy': (m['x'], m['north']), 'buildings': [], 'pieces': o, 'layers': dict}
    return rows, sites, list_

if __name__ == '__main__':
    import campuses, tempfile
    from geo import CITY_DIR, fwd, inv
    first, second, data = sys.argv[1:4]; rows, sites, list_ = gather(first, second, data, fwd); f = CITY_DIR + '/campuses.json'; kept = [s for s in json.load(open(f, encoding='utf8')) if s['kind'] != 'Golf']
    lines = lambda v: '[\n' + ',\n'.join(json.dumps(s, ensure_ascii=False, separators=(', ', ': ')) for s in v) + '\n]\n'
    open(CITY_DIR + '/golf.json', 'w', encoding='utf8').write(lines(list_))
    with tempfile.TemporaryDirectory() as t:  # campuses.pack writes every kind that the pack it is given has: here the flags alone
        os.makedirs(t + '/pack/Data'); os.makedirs(t + '/city'); json.dump({'assets': [{'id': i, 'path': ''} for i in rows]}, open(t + '/pack/Data/Models.json', 'w')); json.dump([s for s in sites if 'stands' not in s], open(t + '/city/campuses.json', 'w')); campuses.pack(t + '/pack', t + '/city', inv, rows); os.replace(t + '/city/campuses/golf.npz', CITY_DIR + '/campuses/golf.npz')
    open(f, 'w', encoding='utf8').write(lines(kept + sites)); print(len(sites), 'courses,', sum(r['flags'] for r in list_), 'flags,', sum('outline' in r for r in list_), 'with an outline the maps lack,', sum('closed' in r for r in list_), 'closed')
