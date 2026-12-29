"""Bake a city into quantized binary tiles for the renderer, from worldwide data: OpenStreetMap, Overture Maps and
open elevation tiles. Adapted from the bake in github.com/seanhorgan/living-kerry and living-dublin (MIT).
The place comes from cities/<CITY>/city.json; what only a local knows comes from the optional bake.json and
areas.geojson beside it (see docs/NEW_CITY.md).

  web/public/city/
    meta.json                     frame constants, tile list, labels, areas
    height.bin                    int16 (1/16 m) terrain grid
    g/{x}_{y}.bin                 ground, 1 km
    f/{x}_{y}.bin                 ground, 4 km far LOD
    b/{x}_{y}.bin  m/  l/         buildings: full, mid, far (4 km)
    t/{x}_{y}.bin                 trees + street lights
"""
import sys, os, json, struct, pickle, gzip, math, time, collections, traceback, re, functools, itertools
import numpy as np, shapely, mapbox_earcut as earcut
from shapely.geometry import box, Polygon
from shapely import STRtree
from shapely.ops import substring
from scipy import ndimage
from rasterio.features import rasterize
from rasterio.transform import Affine
from multiprocessing import Pool
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from geo import *
import airfields, campuses, codec, crossings, crowns, gates, golf, infrastructure, junctions, landmarks, lanes, mouths, roadlines, traffic
from aerial import Photos, roof_code
from roofs import Heights, measure, surface

GEO, OUT = sys.argv[1], sys.argv[2]
# what only someone local knows, all optional: {"fresh": [names of dammed or fresh water], "dense": [area names], "landmarks": [[regex, style, tint]]}
BAKE = json.load(open(os.path.join(CITY_DIR, 'bake.json'), encoding='utf8')) if os.path.exists(os.path.join(CITY_DIR, 'bake.json')) else {}
# 'core', or, in a city already baked, what to bake again: boxes of tile numbers "x0,y0,x1,y1;...", widened to whole 4 km squares, or 'infrastructure', the squares that infrastructure.json touches, or 'lines', the middle lines of the roads alone, which takes a few minutes and changes nothing else
ONLY = sys.argv[3] if len(sys.argv) > 3 else ''
GROUND = len(sys.argv) > 4 and sys.argv[4] == 'ground'  # the ground alone, near and far: the buildings of a city already baked stand as they are, and its trees and lamps but for those that would be in a lane
for k_, f_, by_ in (('junctions', '/osm/crossings.pkl', 'osm_crossings.py'), ('traffic', '/traffic/counts.json', 'fetch_traffic.py')):  # without them the map would lose its crossings, or its traffic, and say nothing
    if BAKE.get(k_) and not os.path.exists(GEO + f_): sys.exit(f'{GEO}{f_} is missing: bake.json asks for "{k_}", so run {by_} first (tools/bake/world.sh does)')
# aerial photographs, if bake.json names a service under "aerial" and fetch_aerial.py has been run: roofs and fields take their colours
PHOTOS = Photos(GEO + '/aerial') if BAKE.get('aerial') and os.path.isdir(GEO + '/aerial') else None
LASER = Heights(GEO + '/lidar-fine', GEO + '/lidar') if BAKE.get('lidar') and os.path.isdir(GEO + '/lidar') else None  # the finer of the two where there are both
Q = 16.0
for d in 'gfbmlt': os.makedirs(f'{OUT}/{d}', exist_ok=True)
MAT = {k: i for i, k in enumerate(['land', 'park', 'wood', 'grass', 'pitch', 'cemetery', 'golf', 'beach', 'wetland', 'rock', 'residential', 'commercial', 'industrial', 'campus', 'railyard', 'construction', 'parking', 'plaza', 'aerodrome', 'apron', 'pier', 'seawall', 'track', 'playground', 'scrub', 'reserve', 'pool', 'sidewalk', 'footpath', 'service', 'street', 'avenue', 'highway', 'runway', 'taxiway', 'rail', 'breakwater', 'water', 'deckside', 'busway', 'concourse', 'paint', 'court', 'fairway', 'green', 'tee', 'bunker', 'rough'])}
t0 = time.time()
def log(*a): print(f'[{time.time() - t0:6.1f}]', *a, flush=True)

# ------------------------------------------------------------------ inputs
L = pickle.load(open(GEO + '/osm/layers.pkl', 'rb'))
def filled(g):
    """Whether the photographs show water here, which is dark in the infrared as no dry ground is."""
    c = PHOTOS.cut(g, 1) if PHOTOS is not None else None; return c is None or not c[1].any() or float(np.median(c[0][c[1]][:, 3])) < .35
GOLF = golf.Golf(CITY_DIR, GEO, fwd, L['area'], L['water'], filled); L['area'], L['water'] = GOLF.areas, GOLF.water  # what is painted on its golf courses (golf.json, golf.py)
import duckdb
con = duckdb.connect()
ov = con.execute(f"select subtype, class, name, is_salt, wkb from '{GEO}/overture/water.parquet' where subtype not in ('physical','human_made')").fetchall()
ocean = [to_local(shapely.from_wkb(bytes(r[4]))) for r in ov if r[0] == 'ocean']
ocean = [g if g.is_valid else g.buffer(0) for g in ocean]
inland = [(g, n) for g, w, n, s, td in L['water'] if g.area > 200 and w not in ('wastewater',)]
big_ocean = shapely.union_all(ocean) if ocean else Polygon()
shapely.prepare(big_ocean)
piers = [g for g, k, fl in L['pier'] if fl != 'yes' and g.area > 20]
log('water', len(ocean), len(inland), 'piers', len(piers))

# ------------------------------------------------------------------ roads
WIDTH = {0: 3.7, 1: 3.6, 2: 3.5, 3: 3.4, 4: 3.2, 5: 3.0, 6: 2.8, 7: 3.0, 8: 2.0, 9: 2.4}
DEFL = {0: 2, 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 1, 7: 2, 8: 1, 9: 1}
def lane_count(s, d):
    try: return max(1, min(6, int(float(s.split(';')[0]))))
    except Exception: return d
ROADS, REFS, TUNNELS = [], [], []  # REFS: the route numbers of each road
for g, c, link, br, tn, ly, name, ln, ow, svc, ref, sw, hw, ms, lit in L['road']:
    if tn: TUNNELS.append((g, c)); continue
    one = ow in ('yes', '1', '-1')
    d = 1 if link else (DEFL[c] if (not one or c in (0,)) else max(1, DEFL[c] - (1 if c > 3 else 0)))
    n = lane_count(ln, d); w = n * WIDTH[c]
    if c == 5: w = max(w, 4.8 if one else 6.4); w += 1.4 if not one else 1.8
    if c in (2, 3, 4) and not link: w += 1.4
    if c == 0 or c == 1: w += 2.0
    if c == 6: w = 3.0 if svc in ('driveway', 'parking_aisle', 'alley', 'drive-through') else 4.2
    if c == 8: w = 2.4 if hw in ('cycleway',) else 1.8
    if c == 7: w = 5.0
    mat = {0: 'highway', 1: 'highway', 2: 'avenue', 3: 'avenue', 4: 'street', 5: 'street', 6: 'service', 7: 'plaza', 8: 'footpath', 9: 'footpath'}[c]
    if hw == 'busway': mat = 'busway'
    try: lyr = int(float(ly))
    except Exception: lyr = 0
    if hw == 'footway' and g.length < 4: continue
    ROADS.append((g, c, MAT[mat], w, br, lyr, one, n, name, link, lit)); REFS.append(ref)
MOUTHS = mouths.spots(CITY_DIR, fwd) if LASER else []  # where a freeway goes underground: the roads that do so end at a wall
_cut, FRONTS = mouths.find(MOUTHS, LASER, [(r[0], r[1], r[3], r[4]) for r in ROADS], TUNNELS)
for k, g in _cut.items(): ROADS[k] = (g, *ROADS[k][1:])
rd_tree = STRtree([r[0] for r in ROADS])
RAILS = [(g, k, br, tn, n, s) for g, k, br, tn, ly, n, s, u in L['rail'] if not tn]
rl_tree = STRtree([r[0] for r in RAILS])
FIELD = airfields.Airfields(CITY_DIR, fwd)  # what is painted on its airfields (airfields.json), and how wide their runways are
RUN = [(g, k, *(FIELD.runway(g, max(w, 30)) if k == 'runway' else (w, 'taxiway'))) for g, k, w in ((g, k, float(w) if w.replace('.', '').isdigit() else 45 if k == 'runway' else 22) for g, k, _, w in L['runway'])]
rn_tree = STRtree([r[0] for r in RUN])
TREELESS = airfields.treeless(L['area'], [(r[0], r[2]) for r in RUN])  # the ground of its airports
log('roads', len(ROADS), 'rails', len(RAILS), 'runways', len(RUN))

# height grid: smooth DTM from Terrarium, water filled from nearest shore
dtm = np.load(GEO + '/ras/dtm10f.npy'); H10, W10 = dtm.shape; N_END = (TY1 + 1) * TILE
T10 = Affine(10, 0, GX0, 0, -10, N_END)
wet_geoms = [g for g in ocean + [g for g, _ in inland] if not g.is_empty]
wet = rasterize([(g, 1) for g in wet_geoms], out_shape=dtm.shape, transform=T10, dtype='u1', all_touched=True).astype(bool) if wet_geoms else np.zeros(dtm.shape, bool)
pier_r = rasterize([(g, 1) for g in piers], out_shape=dtm.shape, transform=T10, dtype='u1').astype(bool) if piers else np.zeros_like(wet)
wet &= ~pier_r
dtm[pier_r & (dtm < 2.2)] = 2.6
if wet.any() and (~wet).any():
    idx = ndimage.distance_transform_edt(wet, return_distances=False, return_indices=True)
    land10 = dtm[idx[0], idx[1]]
else:
    land10 = dtm.copy()
land10 = ndimage.gaussian_filter(land10, 0.9)
land10 = np.maximum(land10, 1.15)
gx = GX0 + np.arange(GW) * CELL; gn = GN0 + np.arange(GH) * CELL
HG = ndimage.map_coordinates(land10, np.meshgrid((N_END - gn) / 10 - .5, (gx - GX0) / 10 - .5, indexing='ij'), order=1, mode='nearest').astype('f4')
HG = np.round(HG * Q) / Q
LOWG = ndimage.minimum_filter(ndimage.gaussian_filter(HG, 1), 13); LOWG = ndimage.gaussian_filter(LOWG, 4)
log('height grid', HG.shape, float(HG.min()), float(HG.max()))
def bil(G, x, n):
    fx = np.clip((np.asarray(x) - GX0) / CELL, 0, GW - 1.001); fn = np.clip((np.asarray(n) - GN0) / CELL, 0, GH - 1.001)
    i, j = fx.astype(int), fn.astype(int); a, b = fx - i, fn - j
    return (G[j, i] * (1 - a) + G[j, i + 1] * a) * (1 - b) + (G[j + 1, i] * (1 - a) + G[j + 1, i + 1] * a) * b
FINE = None  # the ground in finer steps, about those mouths
def height(x, n): z = bil(HG, x, n); return z if FINE is None else FINE.over(z, x, n, False)
HG = np.round(landmarks.ground(HG, landmarks.load(CITY_DIR, fwd, height, lambda m: 'level' in m), LASER, GX0, GN0, CELL) * Q) / Q; HG = np.round(infrastructure.ground(HG, CITY_DIR, fwd, LASER, GX0, GN0, CELL) * Q) / Q
HG = np.round(infrastructure.fit(HG, CITY_DIR, fwd, LASER, [(r[0], r[1], r[3], r[4], r[5]) for r in ROADS], GX0, GN0, CELL) * Q) / Q

# water levels: lakes, ponds and anything the city lists as fresh stay level; water open to the sea follows the tide
def water_level(g):
    b = shapely.get_coordinates(g.exterior if g.geom_type == 'Polygon' else g.geoms[0].exterior); h = height(b[:, 0], b[:, 1]) if len(b) else np.array([2.])
    p10, p60 = np.percentile(h, [8, 60]); return float(p10), float(p60)
FRESH = ('Lake', 'Pond', 'Reservoir', 'Lough', 'Loch', 'Lac ', 'Lago') + tuple(BAKE.get('fresh', []))
def fresh(n): return any(k in (n or '') for k in FRESH)
W_ITEMS = []; DAMS = infrastructure.dams(CITY_DIR, fwd) if LASER else []
for g, n in inland:
    for p in shapely.get_parts(g):
        lo, hi = water_level(p); tidal = False
        if not big_ocean.is_empty and lo < 2.2 and p.area > 3000 and p.distance(big_ocean) < 15:
            tidal = p.buffer(10).intersection(big_ocean).area > 20
        lvl = None if (hi - lo > 5 and p.area > 60000) else max(0.6, lo - 0.5)
        lvl = next((v for c, _, v in DAMS if v and p.area > 30000 and p.distance(c) < 15), lvl)  # what a dam holds back is level
        W_ITEMS.append((p, lvl, tidal and not fresh(n), n))
HELD = {k for k, w in enumerate(W_ITEMS) if any(v and w[1] == v for _, _, v in DAMS)}
if DAMS: HG = np.round(infrastructure.feet(HG, DAMS, GX0, GN0, CELL) * Q) / Q
if MOUTHS: FINE = mouths.Fine(HG, MOUTHS, LASER, [(r[0], r[1], r[3], r[4], r[5]) for r in ROADS], infrastructure.beds, GX0, GN0, CELL, FRONTS); log('mouths', len(FRONTS), 'fine cells', len(FINE.Z))
names = [w[3] for w in W_ITEMS if w[2]]; log('tidal inland polys', len(names), [x for x in names if x][:20])
wt_geo = [w[0] for w in W_ITEMS]
ocean_parts = [p for g in ocean for p in shapely.get_parts(g)]
wt_tree, oc_tree, pier_tree = STRtree(wt_geo), STRtree(ocean_parts), STRtree(piers)
area_order = ['residential', 'commercial', 'industrial', 'campus', 'aerodrome', 'railyard', 'cemetery', 'reserve', 'park', 'golf', 'wetland', 'wood', 'scrub', 'grass', 'beach', 'rock', 'construction', 'parking', 'apron', 'plaza', 'track', 'pitch', 'playground', 'pool']
DESERT = CITY.get('ground') == 'desert'
if DESERT: L['area'] = [(g, 'reserve' if c == 'park' and g.area > 1e6 else c, n, s) for g, c, n, s in L['area']]  # a park of a square kilometre is open desert, not lawn
AREAS = sorted([(p, c) for g, c, n, s in L['area'] for p in shapely.get_parts(g) if p.geom_type == 'Polygon' and p.area > 20], key=lambda a: (area_order.index(a[1]), -a[0].area))
ar_tree = STRtree([a[0] for a in AREAS])
log('areas', len(AREAS))

# bridge deck profiles: smooth gentle arch above terrain/water (no LiDAR HAG needed)
def profile(g, br, cl=3):
    ll = g.length; m = max(2, int(math.ceil(ll / 8)) + 1); s = np.linspace(0, ll, m)
    p = shapely.get_coordinates(shapely.line_interpolate_point(g, s)); z = height(p[:, 0], p[:, 1])
    if not br: return s, p, z
    u = s / max(ll, 1e-6)
    arch = np.sin(u * math.pi) * min(3.8 if cl <= 2 else 2.2, max(0.8, ll * 0.04))
    return s, p, z + np.maximum(arch, 0.1 + 0.5 * np.minimum(1, np.minimum(s, ll - s) / min(14, ll / 2)))  # level with the road at both its ends
PROF = {}
for i, r in enumerate(ROADS):
    if r[4]: PROF[('r', i)] = list(profile(r[0], True, r[1]))
