"""Churches and parks from models, packed as the campuses are (campuses.py) and set in the map piece by piece.

  parks.py <folder of the pack> <folder of the city's data>    adds them to cities/<CITY>/campuses.json, and packs churches.npz and parks.npz

A church is its buildings, each with the outline it was made from, which the pack names and overture/building.parquet has. A park in the pack is a whole scene on a
flat plate, and the map has most of what is in it already, the trees, the water, the paths, each from a better source. So a park gives only what the map lacks: its buildings; its
play structures, picnic tables and pavilions; and from the maps the kind and place of its courts and fields, whose lines the bake then paints. A shelter that the maps have an
outline of is here a roof of that outline on posts, as high and as steep as the laser survey found it (roofs.py), and in the colour of the photograph: the pack has a square of the same size for it, always in one colour.

Two things in the pack did not hold against the aerial photographs, and are taken from those instead. Its ball diamonds stand in a corner of the field that is a guess: here home plate and the bases lie where the
bare earth of the infield is (diamond). And of what is green in the parks its lawns have about half: the bake reads that from the photographs itself (aerial.py, bare).

Its measured roofs are the laser survey as it came, a height every two or three metres, rounded to 20 cm: they are calmed to a few planes (planes.py)."""
import collections, json, math, os, pickle, re, sys
import numpy as np, shapely, mapbox_earcut as earcut
import campuses, planes
from campuses import Q, WALL, read, rectangle, lines, SPORTS, FLOORS
from roofs import Heights, measure

POST, ROOF = (74, 47, 29), (126, 51, 25)  # the colours of a pavilion in the pack: forty triangles of posts, then four of roof
ROW = 44
SETS = {'Play': 56, 'Picnic': 50}  # the triangles of one of its play structures, and of one of its picnic tables
WITHOUT = ('Inside building', 'Shared or nearby')  # a church in rooms of a larger building, or one of several buildings that may be it: the map's own building stays
ALSO = {**SPORTS, 'beachvolleyball': 'beach volleyball', 'skateboard': 'skateboard', 'horseshoes': 'horseshoes', 'boules': 'boules', 'bocce': 'boules'}

def boxed(x, y, z, r=.1):
    """A post up to z, as triangles."""
    c = np.array([(x - r, y - r), (x + r, y - r), (x + r, y + r), (x - r, y + r)]); a, b = c, np.roll(c, -1, 0); up = lambda q, h: np.column_stack([q, np.full(4, h)])
    return np.concatenate([np.stack([up(a, 0.), up(b, 0.), up(b, z)], 1), np.stack([up(a, 0.), up(b, z), up(a, z)], 1)])

def ramada(g, heights, rgb):
    """A shelter as a roof on posts, triangles in 1/64 m about the middle of its outline and a colour each."""
    g = max(shapely.get_parts(g), key=lambda k: k.area); r = shapely.get_coordinates(shapely.geometry.polygon.orient(shapely.minimum_rotated_rectangle(g)))[:4]; a, b = np.hypot(*(r[1] - r[0])), np.hypot(*(r[2] - r[1]))
    if a < b: r = np.roll(r, -1, axis=0); a, b = b, a
    got = measure(heights, g, (r, a, b, a * b)) or ('flat', [(g, 0., 3.)]); o = np.array(g.centroid.coords[0]); put = lambda q, h: np.column_stack([q - o, np.broadcast_to(h, len(q))]); g = g.simplify(.25)
    if got[0] == 'pitched':
        _, c, eave, ridge, hip = got; eave = min(eave, 6.); m, n = (c[1] + c[2]) / 2, (c[3] + c[0]) / 2; d = n - m; m, n = m + d * hip, n - d * hip; V = np.concatenate([put(c, eave), put(np.array([m, n]), min(ridge, eave + 5))]); top = V[np.array([[0, 1, 4], [0, 4, 5], [2, 3, 5], [2, 5, 4], [1, 2, 4], [3, 0, 5]])]; edge = c
        if hip == 0: top = top[:4]
    else: eave = float(np.clip(max(h for *_, h in got[1]), 2.4, 9.)); edge = np.asarray(g.exterior.coords)[:-1, :2]; top = put(edge, eave)[earcut.triangulate_float64(edge, np.array([len(edge)], 'u4')).reshape(-1, 3)]
    e, f = edge, np.roll(edge, -1, 0); rim = np.concatenate([np.stack([put(e, eave - .25), put(f, eave - .25), put(f, eave)], 1), np.stack([put(e, eave - .25), put(f, eave), put(e, eave)], 1)])
    inn = shapely.Polygon(edge).buffer(-min(.35, b / 6), join_style='mitre'); inn = max(shapely.get_parts(inn), key=lambda k: k.area) if not inn.is_empty else shapely.Polygon(edge); k = shapely.get_coordinates(inn.simplify(.5).exterior); posts = []
    for u, w in zip(k[:-1], k[1:]): m = max(1, min(8, round(np.hypot(*(w - u)) / 6))); posts += [boxed(*(u + (w - u) * i / m - o), eave) for i in range(m)]
    posts = np.concatenate(posts); c = np.concatenate([np.tile(rgb, (len(top), 1)), np.tile(np.array(rgb) * .7, (len(rim), 1)), np.tile(POST, (len(posts), 1))]); p = np.round(np.concatenate([top, rim, posts]) * Q).astype('i4'); return p, c.astype('u1')

