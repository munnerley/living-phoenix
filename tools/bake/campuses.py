"""Hospitals, schools, airfields, malls, churches, parks and the flags of golf courses as models, a whole campus at a time, in place of what the bake would make of their footprints.

  campuses.py <folder of the pack>    packs the campuses named in cities/<CITY>/campuses.json into cities/<CITY>/campuses/<kind>.npz

campuses.json lists them, a line to each: {"id", "name", "kind", "city", "at" [lat, lon]}. The pack holds a model of each campus (Data/Models.json says
which file) and the outlines it was made from (Source/Inputs.jsonl.gz). Here a campus comes apart into its buildings, for each stands on ground of its own,
and is drawn with the tile it stands in. A model is in metres, x east, y up, z south, its base at zero, with a colour on every corner; only what the file
itself holds is read. Its fields and courts are not taken as they come, a sheet of colour above the ground: their kind and place are, and the bake paints
them on the ground, with the lines of the real game. Churches and parks come without such outlines: parks.py finds them, and packs both with what is here. golf.py does the same for the flags of the golf courses."""
import collections, gzip, json, math, os, struct, sys
import numpy as np, shapely, mapbox_earcut as earcut
from shapely.geometry import LineString, Point

Q = 64.                                 # steps to a metre
GLASS, WALL = 1, 5                      # what a surface is, as web/src/engine/landmarks.ts reads it: a wall here is not lit up at night as a famous one is
FILES = {'Hospital': 'hospitals', 'School': 'schools', 'Higher education': 'colleges', 'Early years': 'preschools', 'Specialist': 'specialist', 'Aviation': 'airfields', 'Retail': 'retail', 'Church': 'churches', 'Park': 'parks', 'Golf': 'golf'}  # in this order: a building that two of them have is the first one's
SOLID = {'Buildings', 'Glazing', 'Trim', 'Equipment', 'Doors'}  # the layers of a model that are its buildings, where the pack says how many triangles each has
COURTS = {'basketball', 'tennis', 'pickleball', 'volleyball', 'racquetball', 'four square'}  # on a hard floor, not on grass
FLOORS = {**{k: 'court' for k in COURTS}, 'beach volleyball': 'beach', 'skateboard': 'concourse', 'horseshoes': 'playground', 'boules': 'playground'}  # what the ground of a pitch is made of, where it is not grass
EARTH = {'beach volleyball', 'baseball'}  # whose lines lie on sand or earth
SPORTS = {'american_football': 'football', 'football': 'football', 'soccer': 'soccer', 'basketball': 'basketball', 'tennis': 'tennis', 'pickleball': 'pickleball', 'volleyball': 'volleyball', 'racquet': 'racquetball', 'racquetball': 'racquetball', 'outdoor_racquetball': 'racquetball', 'handball': 'racquetball', 'four_square': 'four square'}

# -------------------------------------------------------------- packing

def read(path, only=None):
    """The layers of a model, or only some of them, as {name: (triangles in 1/64 m: x east, n north, up; a colour each)}."""
    b = open(path, 'rb').read(); n = struct.unpack_from('<I', b, 12)[0]; d = json.loads(b[20:20 + n]); B = b[28 + n:]; kinds = {5126: 'f4', 5123: 'u2', 5125: 'u4', 5121: 'u1'}; wide = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}; out = {}
    def get(i): a = d['accessors'][i]; w = wide[a['type']]; return np.frombuffer(B, '<' + kinds[a['componentType']], a['count'] * w, d['bufferViews'][a['bufferView']].get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, w)
    for node in d['nodes']:
        if 'mesh' not in node or only and node.get('name') not in only: continue
        if any(k in node for k in ('matrix', 'translation', 'rotation', 'scale')): raise SystemExit(f'{path}: a layer is moved, which is not read')
        for p in d['meshes'][node['mesh']]['primitives']: i = get(p['indices']).ravel() if 'indices' in p else np.arange(d['accessors'][p['attributes']['POSITION']]['count']); v = np.round(get(p['attributes']['POSITION'])[i].reshape(-1, 3, 3) * Q).astype('i4'); out[node['name']] = np.stack([v[..., 0], -v[..., 2], v[..., 1]], -1), get(p['attributes']['COLOR_0'])[i][::3, :3]
    return out

