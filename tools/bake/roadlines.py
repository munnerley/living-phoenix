"""The middle line of every road, bridges and ramps at their own height, for what the page lays over the roads: the live traffic
(web/src/live/flow.ts), and the names and route numbers beside it. They are files of their own, city/w/, so a city that is
already baked gets them without another bake:  bake.py GEO OUT lines

city/w/<x>_<y>.bin    4 km squares as in city/f/, the main roads (section names in capitals) and the neighbourhood streets apart
city/w/far.bin        the main roads of the whole city, coarser, for the view from high up
city/w/signs.json     where a route number or the name of a main road may stand
city/w/meta.json      which squares there are, and their version"""
import collections, gzip, hashlib, json, math, os, re, numpy as np, shapely
from codec import write

Q = 16.                       # places are kept to 1/16 m, from the middle of the square and, in height, from its lowest road
SZ = 4000                     # the side of a square
STEP = 10.                    # how closely the ground beneath a road is felt
FLAT, NEAR, WIDE = .12, .10, .25  # how far a line may leave the road it stands for: in height, to its side, and in how wide it is
CLASSES = 6                   # motorway, trunk, primary, secondary, tertiary, street: what carries traffic
MAIN = 5                      # those before a neighbourhood street
ONE, LINK, RAISED = 8, 16, 32  # beside the class, in one byte

def thin(c, side, high):
    """Which points of a line in space to keep so that it leaves the others by no more than this to the side and in height (Douglas and Peucker's way). A fourth column is its width."""
    keep = np.zeros(len(c), bool); keep[[0, -1]] = True; todo = [(0, len(c) - 1)]
    while todo:
        a, b = todo.pop()
        if b - a < 2: continue
        d = c[b, :2] - c[a, :2]; l = np.hypot(*d); v = c[a + 1:b] - c[a]
        t = np.clip((v[:, :2] @ d) / (l * l), 0, 1) if l > 1e-6 else np.zeros(b - a - 1)
        off = np.maximum(np.hypot(*(v[:, :2] - t[:, None] * d).T) / side, np.abs(v[:, 2] - t * (c[b, 2] - c[a, 2])) / high)
        if c.shape[1] > 3: off = np.maximum(off, np.abs(v[:, 3] - t * (c[b, 3] - c[a, 3])) / WIDE)
        i = int(off.argmax())
        if off[i] > 1: keep[a + 1 + i] = True; todo += [(a, a + 1 + i), (a + 1 + i, b)]
    return keep

def line(g, prof, height, width=None):
    """A road as points in space. prof: its (measure, points, heights) where it is raised, else it lies on the ground. width: how wide it is at such measures, as a fourth column."""
    if prof is not None: s, p, z = prof; c = np.column_stack([np.asarray(p, float)[:, :2], np.asarray(z, float) + .05]); return c if width is None else np.column_stack([c, np.broadcast_to(width(np.asarray(s, float)), len(c))])
    n = max(1, int(math.ceil(g.length / STEP))); own = shapely.line_locate_point(g, shapely.points(shapely.get_coordinates(g)[:, :2]))
    m = np.unique(np.r_[np.linspace(0, g.length, n + 1), own].round(2)); p = shapely.get_coordinates(shapely.line_interpolate_point(g, m)); c = np.column_stack([p, height(p[:, 0], p[:, 1])]); return c if width is None else np.column_stack([c, np.broadcast_to(width(m), len(c))])

def cut(c, size):
    """A line in the pieces that lie in one square each: {(x, y): [points]}. A point where it crosses from one to the next belongs to both."""
    out = collections.defaultdict(list); d = np.diff(c[:, :2], axis=0); P = [c[0]]
    for i in range(len(d)):
        t = [0.]
        for a in (0, 1):
            if d[i, a]:
                lo, hi = sorted((c[i, a] / size, c[i + 1, a] / size))
                t += [(k * size - c[i, a]) / d[i, a] for k in range(math.floor(lo) + 1, math.ceil(hi))]
        P += [c[i] + (c[i + 1] - c[i]) * v for v in sorted(t)[1:]] + [c[i + 1]]
    P = np.array(P); m = np.floor((P[1:, :2] + P[:-1, :2]) / 2 / size).astype(int); start = 0
    for i in range(1, len(m) + 1):
        if i == len(m) or (m[i] != m[start]).any(): out[tuple(int(v) for v in m[start])].append(P[start:i + 1]); start = i
    return out