for i, r in enumerate(RAILS):
    if r[2]: PROF[('t', i)] = list(profile(r[0], True, 2))
log('bridges', sum(1 for k in PROF if k[0] == 'r'), sum(1 for k in PROF if k[0] == 't'))

# ------------------------------------------------------------------ mesh helpers
class Mesh:
    def __init__(s): s.v = []; s.a = []; s.i = []; s.n = 0
    def add(s, xyz, attr, idx):
        s.v.append(xyz); s.a.append(attr); s.i.append(np.asarray(idx, 'i8').reshape(-1) + s.n); s.n += len(xyz)
    def arrays(s, ox, on):
        if not s.n: return None
        v = np.concatenate(s.v); a = np.concatenate(s.a); i = np.concatenate(s.i).astype('u4')
        p = np.empty((len(v), 4), 'i2'); p[:, 0] = np.clip(np.round((v[:, 0] - ox) * Q), -32767, 32767); p[:, 1] = np.clip(np.round(v[:, 2] * Q), -32767, 32767)
        p[:, 2] = np.clip(np.round(-(v[:, 1] - on) * Q), -32767, 32767); p[:, 3] = np.clip(v[:, 3], -32767, 32767)
        return p, a.astype('u1'), i
def write(path, head, secs):
    body = b''; tab = {}
    for k, a in secs.items():
        if a is None: continue
        b = np.ascontiguousarray(a).tobytes(); tab[k] = [len(body), a.size, a.dtype.str[1:], int(a.shape[-1]) if a.ndim > 1 else 1]; body += b + b'\0' * (-len(b) % 4)
    h = json.dumps({**head, 's': tab}, separators=(',', ':'), ensure_ascii=True).encode(); h += b' ' * (-len(h) % 4)
    d = struct.pack('<4sI', b'LBT1', len(h)) + h + body
    with open(path + '.gz', 'wb') as f: f.write(gzip.compress(d, 6))
def secs(prefix, mesh, ox, on):
    r = mesh.arrays(ox, on)
    if r is None: return {}
    p, a, i = r
    if len(p) < 65536: i = i.astype('u2')
    return {prefix + 'p': p, prefix + 'a': a, prefix + 'i': i}
def tri_poly(p):
    ext = np.asarray(p.exterior.coords)[:-1, :2]; rings = [ext] + [np.asarray(r.coords)[:-1, :2] for r in p.interiors]
    v = np.concatenate(rings); e = np.cumsum([len(r) for r in rings]).astype('u4')
    return v, earcut.triangulate_float64(v, e).reshape(-1, 3)
def polys(g):
    if g is None or g.is_empty: return
    for p in shapely.get_parts(g):
        if p.geom_type == 'Polygon' and p.area > 0.05: yield p
        elif p.geom_type == 'GeometryCollection': yield from polys(p)
def grid_cells(x0, n0, size, k):
    s = size / k; i, j = np.meshgrid(np.arange(k), np.arange(k)); i, j = i.ravel(), j.ravel(); c = shapely.box(x0 + i * s, n0 + j * s, x0 + (i + 1) * s, n0 + (j + 1) * s)
    return FINE.cells(c) if FINE is not None and abs(s - CELL) < 1e-6 else c
def drawn(x, n):
    """The ground as it is drawn: a cell is two flat triangles (drape), which is not quite height() where the ground twists."""
    fx = np.clip((np.asarray(x) - GX0) / CELL, 0, GW - 1.001); fn = np.clip((np.asarray(n) - GN0) / CELL, 0, GH - 1.001)
    i, j = fx.astype(int), fn.astype(int); a, b = fx - i, fn - j; p, q, r, s = HG[j, i], HG[j, i + 1], HG[j + 1, i], HG[j + 1, i + 1]
    z = np.where(a + b < 1, p + (q - p) * a + (r - p) * b, s + (r - s) * (1 - a) + (q - s) * (1 - b)); return z if FINE is None else FINE.over(z, x, n, True)
def drape(mesh, g, cells, ctree, mat, hf, rnd=0, rgb=None, road=False):
    """An area on the ground. road: it has to hide what lies under it, so it may dip nowhere beneath the ground, not even by the few centimetres a lawn may."""
    at = [mat, 128, 0, rnd] if rgb is None else [mat, *rgb]
    for p in polys(g):
        hit = ctree.query(p, predicate='intersects')
        if not len(hit): continue
        shapely.prepare(p)
        full = shapely.covers(p, cells[hit]); part = cells[hit[~full]]  # the cells along a tile's border are whole ones too
        if hf is drawn and len(part):  # what covers part of a cell keeps to the cell's two triangles, or it is not the ground its neighbours and the roads lie on
            v = shapely.get_coordinates(part).reshape(-1, 5, 2)[:, :4]; z = drawn(v[..., 0], v[..., 1]); bent = np.abs(z[:, 0] - z[:, 1] + z[:, 2] - z[:, 3]) > (.01 if road else .08)
            part = np.concatenate([part[~bent], shapely.polygons(v[bent][:, [0, 1, 2]]), shapely.polygons(v[bent][:, [0, 2, 3]])])
        for c in hit[full]:
            v = shapely.get_coordinates(cells[c])[:4]; z = hf(v[:, 0], v[:, 1])
            mesh.add(np.column_stack([v, z, np.zeros(4)]), np.tile(at, (4, 1)), [0, 1, 2, 0, 2, 3])
        for q in shapely.intersection(p, part):
            for r in polys(q):
                try: v, t = tri_poly(r)
                except Exception: continue
                if not len(t): continue
                A = v[t]; cr = (A[:, 1, 0] - A[:, 0, 0]) * (A[:, 2, 1] - A[:, 0, 1]) - (A[:, 1, 1] - A[:, 0, 1]) * (A[:, 2, 0] - A[:, 0, 0])
                t = np.where((cr < 0)[:, None], t[:, ::-1], t)
                z = hf(v[:, 0], v[:, 1]); mesh.add(np.column_stack([v, np.ceil(z * Q - .01) / Q if road else z, np.zeros(len(v))]), np.tile(at, (len(v), 1)), t)
@functools.lru_cache(None)
def fields(k):
    """What the photographs show of a piece of farmland or grass: its parts, each with its colour as bytes. Of a park, a golf course or a ball field: the whole of it, as it is drawn without them, and what in it is bare. Of a running track: what in it is grass; one that is grass all over is a field with a path around it. Always of the whole area, so that tiles agree along their edges."""
    p, c = AREAS[k]; ball = k in EARTHEN and k not in FLOORS
    if PHOTOS is not None and c == 'track': share, green = PHOTOS.turf(p); return in_bytes(PHOTOS.worn(p if p.is_valid else p.buffer(0)) if share > LAWN else [(p, None)] + green)
    if PHOTOS is None or not (ball or c in ('park', 'golf') and p.area > 600 or c == 'grass' and p.area >= 4000): return []
    p = p if p.is_valid else p.buffer(0); got = PHOTOS.fields(p) if c == 'grass' else [(p, None)] + (PHOTOS.bare(p, 1, 40) if ball else PHOTOS.bare(p, survey=LASER))
    return in_bytes(got)
def in_bytes(got): return [(q, None if rgb is None else [int(np.clip(round(float(v) * 255), 1, 255)) for v in rgb]) for q, rgb in got]
LAWN = .8  # how much of a running track is grass if it is no track
@functools.lru_cache(None)
def on_lawn(k):
    """Whether this is a pitch marked out on such a field: its lines are drawn, and the field shows between them as the photograph has it."""
    p, c = AREAS[k]; return PHOTOS is not None and c == 'pitch' and k not in FLOORS and any(AREAS[j][1] == 'track' and AREAS[j][0].intersection(p).area > .9 * p.area and PHOTOS.turf(AREAS[j][0])[0] > LAWN for j in ar_tree.query(p, predicate='intersects'))
def densify(c, step):
    d = np.hypot(*np.diff(c, axis=0).T); n = np.maximum(1, np.ceil(d / step).astype(int)); out = [c[0]]
    for k in range(len(d)):
        for j in range(1, n[k] + 1): out.append(c[k] + (c[k + 1] - c[k]) * (j / n[k]))
    return np.asarray(out)
FOLDS = (lambda p: (p[0] - GX0) / CELL, lambda p: (p[1] - GN0) / CELL, lambda p: (p[0] - GX0 + p[1] - GN0) / CELL)
SPOTS = np.array([(i, j, 4 - i - j) for i in range(5) for j in range(5 - i)]) / 4
def folded(q, steps=1):
    """A triangle cut along every fold of the ground that runs across it. Corners are (x, n, along, across, width)."""
    parts = [q]
    for f in FOLDS:
        out = []
        for p in parts:
            u = [f(a) * steps for a in p]
            for k in range(math.floor(min(u) + 1e-6) + 1, math.ceil(max(u) - 1e-6)):
                lo, hi, hu = [], [], []
                for i, a in enumerate(p):
                    b, ua, ub = p[i - len(p) + 1], u[i], u[i - len(p) + 1]
                    if ua < k + 1e-6: lo.append(a)
                    if ua > k - 1e-6: hi.append(a); hu.append(ua)
                    if min(ua, ub) < k - 1e-6 and max(ua, ub) > k + 1e-6:
                        (c, uc), (d, ud) = sorted(((a, ua), (b, ub))); t = (k - uc) / (ud - uc); m = tuple(v + (w - v) * t for v, w in zip(c, d)); lo.append(m); hi.append(m); hu.append(k)
                out.append(lo); p, u = hi, hu
            out.append(p)
        parts = out
    return parts
def lay(mesh, v, at, idx):
    """A road on the ground: each corner stands on it, and where a fold of the ground would come up through the road, or fall away beneath it, the road folds too. A strip level from edge to edge went under wherever the ground slopes across it."""
    idx = np.asarray(idx).reshape(-1, 3); up = lambda q: np.ceil(drawn(q[:, 0], q[:, 1]) * Q - .01) / Q; v = v.copy(); v[:, 2] = drawn(v[:, 0], v[:, 1])
    P = np.einsum('kc,tcd->tkd', SPOTS, v[idx][..., :3]); bad = np.abs(drawn(P[..., 0], P[..., 1]) - P[..., 2]).max(1) > .04
    fine = np.zeros(len(idx), bool) if FINE is None else FINE.touches(P[..., 0], P[..., 1]).any(1); bad |= fine
    if bad.any() and not bad.all():  # where a fold crosses an edge, the triangles on both sides are cut, or specks of the ground show between them
        at_ = [tuple(q) for q in np.round(v[:, :2] * Q).astype(int).tolist()]; F = np.column_stack([f(v.T) for f in FOLDS]); by = collections.defaultdict(list)
        cross = lambda i, j: any(math.floor(min(a, b) + 1e-6) + 1 < max(a, b) - 1e-6 for a, b in zip(F[i], F[j]))
        for t, q in enumerate(idx.tolist()):
            for i, j in ((q[0], q[1]), (q[1], q[2]), (q[2], q[0])): by[frozenset((at_[i], at_[j]))].append(t)
        go = np.flatnonzero(bad).tolist()
        while go:
            q = idx[go.pop()].tolist()
            for i, j in ((q[0], q[1]), (q[1], q[2]), (q[2], q[0])):
                for t in by[frozenset((at_[i], at_[j]))] if cross(i, j) else ():
                    if not bad[t]: bad[t] = True; go.append(t)
    v[:, 2] = up(v)
    if not bad.all(): mesh.add(v, at, idx[~bad])
    if not bad.any(): return
    seen, tri = {}, []
    for t, f_ in zip(idx[bad], fine[bad]):
        for p in folded([(v[i, 0], v[i, 1], v[i, 3], float(at[i, 1]), float(at[i, 2])) for i in t], mouths.STEPS if f_ else 1):
            n = [seen.setdefault((round(a[0] * Q), round(a[1] * Q), round(a[2]), round(a[3]), round(a[4])), (len(seen), a))[0] for a in p]
            tri += [(n[0], n[i], n[i + 1]) for i in range(1, len(n) - 1) if len({n[0], n[i], n[i + 1]}) == 3]
    C = np.array([a for _, a in seen.values()]); V = np.column_stack([C[:, :2], up(C), np.round(C[:, 2])]); A = np.tile(at[0], (len(C), 1)); A[:, 1] = np.round(C[:, 3]); A[:, 2] = np.round(C[:, 4]); mesh.add(V, A, tri)
def across(c):
    """To the left of a line at each of its points, and by how much further at a bend, so that a strip along it keeps its width."""
    d = np.diff(c, axis=0); u = d / np.maximum(np.hypot(d[:, 0], d[:, 1]), 1e-6)[:, None]; nrm = np.column_stack([-u[:, 1], u[:, 0]]); a = np.vstack([nrm[:1], nrm]); b = np.vstack([nrm, nrm[-1:]])
    m = a + b; ml = np.hypot(m[:, 0], m[:, 1]); m = np.where(ml[:, None] < 0.3, b, m / np.maximum(ml, 1e-6)[:, None]); return m, np.clip(1 / np.maximum((m * b).sum(1), 0.5), 1, 1.8)[:, None]
def inside(v, at, idx, b):
    """Those triangles, cut off at the bounds b."""
    idx = np.asarray(idx).reshape(-1, 3); C = np.column_stack([v, at[:, 1]]); lo = C[idx][..., :2].min(1); hi = C[idx][..., :2].max(1); on = (hi > b[:2]).all(1) & (lo < b[2:]).all(1); full = on & (lo >= b[:2]).all(1) & (hi <= b[2:]).all(1); out, tri, n = [C], [idx[full]], len(C)
    for t in idx[on & ~full]:
        p = [C[i] for i in t]
        for a, sg, m in ((0, 1, b[0]), (0, -1, b[2]), (1, 1, b[1]), (1, -1, b[3])):
            q = []
            for i, c in enumerate(p):
                d = p[i - 1]; u, w = (c[a] - m) * sg, (d[a] - m) * sg
                if u * w < 0: q.append(d + (c - d) * (w / (w - u)))
                if u >= 0: q.append(c)
            p = q
            if len(p) < 3: break
        if len(p) > 2: out.append(np.array(p)); tri.append([(n, n + i, n + i + 1) for i in range(1, len(p) - 1)]); n += len(p)
    C, t = np.concatenate(out), np.concatenate(tri).astype(int); used, back = np.unique(t, return_inverse=True); C = C[used]; A = np.tile(at[0], (len(C), 1)); A[:, 1] = np.round(C[:, 4]); return C[:, :4], A, back.reshape(-1, 3)
