"""Transit lines with elevation, from the GTFS files the city lists in bake.json -> city/shapes.json

bake.json:  "gtfs": ["https://.../gtfs.zip", ...]   (tools/bake/world.sh downloads them to .geo/<city>/misc/gtfs_<n>.zip)
Rail, metro and tram routes are keyed by route_id, buses by their short name: a vehicle feed that reports the same
route_id has its trains drawn on these lines. A shape in the files is a sketch of the way; the line drawn is made of the mapped tracks
that it goes by (tracks.py), one line for each direction, in the direction its trains run."""
import sys, os, re, json, csv, io, pickle, zipfile, gzip, collections, numpy as np, shapely
from shapely.geometry import box
from scipy import ndimage
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from geo import *
from tracks import Tracks, unfolded, whole
from buslanes import Roads

GEO, OUT = sys.argv[1:3]
_h = gzip.open(OUT + '/height.bin.gz').read()
if _h[:4] == b'LBH2':
    _n = GH * GW
    _z = np.frombuffer(_h, 'u1', _n, 4).astype('i4') | (np.frombuffer(_h, 'u1', _n, 4 + _n).astype('i4') << 8)
    _d = ((_z >> 1) ^ -(_z & 1)).astype('i2').astype('i4')
    HG = np.cumsum(np.cumsum(_d).astype('i2').astype('i4').reshape(GH, GW), axis=1).astype('i2') / 16
else:
    HG = np.frombuffer(_h, '<i2').reshape(GH, GW) / 16

def height(x, n):
    fx = np.clip((np.asarray(x) - GX0) / CELL, 0, GW - 1.001)
    fn = np.clip((np.asarray(n) - GN0) / CELL, 0, GH - 1.001)
    i, j = fx.astype(int), fn.astype(int); a, b = fx - i, fn - j
    return (HG[j, i] * (1 - a) + HG[j, i + 1] * a) * (1 - b) + (HG[j + 1, i] * (1 - a) + HG[j + 1, i + 1] * a) * b

# what is raised above the ground there (infrastructure.py): what runs along it is drawn at its height
DECKS = {'r': [], 't': []}
if os.path.exists(GEO + '/decks.pkl'):
    for tag, line, s, z in pickle.load(open(GEO + '/decks.pkl', 'rb')):
        DECKS[tag].append((line, s, None if z is None or np.max(z - height(*shapely.get_coordinates(line).T)) < .5 else z))  # None: on the ground
TREES = {k: shapely.STRtree([d[0] for d in v]) for k, v in DECKS.items()}
def on_deck(tag, p, reach):
    """The height of the deck that each point of a line runs along, NaN where there is none."""
    out = np.full(len(p), np.nan)
    if not DECKS[tag] or len(p) < 2: return out
    d = np.gradient(p, axis=0); d /= np.hypot(*d.T)[:, None].clip(1e-6); best = np.full(len(p), reach); a, b = TREES[tag].query(shapely.points(p), predicate='dwithin', distance=reach)
    for i, k in zip(a, b):
        line, s, z = DECKS[tag][k]; q = line.project(shapely.Point(p[i])); u = shapely.get_coordinates([line.interpolate(max(0, q - 3)), line.interpolate(q + 3)]); u = u[1] - u[0]; away = line.distance(shapely.Point(p[i]))
        if away < best[i] and abs(u @ d[i]) > .9 * np.hypot(*u): best[i] = away; out[i] = np.nan if z is None else np.interp(q, s, z)
    m = np.median([out[:-2], out[1:-1], out[2:]], 0); ok = np.isfinite(m); out[1:-1][ok] = m[ok]  # not up to another deck, or down to a street, for one point where they cross
    return out

LIMIT = box(X0 - 2000, N0 - 2000, X1 + 2000, N1 + 2000)
# the mapped railways, tunnels too: trains run on these, each direction on its own track
_osm = GEO + '/osm/layers.pkl'
TRACKS = Tracks([(r[0], r[1], r[6]) for r in pickle.load(open(_osm, 'rb'))['rail']]) if os.path.exists(_osm) else None
ROADS = Roads.drawn(OUT)   # the roads as they are drawn: a bus keeps to the right of its own
rail, bus = {}, {}

# GTFS route_type (basic and extended) -> how the line is drawn. Ferries and cable cars are left to their positions.
def kind(t):
    t = int(t or 3)
    if t in (0, 5, 12) or 900 <= t < 1000: return 'lightrail'
    if t == 1 or 400 <= t < 500: return 'subway'
    if t == 2 or 100 <= t < 200: return 'commuter'
    if t in (3, 11) or 200 <= t < 300 or 700 <= t < 900: return 'bus'
    return None
RAIL = .4  # m: how far above the ground, or the deck, a train stands
DEFAULT = dict(lightrail='#2a9d5c', subway='#d1495b', commuter='#7a5ea8')