def outside(c, area):
    """What of a line in space lies outside an area, in pieces."""
    if area is None or area.is_empty: return [c]
    g = shapely.LineString(c[:, :2]); m = np.r_[0., np.cumsum(np.hypot(*np.diff(c[:, :2], axis=0).T))]; out = []
    if not g.intersects(area): return [c]
    for p in shapely.get_parts(g.difference(area)):
        if p.length < 1: continue
        a, b = sorted(float(g.project(shapely.Point(p.coords[e]))) for e in (0, -1)); t = np.r_[a, m[(m > a + .05) & (m < b - .05)], b]; out.append(np.column_stack([np.interp(t, m, v) for v in c.T]))
    return out

def sections(rows, x0, n0, base, cap=''):
    """rows: (points, flags, width, lanes). For the codec: the points, and for each line how many it has and what it is; and, if any of them grows wider or narrower, the width at every point."""
    if not rows: return {}
    c = np.concatenate([r[0] for r in rows]); p = np.column_stack([c[:, 0] - x0, c[:, 2] - base, -(c[:, 1] - n0)]) * Q
    n = np.array([len(r[0]) for r in rows], 'u2'); a = np.array([[r[1], min(255, round(r[2] * 4)), min(255, r[3])] for r in rows], 'u1')
    out = {cap + 'p': np.clip(np.round(p), -32767, 32767).astype('i2'), cap + 'n': n, cap + 'a': a}
    if c.shape[1] > 3 and any(np.ptp(r[0][:, 3]) > .1 for r in rows): out[cap + 'w'] = np.clip(np.round(c[:, 3] * 4), 0, 255).astype('u1')
    return out

ROUTE = [(re.compile(r'^I[ -]?(\d+)$'), 'i'), (re.compile(r'^US[ -]?(\d+)$'), 'us'), (re.compile(r'^(?:AZ|SR|LOOP)[ -]?(\d+) Loop$', re.I), 'loop'), (re.compile(r'^(?:AZ|SR)[ -]?(\d+)$'), 'sr')]
def routes(ref):
    """'I 17;US 60' as [('i', '17'), ('us', '60')]; what is not a numbered route of the country or the state is left out."""
    out = []
    for r in (ref or '').split(';'):
        for rx, k in ROUTE:
            m = rx.match(r.strip())
            if m: out.append((k, m.group(1))); break
    return out
def spaced(items, gap):
    """Of (x, y, weight, ...) those that stay when none may stand nearer than gap to one that weighs more."""
    cell = collections.defaultdict(list); out = []
    for it in sorted(items, key=lambda q: -q[2]):
        i, j = math.floor(it[0] / gap), math.floor(it[1] / gap)
        if any(math.hypot(it[0] - o[0], it[1] - o[1]) < gap for a in (-1, 0, 1) for b in (-1, 0, 1) for o in cell[(i + a, j + b)]): continue
        cell[(i, j)].append(it); out.append(it)
    return out
def signs(roads, refs):
    """Where a name or a number may stand: [kind, text, x, y, dx, dy, how far off it is still worth showing]. dx, dy: the way the road runs there."""
    num, nam = collections.defaultdict(list), collections.defaultdict(list)
    for k, r in enumerate(roads):
        g, cl, name, link = r[0], r[1], r[8], r[9]
        if cl > 4 or link or g.length < 30: continue
        n = max(1, round(g.length / 400))
        for t in (np.arange(n) + .5) * g.length / n:
            a, b = shapely.get_coordinates([g.interpolate(max(0, t - 15)), g.interpolate(min(g.length, t + 15))]); d = (b - a) / max(np.hypot(*(b - a)), 1e-6); p = (float(a[0] + b[0]) / 2, float(a[1] + b[1]) / 2)
            for q in routes(refs[k]) if cl < 4 else (): num[q].append((*p, g.length, d))
            if name and len(name) < 34 and cl > 0: nam[(name, cl)].append((*p, g.length, d))
    out = []; put = lambda k, q, far: out.append([k[0], k[1], round(q[0]), round(q[1]), round(float(q[3][0]), 2), round(float(q[3][1]), 2), far])
    for key, items in sorted(num.items()):
        have = []
        for gap, far in ((14000, 60), (5000, 16), (1500, 5), (650, 1.5)):  # few that are seen from far off, and more between them nearer by
            for q in spaced([q for q in items if all(math.hypot(q[0] - o[0], q[1] - o[1]) >= gap * .8 for o in have)], gap): put(key, q, far); have.append(q)
    for (name, cl), items in sorted(nam.items()):
        for q in spaced(items, {1: 1600, 2: 1500, 3: 1300}.get(cl, 1000)): put(('st', name), q, {1: 3.2, 2: 2.6, 3: 2.2}.get(cl, 1.1))
    return out

