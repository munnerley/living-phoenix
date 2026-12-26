"""Real buildings in a model's clothes, for where a model is a plain box and the building is not.

  dress.py <geo folder> <folder of .glb files>    makes cities/<CITY>/landmarks/<model>.npz for each entry of landmarks.json that has "dress"

The walls follow the mapped outline and rise to every roof the survey measured, while the colours, the rhythm of the windows, the fins and the eaves
are the model's. Beside what landmarks.py reads, such an entry has: "dress", the kind of front it has (one of FRONTS); "from" [[lat, lon], ...], a point in
each outline that belongs to it, or "ring" [[lat, lon], ...], its outline where the maps have it wrong; and, where wanted, "part" [[lat, lon], ...], a ring around the share of the outline that is meant; "tall", its height in
metres where the survey is older than the building; "tiers" [[from, to, [[lat, lon], ...]], ...], the same for one that steps back as it rises, each piece with its
ring, or without one where it is the whole outline; "more", pieces like these beside what the survey knows, for a wing that is newer; "over" [[metres, [[lat, lon], ...]], ...], rings where a road goes under it, with this much room; "mast" [lat, lon, metres], an aerial on the roof that is as high as this above the ground; "pool" [[[lat, lon], ...], ...], water beside it. Its "at" is where the middle of its outline comes, as this prints it."""
import json, math, os, sys
import numpy as np, shapely, mapbox_earcut as earcut
import landmarks
from landmarks import GLASS, MATT, Q
from roofs import measure

# storey in metres, what the windows are (a band, or panes so many metres apart), metres between fins and how deep they stand out, a ledge over the windows, posts at the corners
FRONTS = {'dorm': (3.22, 3.5, 0, 0, False, True), 'heritage': (4.25, 4.6, 0, 0, False, False), 'brick': (4.25, 4.6, 0, 0, False, False), 'field': (4.25, 4.6, 0, 0, False, False), 'plant': (4.25, 4.6, 0, 0, False, False),
          'modern': (4.25, 0, 0, 0, True, False), 'lab': (4.25, 0, 4.6, .25, True, False), 'work': (4.25, 0, 0, 0, True, False), 'art': (4.25, 0, 0, 0, True, False), 'tower': (4.25, 0, 4.6, .25, True, False),
          'frame': (4.25, 0, 4.6, .25, False, True), 'blades': (4.25, 0, 1.6, .5, False, True), 'copper': (4.25, 0, 1.6, .5, False, False), 'tooker': (4.25, 0, 1.6, .5, False, False), 'deck': (3., 0, 7., .4, False, False),
          'silo': (0, 0, 0, 0, False, False)}
linear = lambda c: tuple(round(255 * ((int(c[i:i + 2], 16) / 255 + .055) / 1.055) ** 2.4) for i in (0, 2, 4))
CREAM, STONE, PALE, STEEL, TILE, WATER, PANEL, DARK = map(linear, ('e9e0ce', 'd3c8b6', 'b5b7ae', '86918a', 'a76d57', '78b5bb', '51646b', '897e70'))

def look(path):
    """The colours of a model: its walls (not the dark behind the open floors of a car park), its glass, its flat roof."""
    area = [{}, {}, {}]
    for _, _, meshes in landmarks.glb(path)[0]:
        for p, n, c, i in meshes:
            t = i.reshape(-1, 3).astype(int); T = p[t].astype(float); a = np.linalg.norm(np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]), axis=1) / 2; up = n[t[:, 0], 1]; c = c[t[:, 0], :3].astype(int)
            glass = (c[:, 2] >= c[:, 1]) & (c[:, 1] > c[:, 0]) & (c[:, 2] > 1.35 * c[:, 0]) & (c[:, 2] < 75)
            for k, m in enumerate(((abs(up) < .3) & ~glass & (abs(c - np.array(DARK)).max(1) > 4), (abs(up) < .3) & glass, (up > .9) & ~glass & (T[..., 1].min(1) > 2))):
                for q, w in zip(map(tuple, c[m].tolist()), a[m]): area[k][q] = area[k].get(q, 0) + w
    return [max(d, key=d.get) if d else e for d, e in zip(area, (STONE, linear('63757c'), CREAM))]