def ground(q):
    """What triangles in metres cover, from above."""
    e, g = q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]; q = q[np.abs(e[:, 0] * g[:, 1] - e[:, 1] * g[:, 0]) > .04]; return shapely.union_all(shapely.polygons(q[..., :2]), grid_size=1 / 64)

def runs(w, K, same=()):
    """Which building each triangle is of. They come one building after another, so of all the ways to divide them so, the one that agrees best with where they lie (w).
    The maps have some buildings twice, in nearly the same outline (same: pairs of them), and what lies on either may be of both."""
    on = [w == k for k in range(K)]
    for a, b in same: on[a] = on[b] = on[a] | on[b]
    best, back = np.zeros(len(w) + 1), []
    for k in range(K):
        c = np.concatenate([[0], np.cumsum(on[k])]); d = best - c; m = np.maximum.accumulate(d); at = np.maximum.accumulate(np.where(d >= m, np.arange(len(d)), 0)); back.append(at); best = m + c
    out, t = np.zeros(len(w), int), len(w)
    for k in range(K - 1, -1, -1): s = back[k][t]; out[s:t] = k; t = s
    return out

def called(own, campus):
    """What a building is called: its own name and the campus's, unless one says the other."""
    if not own or not campus: return own or campus
    a, b = own.lower(), campus.lower()
    if a in b.split(' - ') or a == b: return campus
    if b in a: return own
    if len(own) < 3: own = 'Building ' + own
    return f'{own}, {campus}'

def rectangle(g):
    """The middle of a field and its two half sides, the short one first, if it is a plain rectangle."""
    r = shapely.get_coordinates(shapely.minimum_rotated_rectangle(g))[:4]
    if len(r) < 4: return None
    a, b = (r[1] - r[0]) / 2, (r[2] - r[1]) / 2
    if np.hypot(*a) > np.hypot(*b): a, b = b, a
    return (*r.mean(0), *a, *b) if g.area > .82 * 4 * np.hypot(*a) * np.hypot(*b) else None