def load_gtfs(zip_path):
    if not os.path.exists(zip_path): return
    z = zipfile.ZipFile(zip_path)
    if 'shapes.txt' not in z.namelist(): print('no shapes.txt in', zip_path, flush=True); return
    rd = lambda f: csv.DictReader(io.TextIOWrapper(z.open(f), 'utf-8-sig'))
    routes = {r['route_id']: r for r in rd('routes.txt')}
    # pick up to 2 representative shapes per (route_short_name, direction_id)
    by_rd = collections.defaultdict(collections.Counter)
    for t in rd('trips.txt'):
        sid = t.get('shape_id')
        if not sid or t['route_id'] not in routes: continue
        r = routes[t['route_id']]
        if not kind(r.get('route_type')): continue
        key = (r.get('route_short_name') or r.get('route_long_name') or t['route_id'], t.get('direction_id') or '0', t['route_id'])
        by_rd[key][sid] += 1
    want = collections.defaultdict(list)
    for (rname, d, rid), cnt in by_rd.items():
        top_sid = cnt.most_common(1)[0][0]
        want[top_sid].append((rname, int(d) if d.isdigit() else 0, rid))

    pts = collections.defaultdict(list)
    for r in rd('shapes.txt'):
        sid = r['shape_id']
        if sid in want:
            pts[sid].append((int(r['shape_pt_sequence']), float(r['shape_pt_lon']), float(r['shape_pt_lat'])))

    seen = collections.defaultdict(list)
    for sid, v in pts.items():
        if len(v) < 2: continue
        a = np.array(sorted(v))
        # quick bbox reject in degrees
        if a[:, 1].max() < W - 0.05 or a[:, 1].min() > E + 0.05 or a[:, 2].max() < S - 0.05 or a[:, 2].min() > N + 0.05:
            continue
        x, n = fwd(a[:, 1], a[:, 2])
        raw = shapely.LineString(np.column_stack([x, n]))
        for seg in whole(raw, LIMIT):
            if seg.length <= 80: continue
            g = seg.simplify(4)
            for rname, d, rid in want[sid]:
                if any(g.hausdorff_distance(o) < 40 for o in seen[rname, d]) or len(seen[rname, d]) >= 3:
                    continue
                seen[rname, d].append(g)
                r = routes[rid]; mode = kind(r.get('route_type'))
                if mode != 'bus':
                    on = TRACKS and TRACKS.follow(unfolded(seg), mode)
                    if on is None:  # no tracks mapped there: along the timetable's own line
                        print('  no tracks for', rid, d, round(seg.length), 'm', flush=True); p = shapely.get_coordinates(shapely.line_interpolate_point(g, np.linspace(0, g.length, max(2, int(g.length / 40) + 1))))
                    else: p = shapely.get_coordinates(shapely.segmentize(on.simplify(.1), 20))[:, :2]
                    q = shapely.LineString(p); at = shapely.line_locate_point(q, shapely.points(p)) if q.is_simple else np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p, axis=0).T))]); even = np.arange(0, q.length + 5, 5.).clip(0, q.length); e = shapely.get_coordinates(shapely.line_interpolate_point(q, even))
                    yy = np.interp(at, even, ndimage.gaussian_filter1d(height(e[:, 0], e[:, 1]), 2, mode='nearest')) + RAIL; up = on_deck('t', p, 8); yy = np.where(np.isfinite(up), up + RAIL, yy)
                    col = '#' + r['route_color'] if re.fullmatch(r'[0-9A-Fa-f]{6}', r.get('route_color') or '') else DEFAULT[mode]
                    R = rail.setdefault(rid, dict(color=col, name=r.get('route_long_name') or r.get('route_short_name') or rid, type=mode, lines=[]))
                    R['lines'].append([round(float(val), 1) for row in zip(p[:, 0], -p[:, 1], yy, np.zeros(len(p), int)) for val in row])
                else:
                    if ROADS: g = shapely.LineString(ROADS.keep_right(shapely.get_coordinates(g)))
                    at0 = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(shapely.get_coordinates(g), axis=0).T))]); at = np.unique(np.concatenate([at0, np.arange(0, g.length, 25)]));  # by distance along it, as a route can pass the same place twice
                    coords = shapely.get_coordinates(shapely.line_interpolate_point(g, at)); up = on_deck('r', coords, 16 if ROADS else 9); corner = np.isin(at, at0); near = np.isfinite(np.concatenate([[np.nan], up, [np.nan]])); keep = corner | near[1:-1] | near[:-2] | near[2:]
                    L_ = []
                    for (cx, cy), z in zip(coords[keep], up[keep]):
                        L_ += [round(float(cx), 1), round(float(-cy), 1), round(float(z) + .25, 1) if z == z else -1]
                    bus.setdefault(rname, []).append([d] + L_)

import glob
for f in sorted(glob.glob(GEO + '/misc/gtfs_*.zip')): load_gtfs(f)

json.dump(dict(rail=rail, bus=bus, **({'curb': 1} if ROADS else {})), open(OUT + '/shapes.json', 'w'), separators=(',', ':'))
print('shapes baked:', len(rail), 'rail routes,', len(bus), 'bus routes', flush=True)