class Made:
    """Flat pieces, each with its colour and what it is made of. x east, y north, z up."""
    def __init__(s): s.t, s.c, s.m = [], [], []
    def tri(s, T, c, m=MATT): T = np.asarray(T, float).reshape(-1, 3, 3); s.t.append(T); s.c.append(np.tile(c, (len(T), 1))); s.m.append(np.full(len(T), m))
    def quad(s, a, b, c, d, col, m=MATT): s.tri([a, b, c, a, c, d], col, m)
    def wall(s, a, b, z0, z1, col, m=MATT): s.quad((*a, z0), (*b, z0), (*b, z1), (*a, z1), col, m)
    def flat(s, p, z, col, m=MATT):
        for g in shapely.get_parts(p):
            if g.geom_type != 'Polygon' or g.area < .01: continue
            r = [np.asarray(q.coords)[:-1, :2] for q in (g.exterior, *g.interiors)]; v = np.concatenate(r); t = earcut.triangulate_float64(v, np.cumsum([len(q) for q in r]).astype('u4')).reshape(-1, 3); T = v[t]
            u, w = T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]; back = u[:, 0] * w[:, 1] - u[:, 1] * w[:, 0] < 0; T[back] = T[back][:, ::-1]; s.tri(np.concatenate([T, np.full(T.shape[:2] + (1,), z)], -1), col, m)
    def block(s, p, z0, z1, col, top=None):
        for a, b in edges(p): s.wall(a, b, z0, z1, col)
        s.flat(p, z1, top or col)
    def pack(s):
        """As landmarks.pack has it: corners that no two are alike, in steps of 1/64 m."""
        T, C, M = np.concatenate(s.t), np.concatenate(s.c), np.concatenate(s.m); n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); a = np.linalg.norm(n, axis=1); ok = a > 1e-4; T, C, M, n = T[ok], C[ok], M[ok], n[ok] / a[ok, None]
        V = np.column_stack([np.round(T.reshape(-1, 3) * Q), np.repeat(np.round(n * 127), 3, 0), np.repeat(C, 3, 0), np.repeat(M, 3), np.zeros(len(T) * 3)]).astype('i4'); V, I = np.unique(V, axis=0, return_inverse=True); I = I.reshape(-1, 3)
        I = I[(I[:, 0] != I[:, 1]) & (I[:, 1] != I[:, 2]) & (I[:, 0] != I[:, 2])]; return dict(p=V[:, :3].astype('i2'), n=V[:, 3:6].astype('i1'), c=V[:, 6:].astype('u1'), i=I.astype('u4'), move=np.zeros((0, 3)), secs=0.)

def edges(p):
    """The sides of a shape, each with the outside on its right."""
    for g in shapely.get_parts(p):
        if g.geom_type != 'Polygon': continue
        g = shapely.geometry.polygon.orient(g)
        for r in (g.exterior, *g.interiors):
            c = np.asarray(r.coords)[:, :2]
            for a, b in zip(c, c[1:]):
                if np.hypot(*(b - a)) > .05: yield a, b
def tidy(p, tol=.35):
    q = p.simplify(tol); return q if q.geom_type == 'Polygon' and q.is_valid else p
def obb(p):
    c = np.asarray(shapely.geometry.polygon.orient(shapely.minimum_rotated_rectangle(p)).exterior.coords)[:4, :2]; a, b = np.hypot(*(c[1] - c[0])), np.hypot(*(c[2] - c[1]))
    return (np.roll(c, -1, axis=0), b, a, a * b) if a < b else (c, a, b, a * b)