def ribbon(mesh, c, w, mat, z=None, info=0, cap=True, along0=0.0, to=None, within=None):
    """A strip along c, w wide, or as wide as w says at each of its points. z: its height at each point of c; without, it lies on the ground. cap: whether its ends are round, or that of each of the two. to: the bounds its round ends stop at. within: the bounds all of it stops at, for a wide one that would leave a wedge out, or in its neighbour, where it crosses a tile's border aslant (c then goes on beyond them, see beyond)."""
    ground, put = z is None, mesh.add
    if ground: z = np.zeros(len(c))
    if ground or within is not None: whole = Mesh(); put = whole.add
    if len(c) < 2: return
    d = np.diff(c, axis=0); ln = np.hypot(d[:, 0], d[:, 1]); ok = ln > 0.02
    if not ok.all():
        keep = np.concatenate([[True], ok]); c, z = c[keep], z[keep]; w = w[keep] if np.ndim(w) else w
        if len(c) < 2: return
        d = np.diff(c, axis=0); ln = np.hypot(d[:, 0], d[:, 1])
    u = d / ln[:, None]; hw = np.broadcast_to(np.asarray(w, float) / 2, len(c)); m, k = across(c); k = k * hw[:, None]
    l, r = c + m * k, c - m * k; s = along0 + np.concatenate([[0], np.cumsum(ln)]); sv = np.mod(s, 8000) * 4
    if s[-1] - s[0] < 8000 and sv[-1] < sv[0]: sv = s * 4 - (s[0] // 8000) * 32000
    N = len(c); w8 = np.minimum(255, np.round(hw * 8).astype(int))
    v = np.empty((2 * N, 4)); v[0::2, :2] = l; v[1::2, :2] = r; v[0::2, 2] = v[1::2, 2] = z; v[0::2, 3] = v[1::2, 3] = sv
    at = np.empty((2 * N, 4)); at[:] = [mat, 0, 0, info]; at[0::2, 2] = at[1::2, 2] = w8; at[0::2, 1] = 0; at[1::2, 1] = 255
    i = np.arange(N - 1) * 2; idx = np.column_stack([i + 1, i + 3, i, i, i + 3, i + 2])
    put(v, at, idx)
    if cap:
        for e, sg, round_ in zip((0, N - 1), (-1, 1), (True, True) if cap is True else cap):
            if not round_: continue
            dirv = u[0 if e == 0 else -1] * sg; nv = np.array([-dirv[1], dirv[0]]); th = np.linspace(0, math.pi, 5)
            pts = c[e] + hw[e] * (np.outer(np.cos(th), nv) * -1 + np.outer(np.sin(th), dirv)); pts = pts if to is None else np.clip(pts, to[:2], to[2:]); V = np.column_stack([pts, np.full(5, z[e]), np.full(5, sv[e])])
            ac = np.tile([mat, 128, w8[e], info], (5, 1)); ac[:, 1] = np.clip(127.5 - 127.5 * np.cos(th) * 1, 0, 255)
            put(V, ac, [0, 1, 2, 0, 2, 3, 0, 3, 4])
    if put == mesh.add: return
    V, A, I = np.concatenate(whole.v), np.concatenate(whole.a), np.concatenate(whole.i)
    if within is not None:
        V, A, I = inside(V, A, I, within)
        if not len(I): return
    if ground: lay(mesh, V, A, I)
    else: mesh.add(V, A, I)
def beyond(bx, w): return bx.buffer(w / 2 + .1, join_style='mitre')
def taken(q, z, me, most=1.2, walk=0., decks=False):
    """How high the lanes of another road lie at each of these points, where that is about the height given; NaN elsewhere. walk: so far beyond its lanes as well, on the pavement of a street; decks: on bridges alone."""
    a, b = rd_tree.query(shapely.points(q), predicate='dwithin', distance=14); low = np.full(len(q), np.nan)
    for k in np.unique(b):
        r = ROADS[k]; d = PROF.get(('r', k))
        if r[1] > (5 if walk else 7) or ('r', k) == me or (decks and (not r[4] or r[4] == 2)): continue
        i = a[b == k]; p = shapely.points(q[i]); t = shapely.line_locate_point(r[0], p); m = (shapely.distance(r[0], p) < r[3] / 2 + (min(walk, .4) if r[1] < 2 else walk)) & (t > 0) & (t < r[0].length); i, t = i[m], t[m]
        if not len(i): continue
        c = shapely.get_coordinates(shapely.line_interpolate_point(r[0], t)); h = height(c[:, 0], c[:, 1]) + .05 if d is None else np.interp(t, d[0], d[2]); m = np.abs(h - z[i]) < most; low[i[m]] = np.fmin(low[i[m]], h[m])
    return low
def runs(on, u, least=4.):
    """The stretches of u where this holds, as pairs, but for the very short: up to halfway to the points on either side where it does not."""
    e = np.flatnonzero(np.diff(np.r_[False, on, False].astype(int))).reshape(-1, 2); mid = np.r_[u[0], (u[1:] + u[:-1]) / 2, u[-1]]; e = [(float(mid[a]), float(mid[b])) for a, b in e]
    return [v for v in e if v[1] - v[0] > min(least, .9 * (u[-1] - u[0]))]
def along(p, z, step=2.):
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]; u = np.linspace(0, s[-1], max(3, int(s[-1] / step) + 2)); q = np.column_stack([np.interp(u, s, p[:, 0]), np.interp(u, s, p[:, 1])]); d = np.gradient(q, axis=0); d /= np.maximum(np.hypot(*d.T), 1e-6)[:, None]; return s, u, q, np.interp(u, s, z), np.column_stack([-d[:, 1], d[:, 0]])
def paths_shown(k, p, z):
    """A path on a bridge, but for what of it lies on the deck of a road: there it is that road's own pavement, mapped a second time."""
    s, u, q, h, _ = along(p, z, 1.); on = np.isfinite(taken(q, h, ('r', k), 1.5, 1.2)); by = taken(q, h, ('r', k), 9., 1.7, True); ride = np.isfinite(by)
    if ride.mean() > .6 and np.median(np.abs(by - h)[ride]) < 3: on |= ride
    if not on.any(): return [(p, z)]
    out = []
    for a, b in runs(~on, u): t = np.r_[a, s[(s > a + .1) & (s < b - .1)], b]; out.append((np.column_stack([np.interp(t, s, p[:, 0]), np.interp(t, s, p[:, 1])]), np.interp(t, s, z)))
    return out
def span(mesh, key, p, z, w, W, mat, skirt=0., walls=False):
    """What carries the lanes of a bridge, w wide: its edges, W from one to the other, its slab, so much below, and its walls. Where the lanes of another road lie beside it at about its height there is no wall, and its edge goes beneath them."""
    s, u, q, h, n = along(p, z); wall, low = [], []; w, W = (np.broadcast_to(np.asarray(v, float), len(s)) for v in (w, W)); w_, W_ = (np.interp(u, s, v)[:, None] for v in (w, W))
    for sg in (1, -1): a = taken(np.concatenate([q + n * sg * W_ / 2, q + n * sg * (W_ + w_) / 4]), np.r_[h, h], key).reshape(2, -1); low.append(np.fmin(*a)); wall.append(runs(np.isnan(low[-1]), u) if walls else [])
    t = np.unique(np.r_[s, *(v for r in wall for v in r), *(u[np.isfinite(v)] for v in low)].round(3)); t = t[np.r_[True, np.diff(t) > .05]]; t[-1] = s[-1]; c = np.column_stack([np.interp(t, s, p[:, 0]), np.interp(t, s, p[:, 1])]); z = np.interp(t, s, z) - .06; W = np.interp(t, s, W); N = len(c)
    if N < 2: return
    m, f = across(c); near = np.abs(t[:, None] - u[None]).argmin(1); sides = [(c + m * sg * W[:, None] / 2 * f, np.fmin(z, low[i][near] - .06)) for i, sg in enumerate((1, -1))]; i = np.arange(N - 1) * 2; V = np.empty((2 * N, 4)); A = np.empty((2 * N, 4)); A[:] = [mat, 0, 0, 0]; A[0::2, 2] = A[1::2, 2] = np.minimum(255, np.round(W * 4)); A[1::2, 1] = 255
    for o, (e, y) in enumerate(sides): V[o::2, :2] = e; V[o::2, 2] = y; V[o::2, 3] = np.mod(t, 8000) * 4
    mesh.add(V, A, np.column_stack([i + 1, i + 3, i, i, i + 3, i + 2]))
    if not skirt: return
    side = np.array([MAT['deckside'], 128, 0, 0])
    for o, (e, y) in enumerate(sides):
        up = np.array([any(a < v < b for a, b in wall[o]) for v in (t[1:] + t[:-1]) / 2])
        for on, g in itertools.groupby(range(N - 1), lambda v: up[v]):
            g = list(g); g = np.arange(g[0], g[-1] + 2); X = np.zeros((2 * len(g), 4)); X[0::2, :2] = X[1::2, :2] = e[g]; X[0::2, 2] = z[g] + .75 if on else y[g]; X[1::2, 2] = z[g] - skirt; j = np.arange(len(g) - 1) * 2
            mesh.add(X, np.tile(side, (len(X), 1)), np.column_stack([j, j + 1, j + 2, j + 1, j + 3, j + 2] if o == 0 else [j, j + 2, j + 1, j + 1, j + 2, j + 3]))
    V = V.copy(); V[0::2, 2] = V[1::2, 2] = z - skirt; V[:, 3] = 0; mesh.add(V, np.tile(side, (2 * N, 1)), np.column_stack([i, i + 3, i + 1, i, i + 2, i + 3]))
def clip_lines(g, bx):
    r = shapely.intersection(g, bx)
    for p in shapely.get_parts(r):
        if p.geom_type == 'LineString' and p.length > 0.1: yield p
        elif p.geom_type in ('MultiLineString', 'GeometryCollection'): yield from clip_lines(p, bx)
def land_water(bx, simp=0):
    oc = shapely.union_all([shapely.intersection(ocean_parts[k], bx) for k in oc_tree.query(bx, predicate='intersects')] or [Polygon()])
    wt, tid = [], []
    for k in wt_tree.query(bx, predicate='intersects'):
        q = shapely.intersection(wt_geo[k], bx)
        if q.is_empty: continue
        (tid if W_ITEMS[k][2] else wt).append((q, k))
    oc = shapely.union_all([oc] + [q for q, _ in tid]); inl = shapely.union_all([q for q, _ in wt] or [Polygon()])
    pr = shapely.union_all([shapely.intersection(piers[k], bx) for k in pier_tree.query(bx, predicate='intersects')] or [Polygon()])
    if simp: oc, inl = oc.simplify(simp), inl.simplify(simp); oc = oc if oc.is_valid else oc.buffer(0); inl = inl if inl.is_valid else inl.buffer(0)
    land = bx.difference(oc).difference(inl)
    return land, oc, inl, wt, pr
def water_foot(wt):
    """How far down the shore must go to meet the water: a steep hill can stand much higher than the lake at its foot."""
    return min((W_ITEMS[k][1] - .5 for q, k in wt if W_ITEMS[k][1] is not None and not q.is_empty), default=np.inf)
def skirt_edges(mesh, g, bx, hf, depth, mat, foot=np.inf, brim=()):
    """The walls down from the edges of g, so deep, or as far as foot where that is lower. brim: [(water, its level)]: beside that water they come up as far as its surface, where the ground does not."""
    x0, n0, x1, n1 = bx.bounds
    for p in polys(g):
        for r in [p.exterior] + list(p.interiors):
            c = np.asarray(shapely.geometry.polygon.orient(Polygon(r)).exterior.coords)[:, :2]
            if r is not p.exterior: c = c[::-1]
            m = (c[1:] + c[:-1]) / 2; e = 0.02
            on = (abs(m[:, 0] - x0) < e) | (abs(m[:, 0] - x1) < e) | (abs(m[:, 1] - n0) < e) | (abs(m[:, 1] - n1) < e)
            k = np.where(~on)[0]
            if not len(k): continue
            a, b = c[k], c[k + 1]; za, zb = hf(a[:, 0], a[:, 1]), hf(b[:, 0], b[:, 1]); n = len(k)
            for w_, l in brim: by = shapely.distance(w_, shapely.linestrings(np.stack([a, b], 1))) < .05; by &= shapely.distance(w_, shapely.points((a + b) / 2)) < .05; za, zb = np.where(by, np.maximum(za, l + .06), za), np.where(by, np.maximum(zb, l + .06), zb)
            V = np.empty((4 * n, 4)); V[:, 3] = 0
            V[0::4] = np.column_stack([a, za, 0 * za]); V[1::4] = np.column_stack([b, zb, 0 * zb]); V[2::4] = np.column_stack([a, np.minimum(za - depth, foot), 0 * za]); V[3::4] = np.column_stack([b, np.minimum(zb - depth, foot), 0 * zb])
            o = np.arange(n) * 4; mesh.add(V, np.tile([mat, 128, 0, 0], (4 * n, 1)), np.column_stack([o, o + 2, o + 1, o + 1, o + 2, o + 3]))

def stretches(s, p, z, most=1000.):
    """A raised road in lengths that each go whole into the tile their middle lies in: a place is kept as its offset from the tile's own middle, and that reaches no further than 2 km."""
    n = int(np.ceil(s[-1] / most)) if s[-1] > 1.5 * most else 1; c = np.searchsorted(s, np.linspace(0, s[-1], n + 1)); return [(s[a:b + 1], p[a:b + 1], z[a:b + 1]) for a, b in zip(c[:-1], c[1:])]
kind = lambda k: min(ROADS[k][7], 15) | (16 if ROADS[k][6] else 0) | (32 if ROADS[k][9] else 0)
def laid(k, lo, hi, bx):
    """Road k from lo to hi within bx: its points, the measure of the first, its width, one number or one for each point, and the lines it has where they are not the usual ones."""
    g = ROADS[k][0]; wide = k in LANES.wide
    for a, b, rows in LANES.cuts(k, lo, hi):
        for p in clip_lines(g if a <= 0 and b >= g.length else substring(g, a, b), bx): c = densify(shapely.get_coordinates(p)[:, :2], 8 if wide else 24); s0 = float(shapely.line_locate_point(g, shapely.points(c[0]))); yield c, s0, LANES.width(k, s0 + lanes.run(c)), rows
def cars(mesh, k, c, s0, w, z=None):
    """The traffic of a road alone, in the lanes it has."""
    m = LANES.names[ROADS[k][2]]; ribbon(mesh, c, junctions.lane(w, m, ROADS[k][7]) * ROADS[k][7], paved(k, MAT[m if m in ('street', 'highway') else 'avenue']), z, kind(k) | crossings.CARS, cap=False, along0=s0 + since(k))
def inked(mesh, k, c, s0, w, rows, high=None):
    """The lines and the traffic of a stretch that has lines of its own (lanes.py), over its bare asphalt. high: how high such places lie, by their measure, where the road is raised."""
    if rows is None: return
    for what, p, x in LANES.paint(k, rows, s0, s0 + float(lanes.run(c)[-1])):
        for p, x in [(p, x)] if high is None else lanes.unlined(p, x, high(x), INFRA.bare if INFRA.on else ()):
            ribbon(mesh, p, crossings.STRIP[LANES.names[ROADS[k][2]]], MAT['paint'], None if high is None else high(x) + .12, {'lane': crossings.LANE, 'middle': crossings.MIDDLE, 'edge': crossings.EDGE}[what], cap=False, along0=float(x[0]) + since(k))
    cars(mesh, k, c, s0, w, None if high is None else high(s0 + lanes.run(c)) + .18)
def aloft(mesh, k, s, p, z, w, mat, info):
    """A raised road with such stretches."""
    high = lambda x: np.interp(x, s, z) + .05
    for a, b, rows in LANES.cuts(k, float(s[0]), float(s[-1])): t = np.r_[a, s[(s > a + .1) & (s < b - .1)], b]; c = np.column_stack([np.interp(t, s, p[:, i]) for i in (0, 1)]); ribbon(mesh, c, LANES.width(k, t), mat, high(t), info if rows is None else crossings.BARE, cap=False, along0=a + since(k)); inked(mesh, k, c, a, LANES.width(k, t), rows, high)