def pavilions(p, c):
    """Which triangles of the buildings of a park are its square pavilions, one row for each."""
    i = np.flatnonzero((c == ROOF).all(1))[::4]; i = i[i >= ROW - 4]; at = i[:, None] + np.arange(ROW) - (ROW - 4); return at[(c[at[:, :-4]] == POST).all((1, 2))] if len(i) else at

# -------------------------------------------------------------- where a ball diamond lies

def template(base):
    """Of a field with bases this far apart: where there is always earth, the square within the bases, and where the outfield begins, as offsets from home plate with second base straight ahead."""
    far, mound = base * 95 / 90 if base > 25 else base, base * 60.5 / 90 if base > 25 else base * 43 / 60; R = int(base * 2.6); y, x = np.mgrid[-6:R + 1:3, -R:R + 1:3].astype(float); r = np.hypot(x, y - mound); fair = np.abs(np.degrees(np.arctan2(x, y))) < 47; u, v = (y + x) / 2 ** .5, (y - x) / 2 ** .5
    inside = (np.minimum(u, v) > 1.5) & (np.maximum(u, v) < base - 1.5); return [(x[m], y[m]) for m in (fair & (r < far) & ~inside & (y > 0) | (np.hypot(x, y) < 4), inside, fair & (r > far + 2) & (r < far + 14))]
FITS = {b: template(b) for b in (18.3, 21.3, 27.4)}

def diamond(photos, g, least=.75):
    """Home plate and the way to second base of the diamond in this outline: (x, n, across x, n to first base's side, half as long as from base to base, ahead x, n, as long as the foul lines), or None where the photograph does not show one."""
    from scipy import ndimage
    im, ok, _, x0, top = photos.cut(g.buffer(8), 1); nd = (im[..., 3] - im[..., 0]) / np.maximum(im[..., 3] + im[..., 0], .02); bare = ndimage.uniform_filter(np.where(ok, nd < .10, 0).astype('f4'), 3); h, w = bare.shape
    yy, xx = np.mgrid[2:h - 2:2, 2:w - 2:2]; hx, hy = xx.ravel(), yy.ravel(); k = shapely.contains_xy(g.buffer(4), x0 + hx + .5, top - hy - .5) & (bare[hy, hx] > .6); hx, hy = hx[k], hy[k]
    if not len(hx): return None
    c = shapely.get_coordinates(g.simplify(2).exterior); e = np.diff(c, axis=0); far = np.hypot(*e.T); way = {round(math.degrees(math.atan2(d[0], d[1])) + 45 + q) % 360 for d, l in zip(e, far) if l > max(18, .16 * g.length) for q in (0, 90, 180, 270)} or set(range(0, 360, 10)); best = (least,)
    for base, sets in FITS.items():
        for t in way:
            ct, st = math.cos(math.radians(t)), math.sin(math.radians(t)); got = []
            for x, y in sets:
                X, Y = np.round(hx[:, None] + x * ct + y * st).astype(int), np.round(hy[:, None] + x * st - y * ct).astype(int); on = (X >= 0) & (Y >= 0) & (X < w) & (Y < h); v = np.where(on, bare[np.clip(Y, 0, h - 1), np.clip(X, 0, w - 1)], 0.); got.append((v.sum(1) / np.maximum(on.sum(1), 1), on.mean(1)))
            (a, oa), (b, _), (d, od) = got; s = a - d + .12 * np.abs(b - .5) - (1 - oa) * 2 - (1 - od) * .3; j = int(np.argmax(s))
            if s[j] > best[0]: best = (float(s[j]), x0 + hx[j] + .5, top - hy[j] - .5, t, base)
    if len(best) < 2: return None
    _, x, n, t, base = best; t = math.radians(t); u, v = np.array([math.cos(t), -math.sin(t)]), np.array([math.sin(t), math.cos(t)]); reach = []
    for e in (-1, 1): l = shapely.LineString([(x, n), (x + 130 * (v + e * u)[0] / 2 ** .5, n + 130 * (v + e * u)[1] / 2 ** .5)]).intersection(g.buffer(1)); reach.append(l.length)
    return (x, n, *(u * base / 2), *(v * min(max(min(reach), 1.45 * base), 105)))