def front(M, a, b, z0, z1, kind, wall, glass, along):
    """One side of a building between two heights: its wall, and the model's windows and fins on it."""
    storey, gap, fins, deep, ledge, posts = FRONTS[kind]; L = float(np.hypot(*(b - a))); d = (b - a) / L; out = np.array([d[1], -d[0]]); at = lambda u, o=0.: a + d * u + out * o; curtain = kind == 'tower'
    M.wall(a, b, z0, z1, glass if curtain else wall, GLASS if curtain else MATT); h = z1 - z0
    if h < 2.6 or L < 1.6: return
    n = max(1, round(h / storey)); sh = h / n; end = min(.034 * L + .12, .6); bright = tuple(min(74, round(v * 1.3)) for v in glass) if curtain else glass
    for j in range(n):
        lo, hi = z0 + (j + .24) * sh, z0 + (j + .77) * sh
        if not gap:
            M.wall(at(end, .05), at(L - end, .05), lo, hi, bright, GLASS)
            if ledge and L > 4: p, q, r, s = at(end / 2), at(L - end / 2), at(L - end / 2, .36), at(end / 2, .36); M.quad((*p, hi + .2), (*s, hi + .2), (*r, hi + .2), (*q, hi + .2), STONE); M.wall(s, r, hi, hi + .2, STONE); M.quad((*p, hi), (*q, hi), (*r, hi), (*s, hi), STONE)
        elif not (kind in ('field', 'plant') and abs(d @ along) < .7) and L > 2.2:
            k = max(1, round(L / gap)); w = .18 if kind == 'dorm' else .107
            for i in range(k): M.wall(at((i + w) / k * L, .05), at((i + 1 - w) / k * L, .05), lo, hi, glass, GLASS)
    if fins and L > 3:
        k = max(1, round(L / fins)); foot = z0 + (min(h * .31, 3.5) if fins < 2 and z0 < .1 else 0); half = .13
        for u in np.linspace(.03, .97, k + 1) * L:
            p, q, r, s = at(u - half), at(u + half), at(u + half, deep), at(u - half, deep); c = wall if fins < 2 else STEEL if curtain else CREAM
            M.wall(s, r, foot, z1, c); M.wall(p, s, foot, z1, c); M.wall(r, q, foot, z1, c)
    if posts and L > 20:
        for u in (.025 * L, .975 * L): p, q, r, s = at(u - .4), at(u + .4), at(u + .4, .45), at(u - .4, .45); M.wall(s, r, z0, z1, wall); M.wall(p, s, z0, z1, wall); M.wall(r, q, z0, z1, wall)

def eaves(M, p, z, col, up=.4, down=.39, wide=.14):
    """A band around the top of a wall, standing a little proud of it."""
    for a, b in edges(p):
        d = (b - a) / np.hypot(*(b - a)); o = np.array([d[1], -d[0]]); a1, b1, a2, b2 = a + o * wide - d * wide, b + o * wide + d * wide, a - o * .16, b - o * .16
        M.wall(a1, b1, z - down, z + up, col); M.quad((*a1, z + up), (*b1, z + up), (*b2, z + up), (*a2, z + up), col); M.wall(b2, a2, z - .05, z + up, col); M.quad((*a, z - down), (*b, z - down), (*b1, z - down), (*a1, z - down), col)

def units(M, p, z, along):
    """Air handlers in the middle of a roof with room for them."""
    l = shapely.maximum_inscribed_circle(p); c, r = np.asarray(l.coords)[0, :2], l.length
    if r < 5: return
    k = min(5, int(r / 2.2)); side = np.array([-along[1], along[0]])
    for i in range(k): m = c + along * (i - (k - 1) / 2) * 3.65; q = shapely.Polygon([m + along * u + side * v for u, v in ((-1.3, -1.8), (1.3, -1.8), (1.3, 1.8), (-1.3, 1.8))]); M.block(q, z, z + 1.07, PALE, CREAM)