def ground_tile(tx, ty):
    x0, n0 = tx * TILE, ty * TILE; bx = box(x0, n0, x0 + TILE, n0 + TILE)
    if not bx.intersects(LIMIT): return None
    land, oc, inl, wt, pr = land_water(bx)
    for x_ in INFRA.crossings:  # one with a canal beneath a corner of it stands on ground there: the water is painted after the roads
        if x_.core.intersects(inl): q = x_.dry([(ROADS[k][0], ROADS[k][3]) for k in rd_tree.query(x_.core, predicate='intersects') if ('r', k) in PROF]); land = land.union(q.intersection(bx)); inl = inl.difference(q); wt = [(w_.difference(q), k) for w_, k in wt]
    hasland = not land.is_empty and land.area > 1 or pr.area > 1
    if not hasland and inl.area < 1: return None
    cells = grid_cells(x0, n0, TILE, 32); ct = STRtree(cells)
    base, ov_, st, wa = Mesh(), Mesh(), Mesh(), Mesh()
    drape(base, land, cells, ct, MAT['land'], drawn)
    skirt_edges(base, land, bx, drawn, 7, MAT['seawall'], water_foot(wt), [(q, W_ITEMS[k][1]) for q, k in wt if k in HELD])
    po = pr.difference(land).buffer(0)
    pz = lambda x, n: np.maximum(height(x, n), 2.5)
    if not po.is_empty: drape(base, po, cells, ct, MAT['pier'], pz); skirt_edges(base, po, bx, pz, 1.6, MAT['pier'])
    for q, k in wt:
        lvl = W_ITEMS[k][1]; hf = (lambda x, n, l=lvl: np.full(np.shape(x), l)) if lvl is not None else (lambda x, n: np.maximum(bil(LOWG, x, n) - 0.4, 0.75))
        drape(wa, q.buffer(0), cells, ct, MAT['water'], hf)
    seen_land = land if land.area < TILE * TILE - 1 else None
    byc = collections.defaultdict(list)
    for k in ar_tree.query(bx, predicate='intersects'):
        if not on_lawn(k): byc[AREAS[k][1]].append(k)
    for c in area_order:
        for k in sorted(byc.get(c, [])):
            for g, rgb in fields(k) or [(AREAS[k][0], None)]:
                q = shapely.intersection(g, bx)
                if seen_land is not None and not q.is_empty: q = shapely.intersection(q, seen_land)
                drape(ov_, q, cells, ct, MAT[FLOORS.get(k, c) if rgb is None else 'grass'], drawn, rnd=k % 256, rgb=rgb)
    for g, m, info in GOLF.under(bx):
        q = shapely.intersection(g, bx); drape(ov_, q if seen_land is None or q.is_empty else shapely.intersection(q, seen_land), cells, ct, MAT[m], drawn, rnd=info)
    for g, rgb in BEDS:
        if g.intersects(bx): drape(ov_, shapely.intersection(g, bx), cells, ct, MAT['grass'], drawn, rgb=rgb)
    for g, w, on in SITES.paint(bx):  # the lines of the fields and courts of a school or a park: 16 is paint on grass, 32 on a court, 56 on earth or sand
        for p in clip_lines(g, bx): ribbon(ov_, densify(shapely.get_coordinates(p)[:, :2], 8), w, MAT['paint'], None, on, cap=False)
    rk = [k for k in rd_tree.query(bx.buffer(20), predicate='intersects')]
    surf = sorted([k for k in rk if not ROADS[k][4]], key=lambda k: (-ROADS[k][1], k))
    def pieces(k, over, flush):  # a street runs a little into the next tile, or its own sidewalk shows as a hairline across it there: corners are kept to 1/16 m
        g = ROADS[k][0]
        for c, s0, w, rows in laid(k, 0., g.length, bx.buffer(over)): yield c, s0, (s0 < .5 and (k, False) not in flush, s0 + float(lanes.run(c)[-1]) > g.length - .5 and (k, True) not in flush), w, rows  # round only where the road ends: at a tile's border the round end of the sidewalk lay across the street in the next tile
    square = {(f['road'], f['end']) for f in FRONTS}; P = {k: list(pieces(k, .2, square | LANES.flush)) for k in surf}
    for k in surf:
        _, cl, mat, w, _, _, one, nl, _, link, _ = ROADS[k]
        if cl in (2, 3, 4, 5) and not link:
            for c, s0, ends, w, _ in pieces(k, .01, square): ribbon(ov_, c, w + (3.6 if cl < 5 else 2.6), MAT['sidewalk'], None, cap=ends, to=bx.bounds)  # in the next tile it would lie over the street there
    auto = MEETS.near(bx) if MEETS else []; seams = LANES.near(bx); meet = [c for c in INFRA.crossings if c.paved.intersects(bx)]; under = list(meet)  # crossings drawn as they are: their pavements beneath the streets that end there, the rest over them
    wide = bx
    if meet or auto or seams:  # a street along a tile's border, and the round end of one, lie over the next tile too, which may be painted before this one: so does the crossing drawn over them, with its rails and traffic
        e = TILE / 32; wide = box(x0 - e, n0 - e, x0 + TILE + e, n0 + TILE + e); more = grid_cells(x0 - e, n0 - e, TILE + 2 * e, 34); mt = STRtree(more)
    area_ = lambda g, m, i, to=wide: drape(ov_, shapely.intersection(g, to), more, mt, MAT[m], drawn, rnd=i, road=True)
    def line_(g, w, m, i):
        m = BUSY.at(g, MAT[m]) if BUSY and i & crossings.CARS and i != crossings.BARE and m in ('street', 'avenue', 'highway') else MAT[m]
        for p in clip_lines(g, wide): c = densify(shapely.get_coordinates(p)[:, :2], 8); ribbon(ov_, c, w, m, None, i, cap=False, along0=float(shapely.line_locate_point(g, shapely.points(c[0]))))
    for x_ in auto:
        if x_.kind not in ('merge', 'walk'): area_(x_.paved, 'sidewalk', 0, bx)
    joints = collections.defaultdict(list)  # beneath the square ends of two pieces that meet at an angle, over the lesser streets that cross there
    for e in sorted(LANES.flush.intersection((k, end) for k in surf for end in (False, True))): joints[max(ROADS[q[0]][1] for q in (e, LANES.on.get(e, e)) if q[0] in P)].append(e)
    for k in surf + [None]:
        while under and (k is None or ROADS[k][1] <= 5): area_(under.pop().paved, 'sidewalk', 0, bx)
        if k is None: break
        for j, end in joints.pop(ROADS[k][1], ()):
            c = LANES.tip(j, end)
            if bx.covers(shapely.Point(c[1])): ribbon(ov_, c, float(LANES.width(j, np.array(ROADS[j][0].length if end else 0.))), paved(j), None, crossings.BARE, cap=(False, True), to=bx.bounds)
        _, cl, mat, w, _, _, one, nl, _, link, _ = ROADS[k]; info = min(nl, 15) | (16 if one else 0) | (32 if link else 0)
        for c, s0, ends, w, rows in P[k]: ribbon(ov_, c, w, paved(k), None, info if rows is None else crossings.BARE, cap=ends, along0=s0 + since(k)); inked(ov_, k, c, s0, w, rows)
    for parts in seams: crossings.lay(parts, wide, area_, line_)
    def over(k, lo, hi):  # a stretch of a road once more, with its lines and cars where they were
        for c, s0, w, rows in laid(k, lo, hi, wide): ribbon(ov_, c, w, paved(k), None, kind(k) if rows is None else crossings.BARE, cap=False, along0=s0 + since(k)); inked(ov_, k, c, s0, w, rows)
    for x_ in sorted(auto, key=lambda x_: x_.kind != 'merge'):
        for k, lo, hi in x_.again: over(k, lo, hi)
        crossings.lay(x_.flat, wide, area_, line_)
    for x_ in meet: crossings.lay(x_.flat, wide, area_, line_)
    for k in rn_tree.query(bx.buffer(40), predicate='intersects'):
        g, kd, w, mat = RUN[k]
        if kd == 'taxiway':
            for p in clip_lines(g, beyond(bx, w)): c = densify(shapely.get_coordinates(p)[:, :2], 24); ribbon(ov_, c, w, MAT['taxiway'], None, within=bx.bounds)
    for k in rn_tree.query(bx.buffer(40), predicate='intersects'):
        g, kd, w, mat = RUN[k]
        if kd == 'runway':
            for p in clip_lines(g, beyond(bx, w)): c = densify(shapely.get_coordinates(p)[:, :2], 24); ribbon(ov_, c, w, MAT[mat], None, 0, cap=False, along0=float(shapely.line_locate_point(g, shapely.points(c[0]))), within=bx.bounds)
    for g, m, info in FIELD.under(bx): drape(ov_, shapely.intersection(g, land), cells, ct, MAT[m], drawn, rnd=info)
    for k in rl_tree.query(wide, predicate='intersects'):
        g, kd, br, tn, nm, sv = RAILS[k]
        if br: continue
        for x_ in [m_ for m_ in [*auto, *meet] if m_.inlaid.intersects(g)] if kd in ('light_rail', 'tram') else []:  # rails let into the road
            for o in (-.72, .72): line_(shapely.offset_curve(shapely.line_merge(shapely.intersection(g, x_.inlaid)), o), .11, 'paint', crossings.TRACK)
            g = shapely.difference(g, x_.inlaid)
        for p in clip_lines(g, wide): c = densify(shapely.get_coordinates(p)[:, :2], 24); ribbon(ov_, c, 3.0, MAT['rail'], None, 1 if kd in ('light_rail', 'tram') else 0, cap=False, along0=float(shapely.line_locate_point(g, shapely.points(c[0]))))
    for k, lo, hi in {c for x_ in auto for c in x_.cars}:  # the traffic of the road that goes on, over the bare asphalt
        for c, s0, w, _ in laid(k, lo, hi, wide): cars(ov_, k, c, s0, w)
    for x_ in meet: crossings.lay(x_.cars, wide, area_, line_)
    for tag, arr, tree in (('r', ROADS, rd_tree), ('t', RAILS, rl_tree)):
        for k in tree.query(bx, predicate='intersects'):
            if (tag, k) not in PROF: continue
            for s, p, z in stretches(*PROF[(tag, k)]):
                m = p[len(p) // 2]
                if not (x0 <= m[0] < x0 + TILE and n0 <= m[1] < n0 + TILE): continue
                if tag == 'r': w, mat, info = LANES.width(k, s), paved(k), min(ROADS[k][7], 15) | (16 if ROADS[k][6] else 0) | (32 if BUSY and ROADS[k][9] else 0); cl = ROADS[k][1]
                else: w, mat, info, cl = 3.6, MAT['rail'], 0, 2
                sw_ = cl in (2, 3, 4, 5) and tag == 'r'; bank = (ROADS[k][4] if tag == 'r' else RAILS[k][2]) == 2
                have = INFRA.walled.get((tag, k)) if INFRA.on else None; W = np.maximum(w + (2.4 if sw_ else .8), have + .8 if have and tag == 'r' else 0)  # one with a slab and walls of its own, as the survey has them, takes none here
                for p, z in paths_shown(k, np.asarray(p)[:, :2], z) if tag == 'r' and cl > 7 else [(np.asarray(p)[:, :2], z)]: span(st, (tag, k), p, z, w, W, MAT['sidewalk'] if sw_ else MAT['deckside'], 0. if bank or have is not None else 1.2 if cl < 6 else .5, cl < 6); aloft(st, k, s, p, z, w, mat, info) if tag == 'r' and k in LANES.zones else ribbon(st, p, w, mat, z + .05, info, cap=False, along0=float(s[0]) + (since(k) if tag == 'r' else 0))
                if tag == 'r' and cl <= 7:  # a little on beyond both its ends, a step lower: where the next piece goes on at an angle there was a gap between the two
                    for e, o in ((0, 1), (-1, -2)): d = p[e] - p[o]; d = d / max(np.hypot(*d), 1e-6); ribbon(st, np.array([p[e], p[e] + d * .4]), w if np.ndim(w) == 0 else float(w[e]), mat, np.full(2, z[e] - 1 / Q + .05), 0, cap=False)
    for g, high, on in INFRA.bare if INFRA.on else []:  # where streets cross on a deck
        g = shapely.intersection(g, bx)
        if g.is_empty: continue
        a, b, c, d = g.bounds; fine = np.array([box(i * 2, j * 2, i * 2 + 2, j * 2 + 2) for i in range(int(a // 2), int(c // 2) + 1) for j in range(int(b // 2), int(d // 2) + 1)], object); drape(st, g, fine, STRtree(fine), MAT['avenue'], lambda x, n: high(x, n) + .17, rnd=crossings.BARE, road=True)
        for k in on:
            for p in clip_lines(shapely.intersection(ROADS[k][0], g), bx) if not ROADS[k][9] else (): c = densify(shapely.get_coordinates(p)[:, :2], 4); s0 = float(shapely.line_locate_point(ROADS[k][0], shapely.points(c[0]))); cars(st, k, c, s0, LANES.width(k, s0 + lanes.run(c)), high(c[:, 0], c[:, 1]) + .27)
    S_ = {**secs('b', base, x0 + 500, n0 + 500), **secs('o', ov_, x0 + 500, n0 + 500), **secs('s', st, x0 + 500, n0 + 500), **secs('w', wa, x0 + 500, n0 + 500)}
    if not S_: return None
    write(f'{OUT}/g/{tx}_{ty}.bin', {}, S_)
    return (tx, ty, base.n, ov_.n, st.n)

def far_tile(tx, ty):
    SZ = 4000; x0, n0 = tx * SZ, ty * SZ; bx = box(x0, n0, x0 + SZ, n0 + SZ)
    if not bx.intersects(LIMIT): return None
    bx = bx.intersection(LIMIT)
    land, oc, inl, wt, pr = land_water(bx, 6)
    if land.is_empty and inl.is_empty: return None
    cells = grid_cells(x0, n0, SZ, 32); ct = STRtree(cells); base, ov_, wa = Mesh(), Mesh(), Mesh()
    drape(base, land, cells, ct, MAT['land'], height); skirt_edges(base, land, bx, height, 7, MAT['seawall'], water_foot(wt))
    for q, k in wt:
        if q.area < 3000: continue
        lvl = W_ITEMS[k][1]; hf = (lambda x, n, l=lvl: np.full(np.shape(x), l)) if lvl is not None else (lambda x, n: np.maximum(bil(LOWG, x, n) - 0.4, 0.75))
        drape(wa, q.simplify(5).buffer(0), cells, ct, MAT['water'], hf)
    byc = collections.defaultdict(list)
    for k in ar_tree.query(bx, predicate='intersects'):
        if AREAS[k][0].area > 4000 and AREAS[k][1] not in ('parking', 'pitch', 'track', 'playground', 'pool') or AREAS[k][0].area > 15000 and not on_lawn(k): byc[AREAS[k][1]].append(k)
    for c in area_order:
        for k in byc.get(c, []):
            for a, rgb in fields(k) or [(AREAS[k][0], None)]:
                if rgb is not None and c != 'grass' and a.area < 2500: continue
                g = a.simplify(8); q = shapely.intersection(g if g.is_valid else g.buffer(0), bx); q = shapely.intersection(q, land); drape(ov_, q, cells, ct, MAT[c if rgb is None else 'grass'], height, rnd=k % 256, rgb=rgb)
    for g, m, info in GOLF.under(bx, 4000.):
        g = g.simplify(4); q = shapely.intersection(shapely.intersection(g if g.is_valid else g.buffer(0), bx), land); drape(ov_, q, cells, ct, MAT[m], height, rnd=info)
    for k in sorted(rd_tree.query(bx, predicate='intersects'), key=lambda k: -ROADS[k][1]):
        g, cl, mat, w, br, ly, one, nl, _, link, _ = ROADS[k]
        if cl > 4: continue
        for p in clip_lines(g.simplify(4), bx):
            c = densify(shapely.get_coordinates(p)[:, :2], 125); z = height(c[:, 0], c[:, 1])
            if ('r', k) in PROF: s, pp, zz = PROF[('r', k)]; z = np.maximum(z, np.interp([shapely.line_locate_point(g, shapely.points(q)) for q in c], s, zz))
            ribbon(ov_, c, w + (2.5 if cl < 4 else 1.0), paved(k), z, min(nl, 15) | (16 if one else 0) | (32 if BUSY and link else 0), cap=False)
    for k in rl_tree.query(bx, predicate='intersects'):
        if RAILS[k][0].length < 40 or RAILS[k][5]: continue
        for p in clip_lines(RAILS[k][0].simplify(4), bx): c = densify(shapely.get_coordinates(p)[:, :2], 125); ribbon(ov_, c, 4, MAT['rail'], height(c[:, 0], c[:, 1]), 0, cap=False)
    for k in rn_tree.query(bx.buffer(40), predicate='intersects'):
        g, kd, w, mat = RUN[k]
        for p in clip_lines(g, beyond(bx, w)): c = densify(shapely.get_coordinates(p)[:, :2], 125); ribbon(ov_, c, w, MAT[mat], height(c[:, 0], c[:, 1]), 0, cap=False, within=bx.bounds)
    S_ = {**secs('b', base, x0 + 2000, n0 + 2000), **secs('o', ov_, x0 + 2000, n0 + 2000), **secs('w', wa, x0 + 2000, n0 + 2000)}
    if not S_: return None
    write(f'{OUT}/f/{tx}_{ty}.bin', {}, S_)
    return (tx, ty, base.n, ov_.n)

# ------------------------------------------------------------------ buildings, areas, trees & lights
LIMIT = box(X0, N0, X1, N1)
STY = {k: i for i, k in enumerate(['wood', 'brick', 'brownstone', 'stone', 'concrete', 'glass', 'industrial', 'civic', 'structure', 'modern', 'shell'])}
# named areas, drawn by someone local in cities/<id>/areas.geojson (polygons with a "name"). Without the file the
# 2.5 km about the centre is one area named after the city, so a first bake still has a lit, built-up middle.
areas_path = os.path.join(CITY_DIR, 'areas.geojson')
HOODS = []
if os.path.exists(areas_path):
  for f in json.load(open(areas_path, encoding='utf8'))['features']:
      g = to_local(shapely.geometry.shape(f['geometry'])); g = g if g.is_valid else g.buffer(0)
      HOODS.append((f['properties'].get('name') or '?', g))
else:
    HOODS.append((CITY['name'], shapely.Point(0, 0).buffer(2500)))
HTREE = STRtree([g for _, g in HOODS])
# areas built up enough for town streets and lamps: the city's list, or every named area
TOWNS = set(BAKE.get('dense') or [n for n, _ in HOODS])

def parse_num(s):
    m = re.search(r'[\d.]+', str(s or ''))
    return float(m.group(0)) if m else None

# OSM buildings lookup for heights, levels, names, and building type
OB = []
for g, btype, nm, ht, lv, rs in L.get('osm_building', []):
    h = parse_num(ht)
    fl = parse_num(lv)
    if h is None and fl: h = fl * 3.2 + 1.2
    OB.append((g, g.representative_point(), btype or '', nm or '', h, fl, rs or ''))
OTREE = STRtree([x[1] for x in OB]) if OB else None

rows = con.execute(f"select height, num_floors, min_height, roof_shape, subtype, class, has_parts, name, wkb from '{GEO}/overture/building.parquet'").fetchall()
for b_ in BAKE.get('buildings', []): rows.append((b_.get('height'), None, None, None, None, b_.get('class'), False, b_.get('name'), shapely.to_wkb(Polygon([(o_, a_) for a_, o_ in b_['ring']], [[(o_, a_) for a_, o_ in r_] for r_ in b_.get('holes', [])]))))  # what the maps leave out: {"name", "ring" [[lat, lon], ...], "holes", "class", "height"}
bg = shapely.from_wkb([bytes(r[8]) for r in rows]) if rows else np.array([], dtype=object)
if len(bg):
    bg = shapely.transform(bg, lambda c: np.column_stack(fwd(c[:, 0], c[:, 1])))
cent = shapely.get_coordinates(shapely.centroid(bg)) if len(bg) else np.zeros((0, 2))
bt = np.floor(cent / TILE).astype(int) if len(bg) else np.zeros((0, 2), int)
BYT = collections.defaultdict(list)
for k, (a, b) in enumerate(bt): BYT[(int(a), int(b))].append(k)
BELOW, PLAIN = ([shapely.Point(*fwd(o_, a_)) for a_, o_ in BAKE.get(q_, [])] for q_ in ('below', 'plain'))  # points in outlines: of what lies under the ground, which is not drawn, and of what stands as made here though the hospitals and schools have a model of it
for p in BELOW:
    for a in (-1, 0, 1):
        for b in (-1, 0, 1): t = math.floor(p.x / TILE) + a, math.floor(p.y / TILE) + b; BYT[t] = [k for k in BYT.get(t, []) if not bg[k].contains(p)]
BAREA = shapely.area(bg) if len(bg) else np.zeros(0)
def apart(tx, ty, ks):
    """The outlines of a tile that share ground with another, as {k: (what is left of it or None, the name of the one it lies in)}. The maps draw some buildings
    twice, or a solar roof over a garage as an outline of its own, and the survey finds the same height for both: two roofs in one place, which flicker. So
    such ground goes to the smaller outline, and is cut out of the larger."""
    near = np.array([k for a in (-1, 0, 1) for b in (-1, 0, 1) for k in BYT.get((tx + a, ty + b), ())]); out = {}
    if not len(ks) or not len(near): return out
    i, j = STRtree(bg[near]).query(bg[ks], predicate='intersects'); i, j = np.array(ks)[i], near[j]; two = i != j; i, j = i[two], j[two]
    if not len(i): return out
    sound = lambda g: np.where(shapely.is_valid(g), g, shapely.buffer(g, 0)); common = shapely.area(shapely.intersection(sound(bg[i]), sound(bg[j]))); two = (common > 1) & (BAREA[j] >= 12); i, j, common = i[two], j[two], common[two]  # what is smaller than that is not drawn
    for k in np.unique(i):
        m = i == k; first = (BAREA[j[m]] < BAREA[k]) | ((BAREA[j[m]] == BAREA[k]) & (j[m] < k)); g = sound(bg[k:k + 1])[0]; around = j[m][~first & (common[m] > .9 * BAREA[k])]
        if first.any():
            g = g.difference(shapely.union_all(sound(bg[j[m][first]]))); g = g.buffer(-.4, join_style='mitre').buffer(.4, join_style='mitre').intersection(g)  # without the threads where two outlines of one building differ a little
            keep = [p for p in polys(g) if p.area > 12 and not p.buffer(-.75).is_empty]; g = shapely.union_all(keep) if keep else None
        out[int(k)] = g, next((rows[a][7] for a in around[np.argsort(BAREA[around])] if rows[a][7]), None)
    return out
log('overture buildings', len(rows), 'osm buildings', len(OB), 'areas', len(HOODS))

def hood_at(x, n):
    r = HTREE.query(shapely.points(x, n), predicate='within'); return HOODS[r[0]][0] if len(r) else ''

def style(hood, h, area, cls, sub, rnd):
    if cls in ('industrial', 'warehouse', 'factory', 'hangar', 'farm_auxiliary', 'barn', 'cowshed', 'shed') or sub == 'industrial' or sub == 'agricultural': return 'industrial'
    if cls in ('church', 'cathedral', 'chapel', 'abbey', 'castle', 'civic', 'government', 'library', 'museum', 'courthouse', 'university', 'college', 'school', 'hospital', 'public', 'train_station') or sub in ('civic', 'religious', 'education', 'medical'):
        return 'stone' if cls in ('church', 'cathedral', 'chapel', 'abbey', 'castle', 'courthouse', 'museum') else ('modern' if h > 16 and rnd < .4 else 'civic')
    if h > 22: return 'modern' if rnd < .5 else ('glass' if rnd < .8 else 'stone')
    if hood in TOWNS:
        if area > 1200 and h < 13: return 'industrial' if rnd < .4 else 'modern'
        if h > 11: return 'stone' if rnd < .45 else ('brick' if rnd < .75 else 'modern')
        return 'wood' if rnd < .55 else ('stone' if rnd < .82 else 'brick')
    if area > 900 and h < 11: return 'industrial' if rnd < .7 else 'concrete'
    if h < 12 and area < 450: return 'wood' if rnd < .88 else 'stone'
    return 'stone' if rnd < .5 else ('modern' if rnd < .8 else 'brick')

# Named landmarks get their own materials (tints: 3 white steeple or tower, 9 white structure): bake.json "landmarks"
LANDMARKS = [(re.compile(p, re.I), sty, tint) for p, sty, tint in BAKE.get('landmarks', [])]
def landmark(nm):
    for rx, sty, tint in LANDMARKS:
        if rx.search(nm or ''): return sty, tint
    return None

# Buildings whose whole surface is taken from the laser survey: bake.json "measured", by name or, where the maps leave one unnamed, by a point in it
SHELLS = [(m['name'], m['name'].lower(), shapely.Point(*fwd(m['at'][1], m['at'][0])) if 'at' in m else None) for m in BAKE.get('measured', [])] if LASER else []
def shell(nm, g):
    return next((n for n, k, at in SHELLS if (g.contains(at) if at is not None else k == (nm or '').lower())), None)
# Famous buildings with a model of their own (landmarks.json), which stand in the near tiles in place of what is made here; further off the building made here stands for them
MARKS = landmarks.load(CITY_DIR, fwd, height)
GATES = gates.load(CITY_DIR, fwd, height)  # the boarding bridges of its airports, by tile
# Bridges, interchanges, raised railways, stations and rocks from models (infrastructure.json). The decks take their heights from the survey, and what runs on them follows
_big = np.where(BAREA > 900)[0]
ROADS, stubs_ = lanes.level(ROADS); log('stubs', stubs_, 'short pieces as wide as the road they are part of')
INFRA = infrastructure.Infrastructure(CITY_DIR, fwd, height, LASER, [(r[0], r[1], r[3], r[4], r[5]) for r in ROADS], [(r[0], r[2], False, r[4], r[5]) for r in RAILS] + [(r[0], False, True, r[5], r[6]) for r in L['rail'] if r[3]], STRtree(np.array(bg, object)[_big]) if len(_big) else None, FRONTS)
if INFRA.on:
    known = {'r': len(ROADS), 't': len(RAILS)}
    for (tag, k), v in INFRA.decks.items():
        if k >= known[tag]: continue
        PROF[(tag, k)] = v; A_ = ROADS if tag == 'r' else RAILS; j = 4 if tag == 'r' else 2; r = A_[k]
        if (tag, k) in INFRA.split:  # the rest of it stays on the ground
            a_, b_ = INFRA.split[(tag, k)]; A_ += [(p, *r[1:]) for p in (substring(r[0], 0, a_), substring(r[0], b_, r[0].length)) if p.length > 1]; r = (substring(r[0], a_, b_), *r[1:])
            if tag == 'r': REFS += [REFS[k]] * (len(ROADS) - len(REFS))
        A_[k] = (*r[:j], r[j] or 2, *r[j + 1:])  # 2: raised on a bank, not a bridge
    rd_tree, rl_tree = STRtree([r[0] for r in ROADS]), STRtree([r[0] for r in RAILS])
    INFRA.keep(GEO + '/decks.pkl'); log('infrastructure', len(INFRA.pieces), 'pieces,', len(INFRA.decks), 'decks from the survey')
# The halves of divided roads apart where they begin, and roads that grow wider or narrower over some way (lanes.py). What the traffic counts are laid along stays as it was mapped
AS_MAPPED = list(ROADS); LANES = lanes.Lanes(ROADS, {v: k for k, v in MAT.items()}, pickle.load(open(GEO + '/osm/crossings.pkl', 'rb'))['signal'] if os.path.exists(GEO + '/osm/crossings.pkl') else (), {k for t, k in PROF if t == 'r'}, CITY.get('drives') != 'left'); ROADS = LANES.roads; rd_tree = STRtree([r[0] for r in ROADS])
for k in LANES.moved:
    if ('r', k) in PROF: s_, p_, z_ = PROF[('r', k)]; PROF[('r', k)] = [LANES.measure(k, np.asarray(s_, float)), np.asarray(p_, float)[:, :2] + LANES.aside(k, np.asarray(s_, float)), z_]
log('lanes', dict(LANES.count), len(LANES.moved), 'roads moved,', len(LANES.wide), 'of changing width,', len(LANES.zones), 'with lines of their own')
PLAIN_ = {int(k): g for g, *_ in INFRA.bare for k in rd_tree.query(g, predicate='intersects') if ROADS[k][9] and ('r', int(k)) in INFRA.decks} if INFRA.on else {}  # where ramps cross a street on one deck, only the street's line goes on over the middle
if ONLY == 'lines': roadlines.bake(OUT, ROADS, REFS, PROF, height, LIMIT.bounds, log, LANES.width, PLAIN_); sys.exit()  # what lies over the roads alone (roadlines.py): the city stands as it was
BEDS = in_bytes([q for line, near, far in INFRA.beds for q in PHOTOS.beds(line, near, far)]) if INFRA.on and PHOTOS else []  # the planting beside such a walk as the photographs show it
# how busy each road is, if bake.json names counts under "traffic" and fetch_traffic.py has been run: its material then carries the number of vehicles, and its measure starts at a place of its own
BUSY = traffic.Counts(GEO + '/traffic/counts.json', AS_MAPPED) if BAKE.get('traffic') and os.path.exists(GEO + '/traffic/counts.json') else None
paved = lambda k, m=None: BUSY.mat(k, m) if BUSY else ROADS[k][2] if m is None else m
since = lambda k: BUSY.along(k) if BUSY else 0.
if BUSY: log('traffic', *(int((BUSY.basis == b).sum()) for b in (1, 2, 3)), 'roads counted, like the same street, as usual')
# What lies where streets meet: bare asphalt, kerbs that turn the corners, crosswalks and stop lines, if osm_crossings.py has been run
MEETS = junctions.Junctions(GEO + '/osm/crossings.pkl', ROADS, {v: k for k, v in MAT.items()}, {k for t, k in PROF if t == 'r'}, [c.paved for c in INFRA.crossings] if INFRA.on else [], LANES) if os.path.exists(GEO + '/osm/crossings.pkl') else None
if MEETS: log('junctions', len(MEETS.groups), 'crosswalks', len(MEETS.lone))
# Hospitals, schools, churches and what stands in the parks and the flags of the golf courses, from models (campuses.json), as the landmarks are, but for those that are landmarks themselves or have a station standing in them
SITES = campuses.Campuses(CITY_DIR, fwd, height, [getattr(m, 'whole', m.solid) for m in MARKS] + [m.solid for m in (INFRA.cuts if INFRA.on else [])] + [p.buffer(5) for p in BELOW + PLAIN]); FLOORS, EARTHEN = SITES.floors(AREAS), SITES.earthen(AREAS)
if FIELD.on: FIELD.roofs(SITES)
if SITES.on: log('campuses', len({m.site for m in SITES.all}), 'with', len(SITES.all), 'buildings,', len(FLOORS), 'courts,', len(EARTHEN), 'ball fields')
def solid(p, z0, sty, most):
    """A measured building as pieces for BMesh.add: its walls in their own material, and its roof in the photograph's colours."""
    got = (o := obb(p)) and surface(LASER, p, o, most, colour=PHOTOS.at if PHOTOS else None, ground=height)
    if not got: return None
    out = []; up = z0 - got[1]
    for P, S, C, W, I, street in got[0]:
        code = roof_code(C) if C is not None else np.zeros(len(S), int); key, back = np.unique(np.column_stack([S.ravel(), np.repeat(code, 3)]), axis=0, return_inverse=True); own = int(np.bincount(code).argmax()) if len(code) else 0  # triangles share a corner only where they share a colour
        if len(S): out.append((P[key[:, 0]] + [0, 0, up], back.ravel(), STY['shell'], key[:, 1]))
        for on_street, s_, tn in ((True, sty, 0), (False, STY['shell'], own)):
            if (street == on_street).any(): used, ix = np.unique(I[street == on_street], return_inverse=True); out.append((W[used] + [0, 0, up], ix.ravel(), s_, tn))
    return out, max(float(v[:, 2].max()) for v, *_ in out)

def rnd01(x, n): return (math.sin(x * 12.9898 + n * 78.233) * 43758.5453) % 1.0
class BMesh:
    def __init__(s): s.p = []; s.a = []; s.i = []; s.n = 0
    def add(s, v, base, sty, rnd, idx, top, ox, on, tint=0):
        q = np.empty((len(v), 4), 'i2'); q[:, 0] = np.clip(np.round((v[:, 0] - ox) * Q), -32767, 32767); q[:, 1] = np.clip(np.round(v[:, 2] * Q), -32767, 32767)
        q[:, 2] = np.clip(np.round(-(v[:, 1] - on) * Q), -32767, 32767); q[:, 3] = np.clip(np.round((v[:, 2] - base) * 8), -32767, 32767)
        a = np.tile(np.array([sty, int(rnd * 255), min(255, int(round(top - base))), 0], 'u1'), (len(v), 1)); a[:, 3] = tint
        s.p.append(q); s.a.append(a); s.i.append(np.asarray(idx, 'i8').reshape(-1) + s.n); s.n += len(v)
    def secs(s, pre=''):
        if not s.n: return {}
        i = np.concatenate(s.i).astype('u4'); i = i.astype('u2') if s.n < 65536 else i
        return {pre + 'p': np.concatenate(s.p), pre + 'a': np.concatenate(s.a), pre + 'i': i}
def extrude(p, z0, z1, below=4.0):
    ext = [np.asarray(shapely.geometry.polygon.orient(p).exterior.coords)[:-1, :2]] + [np.asarray(r.coords)[:-1, :2] for r in shapely.geometry.polygon.orient(p).interiors]
    V, I, n = [], [], 0
    for r in ext:
        k = len(r); V.append(np.column_stack([r, np.full(k, z0 - below)])); V.append(np.column_stack([r, np.full(k, z1)])); j = (np.arange(k) + 1) % k; a = np.arange(k)
        I.append(np.column_stack([n + a, n + j, n + k + a, n + j, n + k + j, n + k + a])); n += 2 * k
    v = np.concatenate(ext); t = earcut.triangulate_float64(v, np.cumsum([len(r) for r in ext]).astype('u4')).reshape(-1, 3)
    if len(t):
        A = v[t]; cr = (A[:, 1, 0] - A[:, 0, 0]) * (A[:, 2, 1] - A[:, 0, 1]) - (A[:, 1, 1] - A[:, 0, 1]) * (A[:, 2, 0] - A[:, 0, 0]); t = np.where((cr < 0)[:, None], t[:, ::-1], t)
        V.append(np.column_stack([v, np.full(len(v), z1)])); I.append(t + n)
    return np.concatenate(V), np.concatenate([x.reshape(-1) for x in I])
def obb(p):
    r = shapely.minimum_rotated_rectangle(p)
    if r.geom_type != 'Polygon': return None
    c = np.asarray(shapely.geometry.polygon.orient(r).exterior.coords)[:4, :2]; a, b = np.hypot(*(c[1] - c[0])), np.hypot(*(c[2] - c[1]))
    if a < b: c = np.roll(c, -1, axis=0); a, b = b, a
    return c, a, b, r.area
def gable(c, z0, eave, ridge, hip, below=4.0):
    m1, m2 = (c[1] + c[2]) / 2, (c[3] + c[0]) / 2; d = m2 - m1; m1, m2 = m1 + d * hip, m2 - d * hip
    V = np.array([[*q, z0 - below] for q in c] + [[*q, eave] for q in c] + [[*m1, ridge], [*m2, ridge]])
    I = []
    for k in range(4): j = (k + 1) % 4; I += [k, j, 4 + k, j, 4 + j, 4 + k]
    I += [4, 5, 8, 4, 8, 9, 6, 7, 9, 6, 9, 8, 5, 6, 8, 7, 4, 9]
    return V, np.array(I)

# Index OSM tree nodes by tile
OSM_TREES = collections.defaultdict(list)
for x, y, lt, ht in L.get('tree', []):
    h = parse_num(ht) or (7.5 + rnd01(x, y) * 6.5)
    OSM_TREES[(int(x // TILE), int(y // TILE))].append((x, y, float(np.clip(h, 3.0, 26.0))))

# Street lamps: those the map has, and more along lit or town-centre streets so that built-up areas glow at night. They stand beside the road, on a one-way
# street to its right and on others by turns to either side, clear of the lanes of any other road: x, n and the height of the ground or deck there
ROAD_CLASS = np.array([r[1] for r in ROADS], int); RAISED = {k for t, k in PROF if t == 'r'}
def blocked(q, z, rails=True):
    """Which of these places, z high, are in the lanes of a road, on a railway, beneath a deck that a lamp would reach, or on what an interchange clears for itself."""
    bad = np.zeros(len(q), bool); at = shapely.points(q)
    for tag, tree, half in (('r', rd_tree, lambda b, a: np.where(ROAD_CLASS[b] <= 7, LANES.widths(b, shapely.line_locate_point(rd_tree.geometries[b], at[a])) / 2 + .3, 0)), ('t', rl_tree, lambda b, a: 2.)):
        if tag == 't' and not rails or not len(tree.geometries): continue
        a, b = tree.query(at, predicate='dwithin', distance=13); m = shapely.distance(tree.geometries[b], at[a]) < half(b, a); a, b = a[m], b[m]; h = height(q[a, 0], q[a, 1]) + .05
        for i, k in enumerate(b.tolist()):
            if (tag, k) in PROF: s, p, d = PROF[(tag, k)]; h[i] = np.interp(shapely.line_locate_point(shapely.linestrings(np.asarray(p)[:, :2]), at[a[i]]), s, d)
        bad[a[(h > z[a] - 1.5) & (h < z[a] + 8.5)]] = True
    if INFRA.on and INFRA.open is not None: bad[INFRA.open.query(at, predicate='intersects')[0]] = True
    return bad
def beside(k, s, side):
    """Places for lamps along the roads k, about s from their start and to that side (1: the right), or across from there or a little further on; NaN where there is none."""
    out = np.full((len(k), 3), np.nan); left = np.arange(len(k)); G = rd_tree.geometries[k]; far = shapely.length(G); off = np.array([.8 if 2 <= ROADS[i][1] <= 5 or not ROADS[i][4] else .5 for i in k])
    if INFRA.on and INFRA.open is not None and len(k): left = np.setdiff1d(left, INFRA.open.query(shapely.line_interpolate_point(G, s), predicate='intersects')[0])  # an interchange has lamps of its own
    for by, sg in [(d * e, sg) for d in (0, 7, 14, 21) for sg in (1, -1) for e in ((1, -1) if d else (1,))]:
        t = s[left] + by; left_, t = left[(t > .6) & (t < far[left] - .6)], t[(t > .6) & (t < far[left] - .6)]
        if not len(t): continue
        c, a, b = (shapely.get_coordinates(shapely.line_interpolate_point(G[left_], t + e)) for e in (0, -.5, .5)); u = b - a; u /= np.maximum(np.hypot(*u.T), 1e-6)[:, None]
        q = c + np.column_stack([u[:, 1], -u[:, 0]]) * ((LANES.widths(k[left_], t) / 2 + off[left_]) * side[left_] * sg)[:, None]; z = height(q[:, 0], q[:, 1])
        for i, (j, v) in enumerate(zip(k[left_].tolist(), c)):
            if ('r', j) in PROF: r, p, d = PROF[('r', j)]; z[i] = np.interp(shapely.line_locate_point(shapely.linestrings(np.asarray(p)[:, :2]), shapely.Point(v)), r, d)
        ok = ~blocked(q, z); out[left_[ok]] = np.column_stack([q, z])[ok]; left = np.setdiff1d(left, left_[ok])
    return out
def lamps():
    q = np.array(L.get('lamp', []), float).reshape(-1, 2); z = height(q[:, 0], q[:, 1]) if len(q) else np.zeros(0); bad = blocked(q, z, False) if len(q) else np.zeros(0, bool); found = [np.column_stack([q, z])[~bad]]; q = q[bad]
    if len(q):  # one in the lanes, as wide as they are drawn here, goes to the side it is nearest to
        a, b = rd_tree.query(shapely.points(q), predicate='dwithin', distance=13); deep = np.where(ROAD_CLASS[b] <= 7, LANES.widths(b, shapely.line_locate_point(rd_tree.geometries[b], shapely.points(q[a]))) / 2 + .3, 0) - shapely.distance(rd_tree.geometries[b], shapely.points(q[a])); o = np.lexsort((-deep, a)); o = o[deep[o] > 0]; i = o[np.unique(a[o], return_index=True)[1]]; k, q = b[i], q[a[i]]
        s = shapely.line_locate_point(rd_tree.geometries[k], shapely.points(q)); e, f = (shapely.get_coordinates(shapely.line_interpolate_point(rd_tree.geometries[k], np.maximum(s + d, 0))) for d in (-.5, .5)); found.append(beside(k, s, np.where((f - e)[:, 0] * (q - e)[:, 1] - (f - e)[:, 1] * (q - e)[:, 0] > 0, -1., 1.)))
    K, S, D = [], [], []
    for k, (g, cl, mat, w, br, lyr, one, nl, name, link, lit) in enumerate(ROADS):
        if cl > 5 or link or g.length < 15: continue
        is_lit = (lit == 'yes')
        if not is_lit:
            mp = g.interpolate(0.5, normalized=True)
            is_lit = hood_at(mp.x, mp.y) in TOWNS
        if not is_lit: continue
        step = 44.0 if cl <= 3 else 56.0
        s = np.arange(step * 0.5, g.length, step); K.append(np.full(len(s), k)); S.append(s); D.append(np.ones(len(s)) if one else 1. - 2 * (np.arange(len(s)) % 2))
    if K: found.append(beside(np.concatenate(K), np.concatenate(S), np.concatenate(D)))
    v = np.concatenate(found); none = np.isnan(v[:, 0]); log('street lamps', len(v) - int(none.sum()), 'and no room for', int(none.sum())); return v[~none]
LIGHTS = lamps(); _k = np.floor(LIGHTS[:, :2] / TILE).astype(int); _o = np.lexsort((_k[:, 1], _k[:, 0])); LIGHTS, _k = LIGHTS[_o], _k[_o]
LIGHTS = {tuple(v[0].tolist()): w[:1200] for v, w in zip(*(np.split(x, np.flatnonzero((np.diff(_k, axis=0) != 0).any(1)) + 1) for x in (_k, LIGHTS))) if len(w)}

# Canopy areas for organic tree synthesis in woods, parks & nature reserves 
CANOPY_DENSITY = {'wood': 18.0, 'park': 28.0, 'reserve': 34.0, 'golf': 48.0, 'scrub': 42.0, 'cemetery': 38.0}
# Real trees and plant communities, if bake.json lists any under "trees" (fetch_trees.py). A tree's kind goes in the
# fourth number of its record above the height, 512 apart; without them every tree is kind 0 and the tiles are as before.
from fetch_trees import KINDS, TALL
TREES = BAKE.get('trees') or {}; SURVEY = collections.defaultdict(list); VEG = None; PLANTS = {}; MIX = None
if DESERT: PLANTS = {-1: (np.array([KINDS.index('shrub')]), np.array([1.]))}
if TREES:
    _t = np.load(GEO + '/trees/trees.npy')
    for x, y, h, k, look in _t: SURVEY[(int(x // TILE), int(y // TILE))].append((x, y, h, int(k) + 8 * int(look), 0.))
    if len(_t): MIX = np.bincount(_t[_t[:, 3] > 1, 3].astype(int), minlength=len(KINDS)) / max(1, (_t[:, 3] > 1).sum())  # parks elsewhere get the same mix
    if TREES.get('vegetation'):
        import rasterio
        with rasterio.open(GEO + '/trees/veg.tif') as _r: VEG = _r.read(1); VB = _r.bounds
    for c, m in TREES.get('plants', {}).items(): PLANTS[int(c)] = (np.array([KINDS.index(k) for k in m]), np.array(list(m.values()), 'f8') / sum(m.values()))
BARE = [c for c, (ks, _) in PLANTS.items() if c >= 0 and KINDS.index('broadleaf') not in ks]  # wild communities where no shade tree grows
# ...and where find_trees.py has been over the ground, the trees that stand there, each with the breadth of its crown
FOUND = None; SEEN = set(); WHERE = {}
if TREES and os.path.exists(GEO + '/trees/found.npz'):
    _f = np.load(GEO + '/trees/found.npz'); SEEN = set(map(tuple, _f['tiles'].tolist()))
    _a = _f['trees'][:, :7]; _k = np.floor(_a[:, :2] / TILE).astype(int); _o = np.lexsort((_k[:, 1], _k[:, 0])); FOUND, _k = _a[_o], _k[_o]; _c = np.r_[0, np.flatnonzero((np.diff(_k, axis=0) != 0).any(1)) + 1, len(_k)]
    WHERE = {tuple(_k[a].tolist()): (a, b) for a, b in zip(_c[:-1].tolist(), _c[1:].tolist()) if b > a}; del _a, _k, _o
OPEN = ('reserve', 'scrub', 'rock'); WORKS = OPEN + ('industrial', 'construction', 'railyard')  # where nobody gardens
def veg(x, n):
    """The plant community at each point, or -1 where there is no map of them or nothing is said to grow there."""
    if VEG is None: return np.full(len(x), -1)
    lo, la = inv(x, n); c = VEG[np.clip(((VB.top - la) / (VB.top - VB.bottom) * VEG.shape[0]).astype(int), 0, VEG.shape[0] - 1), np.clip(((lo - VB.left) / (VB.right - VB.left) * VEG.shape[1]).astype(int), 0, VEG.shape[1] - 1)]
    return np.where(np.isin(c, list(PLANTS)), c, -1)
def grow(rng, code):
    """A kind and a height for each point, drawn from what its community holds."""
    k = np.ones(len(code), int)
    for c in np.unique(code):
        m = code == c; ks, p = PLANTS[int(c)]; k[m] = rng.choice(ks, m.sum(), p=p)
    lo = np.array([0] + [TALL[q][0] for q in KINDS[1:]], 'f8'); hi = np.array([1] + [TALL[q][1] for q in KINDS[1:]], 'f8')
    return k, lo[k] + (hi[k] - lo[k]) * rng.uniform(0, 1, len(k)) ** 1.4
def native(A, blds, kept, parks, seed):
    """Found trees, with the kinds put right in open desert. The model that judged them learned in streets and gardens, so where a
    plant community is mapped, away from buildings and tended ground, a kind that does not grow there gives way to one that does. In a preserve that goes for
    what stands by a building too: no gardens there, and a radio mast can pass for a palm."""
    if not len(A): return A
    t = STRtree(shapely.points(A[:, 0], A[:, 1])); hit = lambda gs, **k: np.isin(np.arange(len(A)), t.query(gs, **k)[1]) if gs else np.zeros(len(A), bool)
    park = hit(parks, predicate='intersects'); c = veg(A[:, 0], A[:, 1]); o = np.flatnonzero((A[:, 6] == 2) & (c < 0))
    if len(o):  # a road or a track through the desert: as what lies around it, if most of that is mapped
        r = np.stack([veg(A[o, 0] + 60 * np.cos(q), A[o, 1] + 60 * np.sin(q)) for q in np.arange(8) * np.pi / 4]); n = np.stack([(r == v).sum(0) for v in r]); c[o] = np.where((r >= 0).sum(0) > np.where(park[o], 0, 4), r[np.where(r >= 0, n, 0).argmax(0), np.arange(len(o))], -1)
    m = (A[:, 6] == 2) & (c >= 0)
    if not m.any(): return A
    A = A.copy(); w = np.flatnonzero(m & ~hit(kept, predicate='intersects') & (park | ~hit(blds, predicate='dwithin', distance=30))); rng = np.random.default_rng(seed); sag = KINDS.index('saguaro')
    for q in np.unique(c[w]):
        ks, p = PLANTS[int(q)]; wood = ks > sag; kw, pw = (ks[wood], p[wood]) if wood.any() else (np.array([KINDS.index('paloverde'), KINDS.index('mesquite')]), np.array([.5, .5]))
        b = w[(c[w] == q) & ~np.isin(A[w, 3], np.r_[ks, kw])]; k = rng.choice(kw, len(b), p=pw / pw.sum())
        if sag in ks: k = np.where(A[b, 2] > 3.6 * np.maximum(A[b, 5], .6), sag, k)  # tall and narrow
        A[b, 3] = k; A[b, 4] = 0; A[b, 2] = np.minimum(A[b, 2], np.array([0] + [TALL[x][1] for x in KINDS[1:]])[k])
    return A
def steep(x, n): return np.hypot(height(x + 30, n) - height(x - 30, n), height(x, n + 30) - height(x, n - 30)) / 60 > .12

def building_tile(tx, ty):
    x0, n0 = tx * TILE, ty * TILE; ox, on = x0 + 500, n0 + 500; bx = box(x0, n0, x0 + TILE, n0 + TILE)
    B, M = BMesh(), BMesh(); names = {}; info = []; tall = []
    bld_geoms = []; near_, mid_ = B, True; mine = [m for m in MARKS + (INFRA.cuts if INFRA.on else []) if m.solid.intersects(bx)] + SITES.near(bx); own = [m for m in MARKS if m.tile == (tx, ty)]
    def emit_mid(foot, z0, top, sty, r, tint=0):
        o = obb(foot)
        if o is None or not mid_: return
        c, a, b, ar = o
        if foot.area / max(ar, 1) > 0.72 or foot.area < 350: v, i = extrude(Polygon(c), z0, top, 3)
        else:
            s = foot.simplify(2.5)
            if not s.is_valid or s.geom_type != 'Polygon': s = Polygon(c)
            v, i = extrude(Polygon(s.exterior), z0, top, 3)
        M.add(v, z0, sty, r, i, top, ox, on, tint); tall.append((v, z0, sty, r, i, top, foot.area, tint))
    def rec(x_0, n_0, x_1, n_1, z0, top, name):
        k = 0
        if near_ is not B: return
        if name: k = names.setdefault(name, len(names) + 1)
        info.append([round((x_0 - ox) * 4), round((n_0 - on) * 4), round((x_1 - ox) * 4), round((n_1 - on) * 4), round(z0 * 4), round(top * 4), k])

    ks = BYT.get((tx, ty), []); seen = {}; cut = apart(tx, ty, ks) if LASER is not None else {}; ks = [k for k in ks if k not in cut or cut[k][0] is not None]; outline = lambda k: cut[k][0] if k in cut else bg[k]
    if PHOTOS is not None and ks: c = PHOTOS.roofs(tx, ty, [outline(k) for k in ks]); seen = {k: int(roof_code(c[j])[0]) for j, k in enumerate(ks) if np.isfinite(c[j, 0])}
    for k in ks:
        hgt, fl, minh, rs, sub, cls, parts, name, _ = rows[k]; g = outline(k); name = name or cut.get(k, (0, None))[1]; x, n = cent[k]
        if BAREA[k] < 12: continue
        bld_geoms.append(g)
        osm_h, osm_fl, osm_nm, osm_ty = None, None, '', ''
        if OTREE is not None:
            hits = OTREE.query(g, predicate='intersects')
            for j in hits:
                _, _, bt_, nm_, h_, fl_, _ = OB[j]
                if nm_ and not osm_nm: osm_nm = nm_
                if bt_ and bt_ != 'yes' and not osm_ty: osm_ty = bt_
                if h_ and (osm_h is None or h_ > osm_h): osm_h = h_
                if fl_ and (osm_fl is None or fl_ > osm_fl): osm_fl = fl_
        nm = name or osm_nm or ''
        bcls = cls or osm_ty or ''
        h = float(hgt) if (hgt and hgt > 2) else osm_h
        floors = fl or osm_fl
        if h is None and floors: h = float(floors) * 3.2 + 1.2
        hood = hood_at(x, n)
        if h is None:
            if re.search(r'windmill|lighthouse', nm, re.I): h = 21.0
            elif re.search(r'cathedral|church|abbey', nm + ' ' + bcls, re.I): h = 19.0
            elif re.search(r'castle', nm + ' ' + bcls, re.I): h = 16.0
            elif bcls in ('hospital', 'university', 'college', 'hotel'): h = 14.0
            elif bcls in ('industrial', 'warehouse', 'retail', 'supermarket', 'commercial'): h = 7.5 if BAREA[k] < 1200 else 9.5
            elif hood in TOWNS and BAREA[k] > 260: h = 9.8
            elif BAREA[k] < 45: h = 3.4
            elif BAREA[k] < 240: h = 6.8 + rnd01(x, n) * 2.2
            else: h = 8.0
        h = float(np.clip(h, 2.6, 120)); r = rnd01(x, n); whole = shell(nm, g) if SHELLS else None; nm = whole or nm
        lm = landmark(nm); left = landmarks.without(g, mine) if mine else g
        if left is None and not (hgt and hgt > 2) and not osm_h: h = max((m.top for m in mine if isinstance(m, campuses.Building) and m.whole.intersects(g) and m.whole.intersection(g).area > .5 * g.area), default=h)  # as tall from afar as the model is
        for p, near_, mid_ in [(p, B, True) for p in polys(g)] if left is g else [(p, BMesh(), True) for p in polys(g)] + [(p, B, False) for p in polys(left)]:
            c = shapely.get_coordinates(p); z0 = float(height(c[:, 0], c[:, 1]).min()); area = p.area; roof = None
            if whole:
                full, less = (solid(p, z0, STY[lm[0] if lm else 'civic'], int(min(k_, 200 + area * f_))) for k_, f_ in ((4200, .35), (500, .05)))
                if full:
                    for mesh, (parts_, top) in ((near_, full), (M if mid_ else BMesh(), less)):
                        for v, t, s_, tn in parts_: mesh.add(v, z0, s_, r, t, top, ox, on, tn)
                    tall.extend((v, z0, s_, r, t, less[1], area, tn) for v, t, s_, tn in less[0] if mid_); rec(*p.bounds, z0, full[1], nm); continue
            if LASER is not None and (b_ := obb(p)) and b_[1] > 0: roof = measure(LASER, p, b_)
            if roof: h = roof[3] if roof[0] == 'pitched' else max(q[2] for q in roof[1])
            sty_name, tint = lm if lm else (style(hood, h, area, bcls, sub or '', r), 0)
            sty = STY[sty_name]; o = obb(p)
            if o is None: continue
            rec(*p.bounds, z0, z0 + h, nm)
            pitched = (sty in (0, 1, 3) and area < 500 and o[3] and area / o[3] > 0.58 and 4.0 < h < 14.5 and o[2] > 3.8 and tint == 0)
            if tint == 0 and sty != 8: tint = seen.get(k, 0)
            if roof:
                if roof[0] == 'pitched':
                    _, co, eave, ridge, hip = roof; ps = p.simplify(.6)
                    if area / o[3] > .82: v, t = gable(co, z0, z0 + eave, z0 + ridge, hip)
                    else:
                        v, t = extrude(ps if ps.geom_type == 'Polygon' and ps.is_valid else p, z0, z0 + eave); v1, t1 = gable(co * .92 + co.mean(0) * .08, z0, z0 + eave - .1, z0 + ridge, hip, 0); t = np.concatenate([t, t1 + len(v)]); v = np.concatenate([v, v1])
                    near_.add(v, z0, sty, r, t, z0 + ridge, ox, on, tint); emit_mid(p, z0, z0 + eave + (ridge - eave) * .5, sty, r, tint); continue
                L_ = roof[1]
                for q, lo_, hi_ in L_:
                    ps = q.simplify(.35)
                    if ps.geom_type != 'Polygon' or not ps.is_valid: ps = q
                    v, t = extrude(ps, z0 + lo_ - (.3 if lo_ else 0), z0 + hi_, 0. if lo_ else 4.); near_.add(v, z0, sty, r, t, z0 + hi_, ox, on, tint)
                big = [q for q in L_[1:] if q[0].area > max(120, .15 * area) and q[2] - q[1] > 4]; mean = sum(q.area * (hi_ - lo_) for q, lo_, hi_ in L_) / max(sum(q.area for q, lo_, _ in L_ if not lo_), 1)
                for q, _, hi_ in [q for q in L_ if not q[1]] + big: emit_mid(q, z0, z0 + (hi_ if big or q.area < .5 * area else mean), sty, r, tint)
                continue
            if pitched:
                rise = min(o[2] * .38, h * .38, 3.6) * (0.65 + r * .35); rise = min(rise, max(1.0, h - 2.6)); hip = 0.0 if r < .65 else min(.28, o[2] / o[1] * .38)
                ps = p.simplify(0.6)
                if area / o[3] > 0.82: v, t = gable(o[0], z0, z0 + h - rise, z0 + h, hip)
                else:
                    v, t = extrude(ps if ps.geom_type == 'Polygon' and ps.is_valid else p, z0, z0 + h - rise); v1, t1 = gable(o[0] * .86 + o[0].mean(0) * .14, z0, z0 + h - rise - .1, z0 + h, hip, 0); t = np.concatenate([t, t1 + len(v)]); v = np.concatenate([v, v1])
                near_.add(v, z0, sty, r, t, z0 + h, ox, on, tint)
            else:
                ps = p.simplify(0.35)
                if ps.geom_type != 'Polygon' or not ps.is_valid: ps = p
                v, t = extrude(ps, z0, z0 + h); near_.add(v, z0, sty, r, t, z0 + h, ox, on, tint)
            emit_mid(p, z0, z0 + (h if sty else h * .9), sty, r, tint)
    near_ = B; bld_geoms += [getattr(m, 'whole', m.solid) for m in mine]  # a goalpost is not a tree
    for m in own: rec(*m.box())
    own = own + SITES.marks(tx, ty) + ([GATES[tx, ty]] if (tx, ty) in GATES else [])
    for b_ in SITES.named(tx, ty): rec(*b_)
    for m in SITES.tiles.get((tx, ty), ()):
        for p in polys(m.solid) if m.new else []: emit_mid(p, m.z, m.z + m.top, STY['civic'], rnd01(m.x, m.n))  # the maps have no building there yet
    if INFRA.on:
        bld_geoms += [INFRA.clear[k] for k in INFRA.open.query(bx, predicate='intersects')]; own = own + INFRA.marks(tx, ty)
        for b_ in INFRA.named(tx, ty): rec(*b_)
    if own and not B.n: v = np.array([[ox, on, -99.]] * 3); B.add(v, -99., 0, 0., np.array([[0, 1, 2]]), -98., ox, on, 0); rec(ox, on, ox, on, -99., -99., '')  # a tile must have a building: this one is a point, underground

    out = None
    if B.n:
        nl = [''] * (len(names) + 1)
        for k, v in names.items(): nl[v] = k
        marks, extra = landmarks.sections(own, tx, ty) if own else ([], {})
        write(f'{OUT}/b/{tx}_{ty}.bin', {'names': nl, **({'marks': marks} if marks else {})}, {**B.secs(), **extra, 'info': np.clip(np.array(info), -32767, 32767).astype('i2')})
        if M.n: write(f'{OUT}/m/{tx}_{ty}.bin', {}, M.secs())
        out = (tx, ty, B.n, M.n)

    # ---- trees: OSM tree nodes + organic woodland/park canopy scatter
    pts_list = []
    rng = np.random.default_rng((tx + 500) * 1009 + ty + 500); surveyed = SURVEY.get((tx, ty), []); near = None; seen_ = (tx, ty) in SEEN
    if seen_:
        surveyed = [(x, y, h, int(k) + 8 * int(look), rad, how) for x, y, h, k, look, rad, how in native(FOUND[slice(*WHERE.get((tx, ty), (0, 0)))], bld_geoms, [AREAS[k][0] for k in ar_tree.query(bx, predicate='intersects') if AREAS[k][1] not in WORKS], [AREAS[k][0] for k in ar_tree.query(bx, predicate='intersects') if AREAS[k][1] == 'reserve'], (tx + 500) * 1013 + ty + 500).tolist()]; inn = [q for q in (g.buffer(-1.5) for g in bld_geoms) if not q.is_empty] + GOLF.open(bx)
        if surveyed and inn: gone = set(STRtree(shapely.points([s[0] for s in surveyed], [s[1] for s in surveyed])).query(inn, predicate='contains')[1].tolist()); surveyed = [s for k, s in enumerate(surveyed) if k not in gone]  # built over since, or growing on a roof, or in the sand or the green of a golf course
    if surveyed:
        near = STRtree(shapely.points([s[0] for s in surveyed], [s[1] for s in surveyed]))
        pts_list += [(s[0] - x0, s[1] - n0, *s[2:]) for s in surveyed]
    def clear(px, py, d):
        """False where a surveyed tree stands within d: the survey is the truth there."""
        ok = np.ones(len(px), bool)
        if near is not None and len(px): ok[np.unique(near.query(shapely.points(px, py), predicate='dwithin', distance=d)[0])] = False
        return ok
    osm_t = OSM_TREES.get((tx, ty), []) if not seen_ else []
    if osm_t:
        oa = np.array(osm_t, 'f8'); oa = oa[clear(oa[:, 0], oa[:, 1], 5)]; ok_ = rng.choice(len(KINDS), len(oa), p=MIX) if MIX is not None else np.zeros(len(oa), int)
        pts_list += [(px - x0, py - n0, ph, int(k)) for (px, py, ph), k in zip(oa, ok_)]
    canopy_hits = [k for k in ar_tree.query(bx, predicate='intersects') if AREAS[k][1] in CANOPY_DENSITY and not (DESERT and AREAS[k][1] in OPEN)] if not seen_ else []
    if canopy_hits or DESERT:
        kill = list(bld_geoms)
        kill += [shapely.intersection(ocean_parts[k], bx) for k in oc_tree.query(bx, predicate='intersects')]
        kill += [wt_geo[k] for k in wt_tree.query(bx, predicate='intersects')]
        kill += [ROADS[k][0].buffer(ROADS[k][3] / 2 + 2.5) for k in rd_tree.query(bx, predicate='intersects') if ROADS[k][1] <= 5]
        kill += [RUN[k][0].buffer(RUN[k][2] / 2 + 30) for k in rn_tree.query(bx, predicate='intersects')]
        kill += [RAILS[k][0].buffer(5) for k in rl_tree.query(bx, predicate='intersects')]
        kill += [AREAS[k][0] for k in ar_tree.query(bx, predicate='intersects') if AREAS[k][1] in ('aerodrome', 'pitch', 'apron', 'beach', 'parking')] + GOLF.open(bx)
        T4 = Affine(4, 0, x0, 0, -4, n0 + TILE)
        bm = rasterize([(g, 1) for g in kill if not g.is_empty], out_shape=(250, 250), transform=T4, dtype='u1').astype(bool) if kill else np.zeros((250, 250), bool)
        for k in canopy_hits:
            poly, cls = AREAS[k]; step = CANOPY_DENSITY[cls]
            q = shapely.intersection(poly, bx)
            if q.is_empty or q.area < step * step * 0.4: continue
            shapely.prepare(q)
            bx0, bn0, bx1, bn1 = q.bounds
            xs = np.arange(bx0 + step * 0.5, bx1, step); ys = np.arange(bn0 + step * 0.5, bn1, step)
            if not len(xs) or not len(ys): continue
            gx_, gy_ = np.meshgrid(xs, ys); gx_, gy_ = gx_.ravel(), gy_.ravel()
            gx_ += rng.uniform(-step * 0.38, step * 0.38, len(gx_))
            gy_ += rng.uniform(-step * 0.38, step * 0.38, len(gy_))
            inside = shapely.contains_xy(q, gx_, gy_)
            gx_, gy_ = gx_[inside], gy_[inside]
            if not len(gx_): continue
            cc = np.clip(((gx_ - x0) / 4).astype(int), 0, 249)
            rr = np.clip(((n0 + TILE - gy_) / 4).astype(int), 0, 249)
            ok = ~bm[rr, cc]
            gx_, gy_ = gx_[ok], gy_[ok]
            if near is not None: ok = clear(gx_, gy_, 45); gx_, gy_ = gx_[ok], gy_[ok]
            if not len(gx_): continue
            dry = steep(gx_, gy_) if DESERT and cls == 'park' else np.zeros(len(gx_), bool); wk, wh = grow(rng, veg(gx_, gy_)) if dry.any() else (None, None)
            tk = rng.choice(len(KINDS), len(gx_), p=MIX) if MIX is not None else np.zeros(len(gx_), int)
            for i, (px, py) in enumerate(zip(gx_, gy_)):
                th = (8.5 if cls == 'wood' else 6.5 if cls != 'scrub' else 4.2) + rng.uniform(0, 6.5 if cls == 'wood' else 4.0)
                pts_list.append((float(px - x0), float(py - n0), float(wh[i]), int(wk[i])) if dry[i] else (float(px - x0), float(py - n0), float(th), int(tk[i])))
                if len(pts_list) >= 3200: break
            if len(pts_list) >= 3200: break

        room = 3200 if not seen_ else len(pts_list) + 1500
        if DESERT and len(pts_list) < room:
            # open desert: every natural corner, mapped as such or not mapped at all, grows what its plant community holds
            other = [AREAS[k][0] for k in ar_tree.query(bx, predicate='intersects') if AREAS[k][1] not in OPEN]
            if other: bm |= rasterize([(g, 1) for g in other], out_shape=(250, 250), transform=T4, dtype='u1').astype(bool)
            mine = [AREAS[k][0] for k in ar_tree.query(bx, predicate='intersects') if AREAS[k][1] in OPEN]
            wild = rasterize([(g, 1) for g in mine], out_shape=(250, 250), transform=T4, dtype='u1').astype(bool) if mine else np.zeros((250, 250), bool)
            g_ = np.arange(11.5, TILE, 23.); gx_, gy_ = (a.ravel() for a in np.meshgrid(x0 + g_, n0 + g_)); gx_ = gx_ + rng.uniform(-9, 9, len(gx_)); gy_ = gy_ + rng.uniform(-9, 9, len(gy_))
            cc = np.clip(((gx_ - x0) / 4).astype(int), 0, 249); rr = np.clip(((n0 + TILE - gy_) / 4).astype(int), 0, 249); code = veg(gx_, gy_)
            ok = ~bm[rr, cc] & (wild[rr, cc] | (code >= 0)) & clear(gx_, gy_, 6 if seen_ else 45); gx_, gy_, code = gx_[ok], gy_[ok], code[ok]
            wk, wh = grow(rng, code)
            if seen_: ok = wk <= 2; gx_, gy_, wk, wh = gx_[ok], gy_[ok], wk[ok], wh[ok]  # the laser has the trees; it misses scrub, and most saguaros, which are too thin for it
            pts_list += [(px - x0, py - n0, h, int(k)) for px, py, h, k in zip(gx_, gy_, wh, wk)][:room - len(pts_list)]

    pts = np.array([(*p, 0., 0.)[:6] for p in pts_list], 'f4') if pts_list else np.zeros((0, 6), 'f4'); wide = leaf = None
    if seen_ and len(pts):
        photo = PHOTOS.get(tx, ty) if PHOTOS else None; laser = LASER.get(tx, ty) if LASER else None; half = lambda a: np.repeat(np.repeat(a, 2000 // len(a), 0), 2000 // len(a), 1) if len(a) < 2000 else a
        *told, cable = crowns.measure(pts[:, 0], pts[:, 1], pts[:, 2], pts[:, 4], (half(laser[0]) - half(laser[1]))[::-1] if laser else None, photo[::-1] if photo is not None else None)
        for g_, k_ in INFRA.planted if INFRA.on else []: m_ = shapely.contains_xy(g_, pts[:, 0] + x0, pts[:, 1] + n0) & (pts[:, 5] != 1) & (pts[:, 2] > 4); pts[m_, 3] = k_; pts[m_, 5] = 1
        bare = np.isin(veg(pts[:, 0] + x0, pts[:, 1] + n0), BARE)  # and in a preserve nothing that is not green in the photograph is a tall shade tree: the masts on South Mountain
        pts = crowns.sized(pts, (tx + 100) * 1000 + ty + 100, bare | (told[0] < .2) & shapely.contains_xy(shapely.union_all([AREAS[k][0] for k in ar_tree.query(bx, predicate='intersects') if AREAS[k][1] == 'reserve']), pts[:, 0] + x0, pts[:, 1] + n0)); code = pts[:, 3].astype(int); leaf = crowns.pack(crowns.model(code % 8, code // 8), *told); leaf[pts[:, 4] <= 0] = 0; stay = ~(cable & (pts[:, 5] == 2)); pts, leaf = pts[stay], leaf[stay]  # a power line is not a row of palms, but a tree on a city's own list is a tree
    if len(pts):  # none grows in a lane
        at_ = LANES.beside(pts[:, :2] + (x0, n0), rd_tree, RAISED); ok = ~np.isnan(at_[:, 0]) & (np.abs(at_ - (x0 + 500, n0 + 500)) <= 500).all(1); pts = pts[ok]; pts[:, :2] = at_[ok] - (x0, n0); leaf = leaf[ok] if leaf is not None else None
    if len(pts): ok = ~shapely.contains_xy(TREELESS, pts[:, 0] + x0, pts[:, 1] + n0); pts = pts[ok]; leaf = leaf[ok] if leaf is not None else None
    tr = np.zeros((len(pts), 4), 'i2')
    if len(pts):
        z = height(pts[:, 0] + x0, pts[:, 1] + n0)
        tr[:, 0] = np.clip(np.round((pts[:, 0] - 500) * Q), -32767, 32767)
        tr[:, 1] = np.clip(np.round(z * Q), -32767, 32767)
        tr[:, 2] = np.clip(np.round(-(pts[:, 1] - 500) * Q), -32767, 32767)
        tr[:, 3] = np.clip(np.round(pts[:, 2] * 10), 14 if DESERT or TREES else 20, 350) + 512 * pts[:, 3].astype('i2')
        mix = np.random.default_rng((tx + 100) * 1000 + ty + 100).permutation(len(tr)); tr = tr[mix]
        if seen_: wide = np.clip(np.round(pts[mix, 4] * 16), 0, 255).astype('u1')[:, None]; leaf = leaf[mix]
    la = lamp_rows(tx, ty)
    if len(tr) or len(la): write(f'{OUT}/t/{tx}_{ty}.bin', {}, {'t': tr if len(tr) else None, 'w': wide, 'x': leaf, 'l': la if len(la) else None})
    keep = [t for t in tall if t[5] - t[1] > 10 or t[6] > 320]
    return (tx, ty, B.n, M.n, len(tr), len(la), keep)

def lamp_rows(tx, ty):
    """The lamps of a tile as they are stored."""
    li = LIGHTS.get((tx, ty)); la = np.zeros((0 if li is None else len(li), 4), 'i2')
    if len(la): la[:, :3] = np.clip(np.round(np.column_stack([li[:, 0] - tx * TILE - 500, li[:, 2], ty * TILE + 500 - li[:, 1]]) * Q), -32767, 32767)
    return la
def roadside_tile(tx, ty):
    """The trees and lamps of a tile already baked, where the roads are now: a tree that would stand in a lane goes beside it, and the lamps are set out anew."""
    f = f'{OUT}/t/{tx}_{ty}.bin'
    if not os.path.exists(f + '.gz'): return 0, 0
    _, s = codec.read(f + '.gz'); s = {k: np.array(v) for k, v in s.items()}; moved = gone = 0
    if 't' in s:
        t = s['t']; q = np.column_stack([t[:, 0] / Q + tx * TILE + 500, ty * TILE + 500 - t[:, 2] / Q]); to = LANES.beside(q, rd_tree, RAISED); ok = ~np.isnan(to[:, 0]) & (np.abs(to - (tx * TILE + 500, ty * TILE + 500)) <= 500).all(1); far = ok & (np.hypot(*(to - q).T) > .05)
        t[far] = np.column_stack([np.round((to[far, 0] - tx * TILE - 500) * Q), np.round(height(*to[far].T) * Q), np.round((ty * TILE + 500 - to[far, 1]) * Q), t[far, 3]]).astype('i2'); moved, gone = int(far.sum()), int((~ok).sum())
        for k in ('t', 'w', 'x'):
            if k in s: s[k] = s[k][ok]
    la = lamp_rows(tx, ty); s['l'] = la if len(la) else None; write(f, {}, {k: v if v is not None and len(v) else None for k, v in s.items()}); return moved, gone
def run(job):
    k, tx, ty = job
    try: return k, {'g': ground_tile, 'f': far_tile, 'b': building_tile, 's': roadside_tile}[k](tx, ty)
    except Exception: print('ERR', job, traceback.format_exc()[-900:], flush=True); return k, None

if __name__ == '__main__':
    jobs = []
    rng = [(tx, ty) for tx in range(TX0, TX1 + 1) for ty in range(TY0, TY1 + 1)]
    part = [tuple(int(v) // 4 for v in b.split(',')) for b in ONLY.split(';')] if ',' in ONLY else [(*t, *t) for t in INFRA.blocks()] if ONLY == 'infrastructure' else []
    if part: rng = [(x, y) for x, y in rng if any(a <= x // 4 <= c and b <= y // 4 <= d for a, b, c, d in part)]
    if ONLY == 'core': rng = [(x, y) for x, y in rng if -14 <= x <= 14 and -12 <= y <= 12]
    jobs += [('s' if GROUND else 'b', *t) for t in rng] + [('g', *t) for t in rng]
    fr = sorted({(math.floor(x / 4), math.floor(y / 4)) for x, y in rng}); jobs += [('f', *t) for t in fr]
    jobs.sort(key=lambda j: (abs(j[1]) + abs(j[2])) * (4 if j[0] == 'f' else 1))
    man = {'g': [], 'f': [], 'b': [], 'm': [], 'l': [], 't': []}; far = collections.defaultdict(list); tot = collections.Counter()
    ncpu = min(16, max(4, (os.cpu_count() or 8) - 1), len(jobs) // 4 + 1)
    with Pool(ncpu) as p:
        for c, (k, r) in enumerate(p.imap_unordered(run, jobs, chunksize=2)):
            if c % 500 == 0: log(c, '/', len(jobs), dict(tot))
            if r is None: continue
            if k == 'g': man['g'].append(r[:2]); tot['gbase'] += r[2]; tot['gover'] += r[3]
            elif k == 'f': man['f'].append(r[:2]); tot['fover'] += r[3]
            elif k == 's': tot['trees moved'] += r[0]; tot['trees left out'] += r[1]
            else:
                tx, ty, bn, mn, tn, ln, keep = r; tot['bv'] += bn; tot['mv'] += mn; tot['trees'] += tn; tot['lamps'] += ln
                if bn: man['b'].append((tx, ty))
                if mn: man['m'].append((tx, ty))
                if tn or ln: man['t'].append((tx, ty))
                far[(math.floor(tx / 4), math.floor(ty / 4))] += keep
    roadlines.bake(OUT, ROADS, REFS, PROF, height, LIMIT.bounds, log, LANES.width, PLAIN_)
    if GROUND: log('done, the ground only', dict(tot), len(man['g'])); sys.exit()
    for (tx, ty), items in far.items():
        B = BMesh(); ox, on = tx * 4000 + 2000, ty * 4000 + 2000
        for v, z0, sty, r, i, top, a, tint in items: B.add(v, z0, sty, r, i, top, ox, on, tint)
        if B.n: write(f'{OUT}/l/{tx}_{ty}.bin', {}, B.secs()); man['l'].append((tx, ty)); tot['lv'] += B.n
    # A place always has buildings. Zero vertices means the Overture clip or the frame transform is
    # wrong, and an empty city ships silently otherwise.
    if not tot['bv']:
        raise SystemExit('bake produced no building vertices: check the Overture clip against geo.py')
    HG16 = np.round(HG * Q).astype('<i2')
    open(f'{OUT}/height.bin.gz', 'wb').write(gzip.compress(HG16.tobytes(), 6))
    if part:  # the rest of the city stands as it was; a tile that is new joins the list
        meta = json.load(open(f'{OUT}/meta.json', encoding='utf8')); new = {k: sorted({tuple(t) for t in v} - {tuple(t) for t in meta['tiles'][k]}) for k, v in man.items()}
        for k, v in new.items(): meta['tiles'][k] += [list(t) for t in v]
        meta['mats'] = list(MAT); meta.pop('infrastructure', None); meta.update({'infrastructure': sorted(set(INFRA.tiles) & {tuple(t) for t in meta['tiles']['b']})} if INFRA.on else {})  # a freeway goes on past the edge of the map
        json.dump(meta, open(f'{OUT}/meta.json', 'w'), separators=(',', ':'))
        log('done, those tiles only', dict(tot), {k: len(v) for k, v in man.items()}, 'new', {k: len(v) for k, v in new.items() if v}); sys.exit()
    places = [dict(n=n, k=k, x=round(x), y=round(y)) for x, y, k, n, pop in L['place'] if k in ('city', 'town', 'suburb', 'neighbourhood', 'village', 'hamlet', 'quarter', 'island', 'islet', 'locality', 'square')]
    poi = [dict(n=n, k=f'{k}={v}', x=round(x), y=round(y), a=round(a), w=1 if wd else 0) for x, y, k, v, n, wd, a, oid in L['poi'] if X0 < x < X1 and N0 < y < N1]
    hd = [dict(n=n, x=round(g.representative_point().x), y=round(g.representative_point().y), a=round(g.area), r=[[round(a), round(b)] for a, b in max(polys(g), key=lambda p: p.area).simplify(12).exterior.coords]) for n, g in HOODS]
    st = {}
    for g, c, m, w, br, ly, one, nl, name, link, _lit in ROADS:
        if name and c <= 5:
            p = g.interpolate(.5, normalized=True); k = (name, round(p.x / 2500), round(p.y / 2500))
            if k not in st or g.length > st[k][2]: st[k] = (round(p.x), round(p.y), g.length)
    json.dump(dict(lat0=LAT0, lon0=LON0, mLat=M_LAT, mLon=M_LON, tile=TILE, cell=CELL, gx0=GX0, gn0=GN0, gw=GW, gh=GH, mats=list(MAT), styles=list(STY), tiles=man, hoods=hd, built=time.strftime('%Y-%m-%d'), city=CITY_ID, sea=bool(ocean_parts), **({'infrastructure': sorted(set(INFRA.tiles) & {tuple(t) for t in man['b']})} if INFRA.on else {}), **({'kinds': KINDS} if DESERT or TREES else {}), **({'marks': [{'n': m.name, 'x': round(m.x), 'z': round(-m.n), **m.state} for m in MARKS if m.state and len(m.move)]} if any(m.state for m in MARKS) else {})), open(f'{OUT}/meta.json', 'w'), separators=(',', ':'))
    json.dump(dict(places=places, poi=poi, streets=[[k[0], v[0], v[1]] for k, v in st.items()]), open(f'{OUT}/places.json', 'w'), separators=(',', ':'))
    log('done', dict(tot), {k: len(v) for k, v in man.items()})