def bake(out, roads, refs, prof, height, limit, log=print, width=None, without={}):
    """Write them all. roads, prof and height as bake.py has them, refs the route numbers beside them, limit the bounds of the city, width(k, measures) how wide a road is along its way (lanes.py), without: areas that the line of a road leaves out."""
    os.makedirs(f'{out}/w', exist_ok=True); near, far = collections.defaultdict(lambda: ([], [])), []
    for k, r in enumerate(roads):
        g, cl, w, one, n, link = r[0], r[1], r[3], r[6], r[7], r[9]
        if cl >= CLASSES or g.length < 1: continue
        p = prof.get(('r', k)); c = line(g, p, height, (lambda m, k=k: width(k, m)) if width else None); info = cl | (ONE if one else 0) | (LINK if link else 0) | (RAISED if p is not None else 0)
        if len(c) < 2: continue
        for v in outside(c, without.get(k)):
            for t, parts in cut(v[thin(v, NEAR, FLAT)], SZ).items(): near[t][cl >= MAIN].extend((q, info, w, n) for q in parts)
        if cl <= 3 and g.length > 12: far.append((c[thin(c[:, :3], 6., 4.), :3], info, w, n))
    x0, y0, x1, y1 = limit; keep = []; tot = collections.Counter()
    for (tx, ty), (main, small) in sorted(near.items()):
        if not (x0 < (tx + 1) * SZ and tx * SZ < x1 and y0 < (ty + 1) * SZ and ty * SZ < y1): continue
        base = float(math.floor(min(q[0][:, 2].min() for q in main + small))); ox, on = (tx + .5) * SZ, (ty + .5) * SZ
        S = {**sections(main, ox, on, base, 'M'), **sections(small, ox, on, base, 'S')}; write(f'{out}/w/{tx}_{ty}.bin', {'base': base}, S); keep.append([tx, ty]); tot['points'] += sum(len(v) for a, v in S.items() if a[1] == 'p')
    # the whole city in one file, to the metre: 1/16 m would not reach across it
    if far:
        c = np.concatenate([q[0] for q in far]); mx, my = round((c[:, 0].min() + c[:, 0].max()) / 2), round((c[:, 1].min() + c[:, 1].max()) / 2); unit = max(1., math.ceil(max(np.abs(c[:, 0] - mx).max(), np.abs(c[:, 1] - my).max()) / 32000))
        p = np.column_stack([(c[:, 0] - mx) / unit, c[:, 2], -(c[:, 1] - my) / unit])
        write(f'{out}/w/far.bin', {'at': [mx, my], 'unit': unit}, {'Mp': np.round(p).astype('i2'), 'Mn': np.array([len(q[0]) for q in far], 'u2'), 'Ma': np.array([[q[1], min(255, round(q[2] * 4)), min(255, q[3])] for q in far], 'u1')})
    marks = signs(roads, refs); H = hashlib.sha256()
    for name in [f'{x}_{y}.bin.gz' for x, y in keep] + (['far.bin.gz'] if far else []): H.update(open(f'{out}/w/{name}', 'rb').read())
    body = json.dumps(marks, separators=(',', ':'), ensure_ascii=False).encode(); H.update(body); meta = json.dumps({'v': H.hexdigest()[:10], 'size': SZ, 'tiles': keep, 'far': bool(far)}, separators=(',', ':')).encode()
    for name, b in (('signs.json', body), ('meta.json', meta)):
        open(f'{out}/w/{name}', 'wb').write(b); open(f'{out}/w/{name}.gz', 'wb').write(gzip.compress(b, 9, mtime=0))
    log('road lines', len(keep), 'squares', tot['points'], 'points,', len(far), 'far,', len(marks), 'signs, version', H.hexdigest()[:10])