def pack(folder, out, inv, rows=None):
    """The buildings of every campus in the list, by kind, and the fields between them. rows: what is known of each, if not from the pack: also which layers of its model count ("layers") and what
    becomes of a building ("remake": nothing, if it stands here as something else), what stands there besides ("pieces") and its fields as they are to be kept ("fields")."""
    files = {a['id']: a['path'] for a in json.load(open(folder + '/Data/Models.json', encoding='utf8'))['assets']}; want = {s['id']: s for s in json.load(open(out + '/campuses.json', encoding='utf8')) if s['id'] in files}; share = folder + '/Data/Building-ranges.json'; share = json.load(open(share, encoding='utf8')) if os.path.exists(share) else {}; sound = lambda g: g if g.is_valid else g.buffer(0); seen, sites = set(), []
    rows_ = rows
    if rows is None:
        with gzip.open(folder + '/Source/Inputs.jsonl.gz', 'rt', encoding='utf8') as f: rows = {s['id']: s for s in map(json.loads, f) if s['id'] in want}
    for i in want:  # in the order of the list: a building that is in two campuses is the first one's
        if i not in rows: continue
        s = rows[i]; B = [(sound(shapely.from_wkb(g)), d, r) for g, d, r, _ in s['buildings']]; keep = [d[0] not in seen for _, d, _ in B]; seen |= {d[0] for _, d, _ in B}; sites.append((s, B, keep))
    every = [(n, k, g) for n, (_, B, keep) in enumerate(sites) for k, (g, _, _) in enumerate(B) if keep[k]]; G = np.array([g for *_, g in every], object); area = shapely.area(G); a, b = shapely.STRtree(G).query(G, predicate='intersects'); m = (area[a] < area[b]) | ((area[a] == area[b]) & (a > b)); a, b = a[m], b[m]
    for k in np.unique(a[shapely.area(shapely.intersection(G[a], G[b])) > .25 * area[a]]): sites[every[k][0]][2][every[k][1]] = False  # drawn twice in the maps, or a part of the larger one, whose surveyed roof has it already
    os.makedirs(out + '/campuses', exist_ok=True); total, lost = 0, []
    for kind, name in FILES.items():
        T, H, M, N, A, W, C, new, F, FK, O = [], [], [], [], [], [], [], [], [], [], []; ids = []
        for s, B, keep in sites:
            if (s.get('typ') or s['kind']) != kind: continue
            ids.append(s['id']); ox, oy = s['xy']; g = np.array([shapely.affinity.translate(b[0], -ox, -oy) for b in B], object); tree = shapely.STRtree(g); size = shapely.area(g); L = s['layers']() if 'layers' in s else read(os.path.join(folder, files[s['id']])); L.pop('Recreation', None); told = share.get(s['id']); L = {k: v for k, v in L.items() if k in SOLID} if told else L; mine = [[] for _ in B]; title = want[s['id']]['name']
            x, y = tree.query(g, predicate='intersects'); m = x < y; x, y = x[m], y[m]; m = shapely.area(shapely.intersection(g[x], g[y])) > .7 * np.maximum(size[x], size[y]); twins = list(zip(x[m], y[m]))
            for layer, (p, c) in L.items():
                at = shapely.points(p[..., :2].mean(1) / Q); i, j = tree.query(at, predicate='intersects') if rows_ is None else tree.query_nearest(at, max_distance=1.5); o = np.argsort(-size[j], kind='stable'); w = np.full(len(p), -1); w[i[o]] = j[o]; w = np.repeat(np.arange(len(B)), told[layer]) if told else runs(w, len(B), twins)
                if len(w) != len(p): raise SystemExit(f'{title}: {layer} is not divided as its list says')
                for k in np.unique(w): m = w == k; mine[k].append((p[m], c[m], np.full(int(m.sum()), GLASS if layer == 'Glazing' else WALL)))
            for k, (b, d, r) in enumerate(B):
                if not keep[k] or not mine[k]: continue
                p, c, w = (np.concatenate([x[n] for x in mine[k]]) for n in range(3))
                if 'remake' in s:
                    if (own := s['remake'](k, p, c, w)) is None: continue
                    p, c, w = own
                top = p[..., 2].max() / Q
                if r and r[0] == 'pitched' and abs(top - r[3]) > .1: p = p.copy(); p[..., 2] = np.round(p[..., 2] * ((r[2] + r[3]) / 2 / top))  # made flat, and as tall as someone guessed: as tall as the survey has it
                mid = np.round((p[..., :2].min((0, 1)) + p[..., :2].max((0, 1))) / 2).astype('i4'); p = p - [*mid, 0]
                if np.abs(p).max() > 32767: raise SystemExit(f'{title}: a building wider than a kilometre')
                roof = shapely.affinity.translate(shapely.union_all([sound(shapely.from_wkb(v[0])) for v in r[1]]), -ox, -oy).intersection(g[k]).area if r and r[0] == 'flat' else size[k]; e = p / Q; e = e[np.cross(e[:, 1] - e[:, 0], e[:, 2] - e[:, 0])[:, 2] > .04]; seen_ = ground(p / Q); own = shapely.affinity.translate(g[k], *(-mid / Q)); a_ = seen_.intersection(own).area
                if len(B) > 1 and (a_ < .9 * roof or not told and seen_.area - a_ > max(6., .1 * size[k])): lost.append((title, d[0], round(size[k]), round(a_ / size[k], 2), round(roof / size[k], 2))); continue  # what is here is not this building, or not all of it: the map's own stays
                if a_ < .98 * size[k]: O.append((len(N), shapely.to_wkb(own)))  # a court or a roof of slats is open in the survey: nothing else stands there
                T.append(p.astype('i2')); H.append(c); W.append(w); N.append(len(p)); M.append(len(ids) - 1); A.append(inv(ox + mid[0] / Q, oy + mid[1] / Q)); C.append(called((d[1] or '').strip(), title)); new.append(not d[6] or d[6] in ('NAIP trace', 'OSM outline'))
            for p, c, w, own in s.get('pieces', ()):
                mid = np.round((p[..., :2].min((0, 1)) + p[..., :2].max((0, 1))) / 2).astype('i4'); T.append((p - [*mid, 0]).astype('i2')); H.append(c); W.append(w); N.append(len(p)); M.append(len(ids) - 1); A.append(inv(ox + mid[0] / Q, oy + mid[1] / Q)); C.append(own); new.append(False)
            for sport, x, y, *r in s.get('fields', ()): F.append((*inv(x, y), *r)); FK.append(sport)
            for _, sport, f in s.get('sports', ()):
                sport = next((SPORTS[v] for v in sport.split(';') if v in SPORTS), None); r = rectangle(shapely.from_wkb(f)) if sport else None
                if r: F.append((*inv(*r[:2]), *r[2:])); FK.append(sport)
        if not T: continue
        ink, c = np.unique(np.concatenate(H), axis=0, return_inverse=True); f = f'{out}/campuses/{name}.npz'
        np.savez_compressed(f, ids=np.array(ids), p=np.concatenate(T), c=c.ravel().astype('u2'), ink=ink, made=np.concatenate(W).astype('u1'), n=np.array(N, 'i4'), of=np.array(M, 'i4'), at=np.array(A, 'f8'), name=np.array(C), new=np.array(new, 'u1'), outline=np.array([(k, len(b)) for k, b in O], 'i4').reshape(-1, 2), wkb=np.frombuffer(b''.join(b for _, b in O), 'u1'), field=np.array(F, 'f8').reshape(-1, 6), sport=np.array(FK, 'U16')); total += os.path.getsize(f)
        print(f'{name}: {len(ids)} campuses, {len(N)} buildings, {sum(N)} triangles, {len(F)} fields, {os.path.getsize(f) // 1024} KB')
    print(f'{total / 1e6:.1f} MB in all; {len(lost)} buildings left as the map has them, whose model could not be told from its neighbours', *lost, sep='\n  ')