def mast(M, c, z0, z1):
    """An aerial on a roof: four thin legs drawing together, and what ties them."""
    n = max(3, round((z1 - z0) / 2.5)); at = lambda z: 1.3 - .8 * (z - z0) / (z1 - z0); q = [np.array(v) for v in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    for i in range(n):
        a, b = z0 + (z1 - z0) * i / n, z0 + (z1 - z0) * (i + 1) / n; r, s = at(a), at(b)
        for u, v in zip(q, q[1:] + q[:1]):
            M.block(shapely.box(*(c + u * (r + s) / 2 - .09), *(c + u * (r + s) / 2 + .09)), a, b, STEEL); e, f = c + u * s, c + v * s; M.wall(e, f, b - .16, b, STEEL); M.wall(f, e, b - .16, b, STEEL)

def garage(M, p, levels, wall, along):
    """Open floors behind parapets, and panels on posts over the top one."""
    top = min(hi for _, lo, hi in levels if lo < .1); n = max(2, round(top / 3)); inner = p.buffer(-.9, join_style='mitre'); M.block(inner, 0, top - .9, DARK); side = np.array([-along[1], along[0]])
    for z in np.linspace(.12, top - .8, n + 1):
        for a, b in edges(p): M.wall(a, b, z, z + .74, wall)
        M.flat(p.difference(inner), z + .74, wall); M.flat(p.difference(inner), z, wall)
    M.flat(inner, top - .06, wall)
    for a, b in edges(p):
        L = np.hypot(*(b - a))
        for u in np.linspace(.03, .97, max(1, round(L / 7)) + 1) if L > 5 else (): m = a + (b - a) * u; M.block(shapely.box(*(m - .4), *(m + .4)), 0, top + .3, wall)
    for q, lo, hi in levels:
        if lo < .1: continue
        o = np.asarray(q.centroid.coords)[0]; reach = np.hypot(q.bounds[2] - q.bounds[0], q.bounds[3] - q.bounds[1])
        for v in np.arange(-reach, reach, 9.6):  # rows of panels along the longer way
            for g in shapely.get_parts(q.buffer(-2).intersection(shapely.Polygon([o + along * s * reach + side * t for s, t in ((-1, v), (1, v), (1, v + 8), (-1, v + 8))]))):
                if g.geom_type != 'Polygon' or g.area < 40: continue
                M.block(g, hi - .28, hi, PANEL, PANEL); M.flat(g, hi - .28, PANEL); e = shapely.LineString([o - along * reach + side * (v + 4), o + along * reach + side * (v + 4)]).intersection(g)
                for l in shapely.get_parts(e):
                    for u in np.arange(3, l.length, 12): m = np.asarray(l.interpolate(u).coords)[0]; M.block(shapely.box(*(m - .15), *(m + .15)), top - .1, hi - .28, STEEL)

def drums(box):
    """The plan of a grain elevator: two rows of round bins that touch, for a box."""
    c, a, b, _ = box; o = c.mean(0); u, v = (c[1] - c[0]) / a, (c[2] - c[1]) / b; n = max(2, round(2 * a / b)); at = lambda x, y: o + u * x + v * y
    return shapely.union_all([shapely.Point(at(((i + .5) / n - .5) * a, s * b / 4)).buffer(max(a / n / 2, b / 4) * 1.02, quad_segs=5) for i in range(n) for s in (-1, 1)] + [shapely.Polygon([at(x * a * (n - 1) / n / 2, y * b / 4) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))])])

def hipped(M, co, z0, z1, hip, col, over=.45):
    """A roof with a ridge along its box, coming down at the ends as well by the share "hip"."""
    c = co + (co - co.mean(0)) / np.abs(co - co.mean(0)).max() * over; m1, m2 = (c[1] + c[2]) / 2, (c[3] + c[0]) / 2; d = m2 - m1; r1, r2 = (*(m1 + d * hip), z1), (*(m2 - d * hip), z1); a, b, e, f = ((*q, z0) for q in c)
    M.quad(a, b, r1, r2, col); M.quad(e, f, r2, r1, col); M.tri([b, e, r1], col); M.tri([f, a, r2], col); M.flat(shapely.Polygon(c), z0, col)

def is_tree(g, p, green):
    """Whether a raised piece of a roof is a tree that hangs over its edge: a ragged shape there that is partly green in the photograph."""
    a, b, c, d = g.bounds; x, n = np.meshgrid(np.arange(a + .25, c, .5), np.arange(b + .25, d, .5)); m = shapely.contains_xy(g, x, n)
    return g.area < 160 and m.any() and g.area < .75 * shapely.minimum_rotated_rectangle(g).area and g.boundary.intersection(p.boundary.buffer(.6)).length > .3 * g.length and green(x[m], n[m]) > .12
def boxed(g):
    """A small piece of roof that is nearly a box as one, with as much area."""
    r = shapely.minimum_rotated_rectangle(g); k = g.area / r.area; return shapely.affinity.scale(r, math.sqrt(k), math.sqrt(k)) if .6 < k < .97 and g.area < 160 else g

