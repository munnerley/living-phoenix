"""The gates of an airport: where a plane stands at each, and the bridges people board by, both as OpenStreetMap has them.

  gates.py stands <region.osm.pbf>    writes cities/<CITY>/stands.json: "stands" [name, lat, lon of the nose wheel, heading] and "bridges" [name, [[lat, lon], ...] from the building to the plane]
  gates.py tiles <folder of a map>    puts the bridges, and the terminals that have changed in landmarks.json ("leave", "fit"), into a map that is baked already (then run codec.py on it)

How long and how wide a bridge is drawn, how high and in what colours, is a likeness: only the line it follows is mapped. Its end is set to the door of a plane on the stand."""
import json, math, os, re, sys
import numpy as np, shapely
from shapely.geometry import LineString
from landmarks import GLASS, MATT, Q

NAME = r'[A-Z]\d+[A-Z]?'
TUNNEL, FRAME, HOOD, LEG, PANE = (208, 190, 157), (166, 147, 119), (61, 72, 65), (80, 92, 82), (30, 40, 58)

def stands(lines, gates, near=60):
    """Where a plane stands: [(name, x, north, heading)] for each line that leads to a gate. Its end is where the nose wheel stops, and the last stretch of it says which way the plane points.
    lines are [(name, [(x, north), ...])] drawn from either end, gates [(name, x, north)] with the ends of the boarding bridges among them, which may have no name."""
    out, seen, at = [], set(), np.array([g[1:] for g in gates], float).reshape(-1, 2)
    if not len(at): return out
    for name, l in lines:
        p = np.asarray(l, float); a, b = (np.hypot(*(at - p[i]).T).min() for i in (0, -1)); p = p[::-1] if a < b else p; d = np.hypot(*(at - p[-1]).T)
        if min(a, b) > near or len(p) < 2: continue
        if not re.fullmatch(NAME, name or ''): name = next((gates[i][0] for i in np.argsort(d) if d[i] < near and gates[i][0]), '')
        g = LineString(p); q = shapely.get_coordinates(g.interpolate(max(0., g.length - 20)))[0]; h = p[-1] - q; k = (name, *np.round(p[-1]))
        if k in seen or g.length < 5: continue
        seen.add(k); out.append((name, *p[-1], math.degrees(math.atan2(*h)) % 360))
    return sorted(out, key=lambda s: ([int(t) if t.isdigit() else t for t in re.split(r'(\d+)', s[0])], s[1]))

def docked(line, name, S, reach=16):
    """A bridge as (its line from the building to the plane, the way the plane points or None). It ends at the door on the plane's left, if it comes that near to it."""
    p = np.asarray(line, float)
    if not S: return p, None
    door = lambda s: np.array(s[1:3]) + 2.3 * np.array([-math.cos(math.radians(s[3])), math.sin(math.radians(s[3]))]); far = lambda s: min(np.hypot(*(p[i] - door(s))) for i in (0, -1))
    s = min([s for s in S if s[0] == name] or S, key=far)
    if np.hypot(*(p[0] - door(s))) < np.hypot(*(p[-1] - door(s))): p = p[::-1]
    if far(s) > reach: return p, None
    p = p.copy(); p[-1] = door(s); keep = [0] + [i for i in range(1, len(p) - 1) if np.hypot(*(p[i] - p[-1])) > 5] + [len(p) - 1]; return p[keep], s[3]

class Mesh:
    def __init__(s): s.p, s.n, s.c, s.i = [], [], [], []
    def face(s, q, c, made=MATT):
        q = np.asarray(q, float); n = np.cross(q[1] - q[0], q[2] - q[0]); l = np.linalg.norm(n)
        if l < 1e-9: return
        k = len(s.p); s.p += list(q); s.n += [n / l] * len(q); s.c += [(*c, made, 0)] * len(q); s.i += [(k, k + j, k + j + 1) for j in range(1, len(q) - 1)]
    def beam(s, a, b, w, h, c, made=MATT, top=None):
        """A box from a to b (each x, north, height of its floor), w wide and h high."""
        a, b = np.asarray(a, float), np.asarray(b, float); u = b[:2] - a[:2]; u = u / max(np.hypot(*u), 1e-9); r = np.array([u[1], -u[0], 0]) * w / 2; up = np.array([0, 0, h]); A, B, C, D = a - r, a + r, b + r, b - r
        s.face([A + up, B + up, C + up, D + up], top or c); s.face([D, C, B, A], c); s.face([B, C, C + up, B + up], c, made); s.face([D, A, A + up, D + up], c, made); s.face([A, B, B + up, A + up], c); s.face([C, D, D + up, C + up], c)
    def drum(s, x, n, lo, hi, r, c, sides=10):
        t = np.arange(sides) * 2 * math.pi / sides; q = np.column_stack([x + r * np.cos(t), n + r * np.sin(t)]); s.face([(*v, hi) for v in q], c)
        for i in range(sides): a, b = q[i], q[(i + 1) % sides]; s.face([(*a, lo), (*b, lo), (*b, hi), (*a, hi)], c)