def split(sport, r):
    """The courts in one outline: itself, or as many side by side as make each of them one of its kind."""
    x, n, ax, an, bx, bn = r; a, b = math.hypot(ax, an), math.hypot(bx, bn); fit = lambda p, q: bool(lines(sport, min(p, q), max(p, q)))
    if sport not in SPORTS.values() or fit(a, b): return [r]
    for k in range(2, 9):
        for i, j in sorted((i, k // i) for i in range(1, k + 1) if k % i == 0):
            if not fit(a / i, b / j): continue
            u, v = np.array([ax, an]) / i, np.array([bx, bn]) / j; u, v = (u, v) if a / i <= b / j else (v, u); p, q = np.array([ax, an]) / i, np.array([bx, bn]) / j
            return [(*(np.array([x, n]) + p * (2 * s + 1 - i) + q * (2 * t + 1 - j)), *u, *v) for s in range(i) for t in range(j)]
    return [r]

def settled(p, c):
    """A building of the pack, in 1/64 m, with its measured roof calmed."""
    q = planes.settle(p / Q, np.unique(c, axis=0, return_inverse=True)[1].ravel()); return np.round(q * Q).astype('i4')

def generic(a): return bool(re.search(r' · .* \d+$|^$', a['name']))

def gather(folder, data, fwd):
    """What campuses.pack needs of every church and park here, and the list of them."""
    import duckdb
    from aerial import Photos
    photos, heights = Photos(data + '/aerial'), Heights(data + '/lidar-fine', data + '/lidar'); A = json.load(open(folder + '/Data/Models.json', encoding='utf8'))['assets']; con = duckdb.connect(); ids = {i for a in A for i in a['footprints']}; all_ = con.execute(f"select id, name, subtype, class, wkb from '{data}/overture/building.parquet'").fetchall(); G = shapely.transform(shapely.from_wkb([bytes(r[4]) for r in all_]), lambda c: np.column_stack(fwd(c[:, 0], c[:, 1]))); every = shapely.STRtree(G); O = {r[0]: (g, *r[1:4]) for r, g in zip(all_, G) if r[0] in ids}
    sound = lambda g: g if g.is_valid else g.buffer(0); rows, sites, had, count = {}, [], collections.defaultdict(set), collections.Counter()
    B = {f['properties']['id']: sound(shapely.transform(shapely.geometry.shape(f['geometry']), lambda c: np.column_stack(fwd(c[:, 0], c[:, 1])))) for f in json.load(open(folder + '/Data/Park-Boundaries.geojson', encoding='utf8'))['features']}
    L = pickle.load(open(data + '/osm/layers.pkl', 'rb'))['area']; pitches = [(p, s) for g, c, _, s in L if c == 'pitch' and s for p in shapely.get_parts(g) if p.geom_type == 'Polygon' and p.area > 20]; tree = shapely.STRtree(np.array([p.representative_point() for p, _ in pitches], object)); played = set()
    linear = lambda c: np.round(255 * np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4))
    for a in sorted(A, key=lambda a: (a['kind'], generic(a), -a['planArea'] if a['kind'] == 'Church' else a['planArea'])):  # of two parks that one lies in the other, the inner one first
        path = os.path.join(folder, a['path']); here = [(O[i][0], (i, O[i][1], None, None, None, None, 'Overture'), None, None) for i in a['footprints'] if i in O]; name = '' if generic(a) else a['name'].split(';')[0].strip(); x0, n0 = a['x'], a['north']; row = {'id': a['id'], 'name': name, 'kind': a['kind'], 'xy': (x0, n0), 'buildings': [(shapely.to_wkb(g), d, r, q) for g, d, r, q in here]}
        if a['kind'] == 'Church':
            if a['mode'] in WITHOUT: count['churches left out: ' + a['mode']] += 1; continue
            if not here:  # an outline newer than the map's: what its walls and roof cover
                g = shapely.affinity.translate(campuses.ground(read(path, ('Buildings',))['Buildings'][0] / Q), x0, n0); row['buildings'] = [(shapely.to_wkb(g), ('', '', None, None, None, None, 'Overture' if len(every.query(g, predicate='intersects')) else ''), None, None)]; count['churches on an outline of their own'] += 1
            row['layers'] = lambda path=path: read(path, ('Buildings', 'Trim', 'Glazing', 'Crown')); row['remake'] = lambda k, p, c, w: (settled(p, c), c, w)
        else:
            T = read(path, ('Buildings', 'Trim', 'Glazing', 'Equipment', *SETS)); pieces = []
            if 'Buildings' in T:
                p, c = T['Buildings']; at = pavilions(p, c); keep = np.ones(len(p), bool); keep[at.ravel()] = False; T['Buildings'] = p[keep], c[keep]; roofs = shapely.STRtree([g for g, *_ in here])
                for i in at:
                    q = p[i]; m = q[..., :2].reshape(-1, 2); m = (m.min(0) + m.max(0)) / 2 / Q + [x0, n0]
                    if len(roofs.query(shapely.Point(m), predicate='dwithin', distance=1.5)): count['pavilions where a building is'] += 1; continue
                    pieces.append(('Pavilion', q, c[i]))
            for layer, k in SETS.items():
                if layer in T: p, c = T.pop(layer); pieces += [(layer, p[i:i + k], c[i:i + k]) for i in range(0, len(p), k)]
            open_ = {k for k, i in enumerate(i for i in a['footprints'] if i in O) if O[i][3] in ('shelter', 'roof')}; out = []
            for k in open_:
                g, x, n = here[k][0], *np.floor(np.array(here[k][0].centroid.coords[0]) / 1000).astype(int); rgb = photos.roofs(int(x), int(n), [g])[0]; p, c = ramada(g, heights, linear(rgb) if np.isfinite(rgb[0]) else ROOF); m = np.array(g.centroid.coords[0]) - [x0, n0]; pieces.append(('Shelter', p + [*np.round(m * Q).astype(int), 0], c, campuses.called((here[k][1][1] or '').strip(), name)))  # many have a name of their own, such as Ramada 3
            for layer, p, c, *own in pieces:
                lo, hi = p[..., :2].min((0, 1)), p[..., :2].max((0, 1)); m = (lo + hi) / 2 / Q + [x0, n0]; key = tuple(np.round(m / .6).astype(int))
                if any((key[0] + i, key[1] + j) in had[layer] for i in (-1, 0, 1) for j in (-1, 0, 1)): count['twice: ' + layer] += 1; continue  # in a park within a park
                had[layer].add(key); p = p.copy(); p[..., 2] -= p[..., 2].min(); out.append((p, c, np.full(len(p), WALL), '' if layer == 'Picnic' else own[0] if own else name)); count[layer] += 1
            fields = []
            for k in tree.query(B[a['id']], predicate='intersects') if a['id'] in B else []:
                if k in played: continue
                g, s = pitches[k]; s = [v.strip() for v in s.split(';')]
                if any(v in ('baseball', 'softball') for v in s):
                    played.add(k); d = diamond(photos, g); count['diamonds' if d else 'diamonds not found in the photograph'] += 1
                    if d: fields.append(('baseball', *d))
                    continue
                sport = next((ALSO[v] for v in s if v in ALSO), None); r = sport and rectangle(g); count[f'pitches: {sport}'] += bool(sport)
                if sport and not r and sport in FLOORS: c = g.representative_point(); e = math.sqrt(g.area / 4 / .91); r = (c.x, c.y, e, 0, 0, e)  # of no plain shape: only what its floor is made of
                if r: played.add(k); fields += [(sport, *q) for q in split(sport, r)]
            row |= {'pieces': out, 'fields': fields, 'layers': lambda T=T: T}
            def remake(k, p, c, w, open_=open_):
                if k in open_: count['shelters the pack has as buildings'] += 1; return None
                p = p.copy(); p[..., 2] -= p[..., 2].min(); count['park buildings'] += 1; return settled(p, c), c, w  # a park in the hills stands on a ground of its own
            row['remake'] = remake
            if not here and not out and not fields: count['parks with nothing the map lacks'] += 1; continue
        rows[a['id']] = row; sites.append({'id': a['id'], 'name': name, 'kind': a['kind'], 'city': a['city'], 'at': a['at']})
    return rows, sites, count

if __name__ == '__main__':
    import landmarks
    from geo import CITY_DIR, fwd, inv
    rows, sites, count = gather(sys.argv[1], sys.argv[2], fwd); f = CITY_DIR + '/campuses.json'; kept = [s for s in json.load(open(f, encoding='utf8')) if s['kind'] not in ('Church', 'Park')]
    def save(): open(f, 'w', encoding='utf8').write('[\n' + ',\n'.join(json.dumps(s, ensure_ascii=False) for s in kept + sites) + '\n]\n')
    save(); campuses.pack(sys.argv[1], CITY_DIR, inv, rows); flat = lambda x, n: np.zeros(np.shape(x)); there = {m.id for m in campuses.Campuses(CITY_DIR, fwd, flat, [getattr(m, 'whole', m.solid) for m in landmarks.load(CITY_DIR, fwd, flat)]).all if m.top > 1.5}
    for s in sites:
        if s['id'] not in there: s['stands'] = 0; count['sites with no building of their own'] += 1  # nothing but fields and tables, or another model stands there
    save()
    for k, v in sorted(count.items()): print(f'{v:6d} {k}')