# -------------------------------------------------------------- the lines of a field

def lines(sport, a, b):
    """The lines of a field of this size (its half sides in metres, the short one first) as [[(across, along), ...], ...], or nothing where it is not one field of its kind."""
    w, h = 2 * a, 2 * b; box = lambda x, y, u, v: [(x, y), (u, y), (u, v), (x, v), (x, y)]; ring = lambda x, y, r, f=0., t=360., n=20: [(x + r * math.cos(math.radians(f + (t - f) * k / n)), y + r * math.sin(math.radians(f + (t - f) * k / n))) for k in range(n + 1)]
    if sport == 'football' and 44 < w < 72 and 92 < h < 125:  # 160 by 360 feet, a line at every five yards
        k = min(1, a / 24.39, b / 54.87); x, y = 24.39 * k, 54.87 * k; return [box(-x, -y, x, y)] + [[(-x, v * 4.572 * k), (x, v * 4.572 * k)] for v in range(-10, 11)]
    if sport == 'soccer' and 36 < w < 95 and 55 < h < 130 and w / h > .45:
        x, y = a - min(2, .04 * w), b - min(2, .04 * h); k = min(1, x / 32); r = 9.15 * k; return [box(-x, -y, x, y), [(-x, 0), (x, 0)], ring(0, 0, r)] + [box(-u * k, e * y, u * k, e * (y - v * k)) for e in (-1, 1) for u, v in ((20.16, 16.5), (9.16, 5.5))]
    if sport == 'tennis' and 9.5 < w < 19 and 21.5 < h < 41:
        k = min(1, a / 5.485, b / 11.885); x, y, s, v = 5.485 * k, 11.885 * k, 4.115 * k, 6.4 * k; return [box(-x, -y, x, y), [(-s, -y), (-s, y)], [(s, -y), (s, y)], [(-s, -v), (s, -v)], [(-s, v), (s, v)], [(0, -v), (0, v)], [(-x, 0), (x, 0)]]
    if sport == 'pickleball' and 5.5 < w < 11 and 12.3 < h < 20:
        k = min(1, a / 3.05, b / 6.7); x, y, v = 3.05 * k, 6.7 * k, 2.13 * k; return [box(-x, -y, x, y), [(-x, -v), (x, -v)], [(-x, v), (x, v)]] + [[(0, e * v), (0, e * y)] for e in (-1, 1)]
    if sport == 'volleyball' and 8.9 < w < 17 and 17.9 < h < 28: return [box(-4.5, -9, 4.5, 9), [(-4.5, 0), (4.5, 0)], [(-4.5, -3), (4.5, -3)], [(-4.5, 3), (4.5, 3)]]
    if sport == 'beach volleyball' and 8.9 < w < 24 and 15.5 < h < 36: k = min(1, a / 4.2, b / 8.2); return [box(-4 * k, -8 * k, 4 * k, 8 * k), [(-4 * k, 0), (4 * k, 0)]]
    if sport == 'baseball':  # from home plate, the first of it: a is half the way between two bases, b as far as the foul lines go. What lies on the earth of the infield; the rest is "outfield"
        s, e = w / 2 ** .5, min(b, 2.05 * w) / 2 ** .5; base = lambda x, y: [(x - .25, y), (x + .25, y)]; return [[(d, abs(d)), (g * e, e)] for d, g in ((-.7, -1), (.7, 1))] + [base(-s, s), base(s, s), base(0, 2 * s), base(0, .67 * w), base(0, 0)]
    if sport == 'outfield': e = min(b, 2.05 * w) / 2 ** .5; return [[(g * e, e), (g * b / 2 ** .5, b / 2 ** .5)] for g in (-1, 1)] if b > 2.2 * w else []
    if sport == 'basketball' and 8 < w < 20 and w / h >= .72 and h < 20:  # half a court, with its one hoop
        k = min(1, a / 7.8, b / 6.6); x, y = 7.62 * k, 6.4 * k; f = y - 5.8 * k; hoop = y - 1.6 * k; r = 6.02 * k; return [box(-x, -y, x, y), box(-1.83 * k, y, 1.83 * k, f), ring(0, f, 1.83 * k, 180, 360, 10), [(-r, y)] + ring(0, hoop, r, 180, 360, 16) + [(r, y)]]
    if sport == 'basketball' and 9 < w < 21 and 17 < h < 36 and .42 < w / h < .72:
        k = min(1, a / 7.8, b / 13); x, y = 7.62 * k, 12.8 * k; f = y - 5.8 * k; hoop = y - 1.6 * k; out = [box(-x, -y, x, y), [(-x, 0), (x, 0)], ring(0, 0, 1.83 * k)]
        for e in (-1, 1): r = 6.02 * k; out += [box(-1.83 * k, e * y, 1.83 * k, e * f), [(u, e * v) for u, v in ring(0, f, 1.83 * k, 180, 360, 10)], [(-r, e * y)] + [(u, e * v) for u, v in ring(0, hoop, r, 180, 360, 16)] + [(r, e * y)]]
        return out
    return []