def make(spec, outline, laser, path):
    """The packed model of one building, its outline given in metres around its middle, and "laser" its survey in the same."""
    wall, glass, roof = look(path); kind = spec['dress']; M = Made(); far = 0.
    for p in shapely.get_parts(outline):
        box = obb(p); along = box[0][1] - box[0][0]; along = along / np.hypot(*along); q = tidy(p); told = 'tall' in spec or '_tiers' in spec; m = ('flat', [(r, lo, hi) for ring, lo, hi in spec['_tiers'] for r in shapely.get_parts(p if ring is None else ring.intersection(p)) if r.area > 20]) if '_tiers' in spec else ('flat', [(p, 0., spec['tall'])]) if 'tall' in spec else measure(laser, p, box)
        if m is None: raise SystemExit(f"{spec['name']}: the survey shows no building here; give its height as \"tall\"")
        low = 0. if told else laser.lift(p)  # the survey counts from the lowest ground, a landmark from the higher
        if m[0] == 'pitched':
            round_ = 4 * math.pi * p.area / p.length ** 2 > .97; _, co, eave, ridge, hip = m; eave -= low; ridge -= low
            for a, b in edges(q): front(M, a, b, 0, eave, kind, wall, glass, along)
            if round_:  # a drum under a shallow dome
                c, r = np.asarray(p.centroid.coords)[0], math.sqrt(p.area / math.pi); w = np.linspace(0, 2 * math.pi, 33)
                for t0, t1 in zip((0, .3, .6, .85), (.3, .6, .85, 1.)):
                    rise = lambda t: eave + (ridge - eave) * math.sin(t * math.pi / 2); at = lambda t, v: (*(c + (r + .3) * math.cos(t * math.pi / 2) * np.array([math.cos(v), math.sin(v)])), rise(t))
                    for u, v in zip(w, w[1:]): M.quad(at(t0, u), at(t0, v), at(t1, v), at(t1, u), roof)
            else: hipped(M, co, eave, ridge, hip, TILE if kind == 'heritage' else roof)
            continue
        L = [(boxed(tidy(g)) if lo else tidy(g), max(0., lo - low) if lo else 0., hi - low) for g, lo, hi in m[1] if not (lo and is_tree(g, p, laser.green))] + [(r, lo, hi) for ring, lo, hi in spec.get('_more', []) for r in shapely.get_parts(ring.intersection(p)) if r.area > 20]
        if kind == 'deck': garage(M, q, L, wall, along); continue
        if kind == 'silo':
            for g, lo, hi in L: M.block(g if lo else drums(box), lo, hi, wall, roof)
            continue
        for k, (g, lo, hi) in enumerate(L):
            if lo > 0 and g.area < 60 and hi - lo > 12: mast(M, np.asarray(g.centroid.coords)[0], lo, hi); print(f"  a mast on {spec['name']}, {hi - lo:.0f} m"); continue
            small = lo > 0 and (g.area < 160 or hi - lo < 2.6)  # plant on the roof, or a parapet
            under = [(q, z) for ring, z in spec.get('_over', []) if lo < .1 and hi > z + 1 and (q := ring.intersection(g)).area > 2]; span = lambda a, b: g.boundary.distance(shapely.Point((a + b) / 2)) < .05  # else a side of the way through
            for q, z in under:
                for a, b in edges(q):
                    if span(a, b): front(M, a, b, z, hi, kind, wall, glass, along)
                M.flat(q, z, STONE); M.t[-1] = M.t[-1][:, ::-1]
            for a, b in edges(g.difference(shapely.union_all([q for q, _ in under])) if under else g):
                if under and not span(a, b): M.wall(a, b, 0, max(z for _, z in under), wall); continue
                if small: M.wall(a, b, lo - .3, hi, STONE)
                else: front(M, a, b, lo, hi, kind, wall, glass, along)
            M.flat(g, hi, roof if not small else CREAM); eaves(M, g, hi, *((TILE, .15, .6, .5) if kind == 'heritage' and not small else (CREAM if kind in ('modern', 'lab', 'tower') or small else wall,)))
            if not small and (free := g.difference(shapely.union_all([o.buffer(.5) for o, z, _ in L[k + 1:] if z >= hi - .5]))).area > 150: units(M, max(shapely.get_parts(free), key=lambda s: s.area), hi, along)
    for x, n, top in spec.get('_mast', []): mast(M, np.array([x, n]), max([hi for g, _, hi in L if g.intersects(shapely.Point(x, n))], default=0.), top)
    for ring in spec.get('_pool', []): M.block(ring.buffer(1.2, join_style='mitre'), 0, .3, CREAM); M.flat(ring, .36, WATER)
    return M.pack()