def bridge(m, p, hd, z):
    """One bridge along p, z being the ground at each of its points: a round foot at the building, the tunnel, legs near its far end and the hood that meets the plane."""
    g = LineString(p); L = max(g.length, 1e-6); base = float(z[-1]); lift = lambda d: max(4.2 + float(z[0]) - base, 3.) * (1 - d / L) + 2.75 * d / L; at = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p, axis=0).T))])
    m.drum(*p[0], float(z[0]) - 1.5, base + lift(0) + 3.2, 2.3, FRAME)
    for i in range(1, len(p) - 1): m.drum(*p[i], base + lift(at[i]) - .15, base + lift(at[i]) + 2.95, 1.75, FRAME)
    for i in range(len(p) - 1):
        a, b = (*p[i], base + lift(at[i])), (*p[i + 1], base + lift(at[i + 1])); m.beam(a, b, 2.9, 2.8, TUNNEL, top=FRAME); m.beam((*a[:2], a[2] + 1.15), (*b[:2], b[2] + 1.15), 3., .8, PANE, GLASS)
    d = max(L - 5.5, L * .6); q, w = (shapely.get_coordinates(g.interpolate(v))[0] for v in (d, min(L, d + .5))); u = (w - q) / max(np.hypot(*(w - q)), 1e-9); r = np.array([u[1], -u[0]])
    for k in (-1.2, 1.2): m.beam((*(q + r * k - u * .25), base - 1.), (*(q + r * k + u * .25), base - 1.), .5, lift(d) + 1., LEG)
    m.beam((*(q - r * 1.7), base + .1), (*(q + r * 1.7), base + .1), 1.1, .9, LEG)
    if hd is not None: f = np.array([math.sin(math.radians(hd)), math.cos(math.radians(hd))]); o = np.array([-f[1], f[0]]); m.beam((*(p[-1] + o * 3.), base + 2.6), (*(p[-1] + o * .1), base + 2.6), 3.7, 3.1, HOOD)

class Gates:
    """The bridges of each tile as one model, as landmarks.sections takes it. Its origin is the middle of the bridges, not of the tile: a corner is kept as
    16 bits from there, 512 m at most, and a bridge that crosses the edge of its tile is further than that from the tile's middle."""
    name, move, secs = 'Boarding bridges', np.zeros((0, 3)), 0.
    def __init__(s, tile, rows, height):
        s.tile = tile; m = Mesh(); at = [height(p[:, 0], p[:, 1]) for p, _ in rows]; s.z = float(np.median(np.concatenate(at)))
        for (p, hd), z in zip(rows, at): bridge(m, p, hd, z)
        p = np.array(m.p); s.x, s.n = (float(v) for v in ((p.min(0) + p.max(0)) / 2)[:2].round(2))
        if np.abs(p[:, :2] - (s.x, s.n)).max() * Q > 32767: raise SystemExit(f'the boarding bridges of tile {tile} are wider than a kilometre')
        s.p, s.nn, s.c, s.i = p - (s.x, s.n, s.z), np.array(m.n), np.array(m.c, 'u1'), np.array(m.i, 'u4'); s.top = float(s.p[:, 2].max())