# -------------------------------------------------------------- for the bake

class Building:
    __slots__ = 'name', 'site', 'id', 'x', 'n', 'z', 'top', 'solid', 'whole', 'tile', 'run', 'new', 'more'  # solid: what its roofs cover; whole: its outline, with the courts in it

def parts(ms, most=1000.):
    """Buildings in groups no wider than one model may be: it keeps a corner as its offset from the model's own middle, up to 512 m."""
    b = np.array([m.solid.bounds for m in ms]); lo, hi = b[:, :2].min(0), b[:, 2:].max(0); k = int(np.argmax(hi - lo))
    if (hi - lo)[k] <= most or len(ms) < 2: return [ms]
    mid = (b[:, k] + b[:, k + 2]) / 2; o = np.argsort(mid, kind='stable'); at = int(np.argmax(np.diff(mid[o]))) + 1; return parts([ms[i] for i in o[:at]], most) + parts([ms[i] for i in o[at:]], most)  # across the widest gap

class Campuses:
    """What stands on the campuses of a city, but for what has a model of its own already (taken: outlines)."""
    def __init__(s, folder, fwd, height, taken=()):
        s.all, s.fields, s.tiles = [], [], collections.defaultdict(list); s.on = os.path.exists(folder + '/campuses.json'); s.p, s.c = np.zeros((0, 3, 3), 'i2'), np.zeros((0, 4), 'u1')
        if not s.on: return
        P, C, start = [], [], 0; none = shapely.STRtree(list(taken)) if len(taken) else None
        for f in FILES.values():
            f = f'{folder}/campuses/{f}.npz'
            if not os.path.exists(f): continue
            kind_ = os.path.basename(f)[:-4]; d = np.load(f); p, ink, c, made = d['p'], d['ink'], d['c'], d['made']; P.append(p); C.append(np.column_stack([ink[c], made])); ends = np.cumsum(d['n']); X, N = (np.asarray(v, float) for v in fwd(d['at'][:, 0], d['at'][:, 1]))
            had = [m.solid for m in s.all]; twin = shapely.STRtree(had); q = p / Q; w = d['wkb'].tobytes(); o = np.concatenate([[0], np.cumsum(d['outline'][:, 1])]); whole = {int(k): shapely.from_wkb(w[o[i]:o[i + 1]]) for i, (k, _) in enumerate(d['outline'])}
            for k, (name, of, new) in enumerate(zip(d['name'], d['of'], d['new'])):
                a, b = int(ends[k] - d['n'][k]), int(ends[k]); m = Building(); m.id = str(d['ids'][of]); m.name, m.site, m.new, m.x, m.n, m.run, m.more = str(name), kind_ if kind_ in ('churches', 'parks', 'golf') else m.id, bool(new), float(X[k]), float(N[k]), (start + a, start + b), []; m.solid = shapely.affinity.translate(ground(q[a:b]), m.x, m.n); m.whole = shapely.affinity.translate(whole[k], m.x, m.n).union(m.solid) if k in whole else m.solid
                if m.solid.is_empty or none is not None and sum(taken[j].intersection(m.solid).area for j in none.query(m.solid, predicate='intersects')) > .02 * m.solid.area: continue
                if any(had[j].intersection(m.solid).area > .25 * min(had[j].area, m.solid.area) for j in twin.query(m.solid, predicate='intersects')): continue
                c_ = shapely.get_coordinates(m.solid); m.z = float(height(c_[:, 0], c_[:, 1]).min()); m.top = float(q[a:b, :, 2].max()); m.tile = math.floor(m.x / 1000), math.floor(m.n / 1000); s.all.append(m); s.tiles[m.tile].append(m)
            start += len(p); x, n = fwd(d['field'][:, 0], d['field'][:, 1]) if len(d['field']) else ([], []); s.fields += [(str(k), float(u), float(v), *map(float, r[2:])) for k, u, v, r in zip(d['sport'], x, n, d['field'])]
        s.p, s.c = np.concatenate(P), np.concatenate(C); s.tree = shapely.STRtree([m.whole for m in s.all]); s.spots = shapely.STRtree([Point(f[1], f[2]).buffer(math.hypot(*f[3:5]) + math.hypot(*f[5:7])) for f in s.fields])
    def near(s, g): return [s.all[k] for k in s.tree.query(g, predicate='intersects')] if s.on else []
    def lift(s, x, n, shapes):
        """Put something flat on the roof here: [(outline about (0, 0), colour, how far above the roof)]. Whether there is a roof."""
        for k in s.tree.query(Point(x, n), predicate='intersects') if s.on else []:
            m = s.all[k]; q = s.p[slice(*m.run)] / Q; e, g = q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]; w = np.array([x - m.x, n - m.n]) - q[:, 0, :2]; d = e[:, 0] * g[:, 1] - e[:, 1] * g[:, 0]; d[np.abs(d) < 1e-6] = np.inf
            u, v = (w[:, 0] * g[:, 1] - w[:, 1] * g[:, 0]) / d, (e[:, 0] * w[:, 1] - e[:, 1] * w[:, 0]) / d; on = (u >= 0) & (v >= 0) & (u + v <= 1) & np.isfinite(d)
            if not on.any(): continue
            z = float((q[:, 0, 2] + u * e[:, 2] + v * g[:, 2])[on].max())
            for g, c, up in shapes:
                for p in shapely.get_parts(g):
                    r = [np.asarray(h.coords)[:-1, :2] for h in (p.exterior, *p.interiors)]; a = np.concatenate(r); t = a[earcut.triangulate_float64(a, np.cumsum([len(h) for h in r]).astype('u4')).reshape(-1, 3)]; e_, g_ = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]; t = np.where((e_[:, 0] * g_[:, 1] - e_[:, 1] * g_[:, 0] < 0)[:, None, None], t[:, ::-1], t)
                    m.more.append((np.concatenate([t + [x - m.x, n - m.n], np.full((*t.shape[:2], 1), z + up)], -1), np.tile([*c, WALL], (len(t), 1)).astype('u1')))
            m.top = max(m.top, z + max(up for *_, up in shapes)); return True
        return False
    def named(s, tx, ty): return [(*m.solid.buffer(6. if m.site == 'golf' else 0.).bounds, m.z, m.z + m.top, m.name) for m in s.tiles.get((tx, ty), ()) if m.top > 1.5]  # a picnic table is no building, and a click on the green beside it finds the flag
    def floors(s, areas):
        """What these areas [(outline, kind)] are made of where it is not what their kind is: {index: material}, a hard court, or sand."""
        if not s.on or not s.fields: return {}
        k = [i for i, a in enumerate(areas) if a[1] == 'pitch']; f = [f for f in s.fields if f[0] in FLOORS]
        if not k or not f: return {}
        i, j = shapely.STRtree([areas[i][0] for i in k]).query(shapely.points([(v[1], v[2]) for v in f]), predicate='intersects'); part = np.array([4 * abs(f[a][3] * f[a][6] - f[a][4] * f[a][5]) * .91 / areas[k[b]][0].area for a, b in zip(i, j)]); all_ = np.bincount(j, part, len(k))
        return {k[b]: FLOORS[f[a][0]] for a, b, q in zip(i, j, part) if .8 < q < 1.3 or .8 < all_[b] < 1.3}  # one court, or several in one outline
    def earthen(s, areas):
        """Which of these areas have bare earth or sand in them that only a photograph shows: fields of baseball, with their infield, and of volleyball, which is played on grass or on sand: {index}."""
        k = [i for i, a in enumerate(areas) if a[1] == 'pitch'] if s.on else []; f = [f for f in s.fields if f[0] in ('baseball', 'volleyball')] if s.on else []
        return {k[b] for b in shapely.STRtree([areas[i][0].buffer(3) for i in k]).query(shapely.points([(v[1] + v[5] * .3, v[2] + v[6] * .3) for v in f]), predicate='intersects')[1]} if k and f else set()
    def paint(s, g):
        """The lines of the fields that touch this ground: [(line, width, what they lie on)]: 16 is grass, 32 a court, 56 earth."""
        out = []
        for k in s.spots.query(g, predicate='intersects') if s.on and s.fields else []:
            sport, x, n, ax, an, bx, bn = s.fields[k]; a, b = math.hypot(ax, an), math.hypot(bx, bn)
            if not a or not b: continue
            u, v = np.array([ax, an]) / a, np.array([bx, bn]) / b
            out += [(LineString([(x + p * u[0] + q * v[0], n + p * u[1] + q * v[1]) for p, q in L]), .125 if sport in COURTS else .2, 32 if sport in COURTS else 56 if part in EARTH else 16) for part in ((sport, 'outfield') if sport == 'baseball' else (sport,)) for L in lines(part, a, b)]
        return out
    def marks(s, tx, ty):
        """What stands in a tile, campus by campus, as landmarks.sections takes it."""
        by = collections.defaultdict(list); out = []
        for m in s.tiles.get((tx, ty), ()): by[m.site].append(m)  # the churches of a tile are one, what stands in its parks another, and its flags
        for site, ms in [(k, q) for k, v in sorted(by.items()) for q in parts(v)]:
            box = np.array([m.solid.bounds for m in ms]); at = np.array([(box[:, 0].min() + box[:, 2].max()) / 2, (box[:, 1].min() + box[:, 3].max()) / 2, min(m.z for m in ms)]); P, C = [], []
            for m in ms: p = s.p[slice(*m.run)] / Q; p[..., 2] = np.where(p[..., 2] < .01, -4., p[..., 2]); P.append(p + np.array([m.x, m.n, m.z]) - at); C.append(s.c[slice(*m.run)]); P += [q + np.array([m.x, m.n, m.z]) - at for q, _ in m.more]; C += [c for _, c in m.more]  # its walls go on into the ground, which falls away from under some of them
            P, C = np.concatenate(P), np.concatenate(C); nn = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]); l = np.linalg.norm(nn, axis=1); k = l > 1e-6; P, C, nn = P[k], C[k], nn[k] / l[k][:, None]
            if np.abs(P).max() > 511.9: raise ValueError(f'{site} in tile {tx}_{ty} reaches further than a model may')
            V = np.column_stack([np.round(P.reshape(-1, 3) * Q), np.round(np.repeat(nn, 3, 0) * 127), np.repeat(C, 3, 0)]).astype('i4'); V, i = np.unique(V, axis=0, return_inverse=True); a = type('Mark', (), {})(); a.name, a.site = '', True; a.of = sorted({m.name for m in ms if m.name}); a.x, a.n, a.z = at
            a.p, a.nn, a.c, a.i, a.move, a.secs, a.top = V[:, :3] / Q, V[:, 3:6] / 127, np.column_stack([V[:, 6:], np.zeros(len(V), int)]).astype('u1'), i.reshape(-1, 3).astype('u4'), np.zeros((0, 3)), 0., float(V[:, 2].max() / Q); out.append(a)
        return out

if __name__ == '__main__':
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from geo import CITY_DIR, inv
    pack(sys.argv[1], CITY_DIR, inv)