class Survey:
    """The laser survey as seen from a point: measure() asks it for heights around there."""
    def __init__(s, heights, photos, x, n): s.h, s.photos, s.x, s.n = heights, photos, x, n
    def at(s, x, n): return s.h.at(np.asarray(x) + s.x, np.asarray(n) + s.n)
    def green(s, x, n):
        """The share of these points where the photograph is greener than anything else."""
        if s.photos is None: return 0.
        c = np.nan_to_num(s.photos.at(x + s.x, n + s.n)); return float(((c[:, 1] > c[:, 0] * 1.02) & (c[:, 1] > c[:, 2] * 1.02)).mean())
    def lift(s, p):
        """How far the higher ground beside a building is above the lowest within it."""
        a, b, c, d = p.bounds; x, n = np.meshgrid(np.arange(a + .5, c), np.arange(b + .5, d)); m = shapely.contains_xy(p, x, n); low = s.at(x[m], n[m])[1]; return float(np.nanpercentile(low, 85) - np.nanmin(low)) if np.isfinite(low).any() else 0.

def outlines(geo, city):
    """Every mapped building, and those that bake.json adds to the maps, in metres."""
    import duckdb
    from geo import fwd
    to = lambda c: np.column_stack(fwd(c[:, 0], c[:, 1])); f = f'{city}/bake.json'; more = json.load(open(f, encoding='utf8')).get('buildings', []) if os.path.exists(f) else []
    g = shapely.transform(shapely.from_wkb([bytes(r[0]) for r in duckdb.execute(f"select wkb from '{geo}/overture/building.parquet'").fetchall()]), to)
    return np.concatenate([g, [shapely.Polygon(to(np.array(b['ring'], float)[:, ::-1]), [to(np.array(r, float)[:, ::-1]) for r in b.get('holes', [])]) for b in more]]) if more else g

if __name__ == '__main__':
    from geo import CITY_DIR, fwd
    from roofs import Heights
    from aerial import Photos
    geo, folder = sys.argv[1:3]; photos = Photos(f'{geo}/aerial') if os.path.isdir(f'{geo}/aerial') else None; files = {f[:-4].lower(): os.path.join(folder, f) for f in os.listdir(folder) if f.lower().endswith('.glb')}; laser = Heights(f'{geo}/lidar-fine', f'{geo}/lidar'); G = outlines(geo, CITY_DIR); tree = shapely.STRtree(G); total = 0
    ring = lambda r: shapely.Polygon(np.column_stack(fwd(np.array(r, float)[:, 1], np.array(r, float)[:, 0]))); os.makedirs(f'{CITY_DIR}/landmarks', exist_ok=True)
    for s in json.load(open(f'{CITY_DIR}/landmarks.json', encoding='utf8')):
        if 'dress' not in s or s['model'] not in files: continue
        x, n = (float(v) for v in fwd(s['at'][1], s['at'][0])); g = [ring(s['ring'])] if 'ring' in s else []
        for la, lo in s.get('from', []):
            k = tree.query(shapely.Point(*fwd(lo, la)), predicate='intersects')
            if not len(k): raise SystemExit(f"{s['name']}: no outline at {la}, {lo}")
            g += [shapely.make_valid(q) for q in G[k]]
        g = shapely.union_all(g); g = g.intersection(ring(s['part'])) if 'part' in s else g; here = lambda q: shapely.affinity.translate(q, -x, -n)
        d = make({**s, '_pool': [here(ring(r)) for r in s.get('pool', [])], '_mast': [(float(fwd(s['mast'][1], s['mast'][0])[0]) - x, float(fwd(s['mast'][1], s['mast'][0])[1]) - n, s['mast'][2])] if 'mast' in s else [], '_over': [(here(ring(r)), z) for z, r in s.get('over', [])], '_more': [(here(ring(t[2])), *t[:2]) for t in s.get('more', [])], **({'_tiers': [(here(ring(t[2])) if len(t) > 2 else None, *t[:2]) for t in s['tiers']]} if 'tiers' in s else {})}, here(g), Survey(laser, photos, x, n), files[s['model']]); out = f"{CITY_DIR}/landmarks/{s['model']}.npz"; np.savez_compressed(out, **d); total += len(d['i'])
        print(f"{s['name']}: {len(d['i'])} triangles, {d['p'][:, 2].max() / Q:.1f} m high, {os.path.getsize(out) // 1024} KB")
    print(total, 'triangles in all')