def load(folder, fwd, height):
    """{tile: its Gates}; none for a city without stands.json."""
    f, by = folder + '/stands.json', {}
    if not os.path.exists(f): return by
    with open(f, encoding='utf8') as r: d = json.load(r)
    S = [(n, *map(float, fwd(lon, lat)), h) for n, lat, lon, h in d['stands']]
    for name, l in d.get('bridges', []): q = np.array(l, float); p, hd = docked(np.column_stack(fwd(q[:, 1], q[:, 0])), name, S); by.setdefault(tuple(int(v // 1000) for v in p[0]), []).append((p, hd))
    return {t: Gates(t, rows, height) for t, rows in by.items()}

def find(pbf, out):
    import osmium
    from geo import E, N, S as S_, W, fwd, inv
    L, G, B = [], [], []; inside = lambda lon, lat: W < lon < E and S_ < lat < N
    class Read(osmium.SimpleHandler):
        def node(s, n):
            if n.tags.get('aeroway') == 'gate' and inside(n.location.lon, n.location.lat): G.append((n.tags.get('ref', ''), *map(float, fwd(n.location.lon, n.location.lat))))
        def way(s, w):
            k = w.tags.get('aeroway')
            if k not in ('parking_position', 'jet_bridge'): return
            c = [(q.lon, q.lat) for q in w.nodes if q.location.valid()]
            if len(c) < 2 or not inside(*c[0]): return
            p = np.column_stack(fwd(*np.array(c).T)).tolist()
            if k == 'jet_bridge': G.extend(('', *q) for q in p); B.append((w.tags.get('ref', ''), p))
            else: L.append((w.tags.get('ref', ''), p))
    Read().apply_file(pbf, locations=True); S = stands(L, G); ll = lambda x, y: [round(float(v), 6) for v in inv(x, y)[::-1]]; j = lambda v: json.dumps(v, ensure_ascii=False)
    note = 'Where a plane stands at each gate (its name, latitude and longitude of the nose wheel, heading) and the line of each boarding bridge. (c) OpenStreetMap contributors (ODbL); made by tools/bake/gates.py'
    rows = [[n, *ll(x, y), round(h) % 360] for n, x, y, h in S]; bridges = [[n, [ll(*q) for q in p]] for n, p in sorted(B)]
    with open(out + '/stands.json', 'w', encoding='utf8') as f: f.write('{\n "note": ' + j(note) + ',\n "stands": [\n  ' + ',\n  '.join(map(j, rows)) + '\n ],\n "bridges": [\n  ' + ',\n  '.join(map(j, bridges)) + '\n ]\n}\n')
    print(len(rows), 'stands,', len(bridges), 'bridges')

def ground(city):
    """The heights of a baked map, as the bake reads them between the points of its grid."""
    import codec, gzip
    with open(city + '/meta.json') as f: m = json.load(f)
    H = codec.dec(gzip.open(city + '/height.bin.gz').read()[4:], m['gw'] * m['gh'], 'i2', 1).reshape(m['gh'], m['gw']); H = np.cumsum(H.astype('i4'), 1).astype('f8') * m.get('hq', 1 / 16)
    def at(x, n):
        u, v = (np.asarray(x, float) - m['gx0']) / m['cell'], (np.asarray(n, float) - m['gn0']) / m['cell']; i, j = np.clip(u.astype(int), 0, m['gw'] - 2), np.clip(v.astype(int), 0, m['gh'] - 2); a, b = u - i, v - j
        return H[j, i] * (1 - a) * (1 - b) + H[j, i + 1] * a * (1 - b) + H[j + 1, i] * (1 - a) * b + H[j + 1, i + 1] * a * b
    return at

def splice(head, s, marks, tx, ty):
    """The head and sections of a tile with these models in it, each in place of the one of its name."""
    import landmarks
    new, L = landmarks.sections(marks, tx, ty); names = {m['n'] for m in new}; out, A = [], {k: [] for k in L}; v = t = 0
    for m, src in [(m, s) for m in head.get('marks', []) if m['n'] not in names] + [(m, L) for m in new]:
        a, b = slice(m['v'][0], sum(m['v'])), slice(m['i'][0], sum(m['i']))
        for k in ('lp', 'ln', 'lc'): A[k].append(src[k][a])
        A['li'].append(src['li'][b]); out.append({**m, 'v': [v, m['v'][1]], 'i': [t, m['i'][1]]}); v += m['v'][1]; t += m['i'][1]
    return {**head, 'marks': out}, {**s, **{k: np.concatenate(a) for k, a in A.items()}}

def tiles(city, folder, fwd):
    import codec, landmarks
    height = ground(city); by = {t: [g] for t, g in load(folder, fwd, height).items()}
    for m in landmarks.load(folder, fwd, height, lambda spec: 'leave' in spec or 'fit' in spec): by.setdefault(m.tile, []).append(m)
    for (x, y), marks in sorted(by.items()):
        f = f'{city}/b/{x}_{y}.bin'
        if not os.path.exists(f + '.gz'): print('no tile', x, y); continue
        head, s = codec.read(f + '.gz')
        for m in marks: m.z = next((o['at'][1] for o in head.get('marks', []) if o['n'] == m.name and m.name != Gates.name), m.z)
        codec.write(f, *splice(head, s, marks, x, y)); print((x, y), [m.name for m in marks])

if __name__ == '__main__':
    from geo import CITY_DIR, fwd
    if sys.argv[1:2] == ['stands']: find(sys.argv[2], CITY_DIR)
    elif sys.argv[1:2] == ['tiles']: tiles(sys.argv[2], CITY_DIR, fwd)
    else: raise SystemExit(__doc__)
