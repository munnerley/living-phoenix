"""Street crossings laid out as they are: kerbs, islands, lanes, bike lanes, crosswalks, signals and bus shelters. Each is an entry under "crossings" in cities/<id>/infrastructure.json:
  { "name": ..., "at": [lat, lon], "stops": [[lat, lon], ...], "arms": [ ... ] }
and each arm is
  "line": [[lat, lon], ...]      its middle, from the crossing outwards
  "kerbs": [in, out]             metres from that line, the side of the traffic coming in positive
  "median": [from, to] or d      a raised island, or where the painted line runs
  "edge": -9                     where the lanes going out begin, if that is not at the median
  "in": "left|left|||right"      the lanes coming in, from the middle outwards, as OpenStreetMap writes turn:lanes
  "out": 3, "bikes": [1, 0]      lanes going out; a bike lane in, out
  "walk": [[lat, lon], [lat, lon]]  its crosswalk, in bars or, with "lines": 1, between two lines; "mast": 25  how far out its signals hang; "to": 1  the arm its traffic goes on to; "green": 1  a planted island
The flat parts go into the ground tiles in the order they are laid (lay() below, from bake.py); what stands up is a Piece like those of infrastructure.py."""
import math
import numpy as np, shapely, shapely.ops
from shapely.geometry import LineString, Point, Polygon
from infrastructure import Build, ink
from landmarks import MATT, SIGN

BARE, CARS = 255, 64             # asphalt without lines or traffic; traffic without asphalt (web/src/engine/ground.ts)
PLAIN, YELLOW, BIKE, TRACK, DASHED, BARS = 0, 1, 2, 3, 4, 8  # kinds of paint, TRACK being a rail let into the road
LANE, MIDDLE, EDGE = 12, 13, 14  # and the lines of a road that changes its width (lanes.py), each in the middle of a strip as wide as STRIP says, by which the page knows the asphalt beside it
STRIP = {'street': 1.25, 'avenue': 1.5, 'highway': 1.75}
NEAR, FAR = 95., 128.            # as measured up to here, and by here as wide as the road runs on
DARK, POLE, SLAB, SHADE, WOOD, LINE = map(ink, ('2c302d', '7d8781', '42776c', 'b8674a', 'a98a63', 'f3eee2'))
RED, AMBER, GO, UNLIT = map(ink, ('ff4a35', 'e6a02e', '46d67c', '3a3f3a'))

class Arm:
    def __init__(s, a, fwd):
        pts = lambda L: np.array([[float(v) for v in fwd(lon, lat)] for lat, lon in L]); s.line = LineString(pts(a['line'])); s.a = a; s.kin, s.kout = a['kerbs']; m = a['median']; s.isle = isinstance(m, list) and m[1] - m[0] > .9; s.mout, s.min = m if isinstance(m, list) else (m, m); s.thin = isinstance(m, list) and not s.isle
        s.turns = a['in'].split('|') if a['in'] is not None else []; s.nout = a['out']; s.bin, s.bout = a.get('bikes', [0, 0]); s.long = min(FAR, s.line.length - .5); s.near = min(NEAR, s.long - 25); s.end = None
        s.walk = pts(a['walk']) if 'walk' in a else None; s.stop = max(s.line.project(Point(p)) for p in s.walk) + 3.2 if s.walk is not None else 14.; s.lane = (s.kin - s.min - .4 - 1.6 * s.bin) / max(1, len(s.turns)); s.eout = a.get('edge', s.mout); s.lout = (s.eout - s.kout - .4 - 1.6 * s.bout) / max(1, s.nout)
    def at(s, t, d=0.):
        """The place t metres out and d to the side of the traffic coming in."""
        t = np.atleast_1d(np.asarray(t, float)); p, a, b = (shapely.get_coordinates(shapely.line_interpolate_point(s.line, np.clip(v, 0, s.line.length))) for v in (t, t - 1.5, t + 1.5)); u = b - a; u /= np.hypot(*u.T)[:, None]; return p + np.column_stack([-u[:, 1], u[:, 0]]) * np.broadcast_to(np.asarray(d, float), len(t))[:, None]
    def away(s, t): p = s.at([t - 1, t + 1]); d = p[1] - p[0]; return d / np.hypot(*d)
    def edge(s, d, e, t):
        """A line d metres to the side that runs into the road as it goes on, e to the side."""
        return np.interp(t, [s.near, s.long], [d, e if e is not None else d])
    def run(s, d, a, b, e=None, step=4.):
        t = np.linspace(a, b, max(2, int(abs(b - a) / step) + 1)); return LineString(s.at(t, s.edge(d, e, t)))
    def strip(s, d0, d1, a, b, e0=None, e1=None):
        t = np.linspace(a, b, max(2, int((b - a) / 4) + 1)); return Polygon(np.vstack([s.at(t, s.edge(d0, e0, t)), s.at(t, s.edge(d1, e1, t))[::-1]])).buffer(0)

class Crossing:
    def __init__(s, spec, fwd, roads=(), tree=None):
        s.name = spec['name']; s.x, s.n = (float(v) for v in fwd(spec['at'][1], spec['at'][0])); s.arms = [Arm(a, fwd) for a in spec['arms']]; s.stops = [tuple(float(v) for v in fwd(b, a)) for a, b in spec.get('stops', [])]; s.flat = []; s.phase = [i % 2 for i in range(len(s.arms))]
        for a in s.arms: s.meets(a, roads, tree)
        road = shapely.union_all([a.strip(a.kin, a.kout, 0, a.long, a.end[0], a.end[3]) for a in s.arms]); s.road = road.buffer(8, quad_segs=6).buffer(-8, quad_segs=6)  # the kerbs turn the corners
        cap = shapely.union_all([LineString(a.at([a.long, a.long], [40, -40])).buffer(4, cap_style='flat') for a in s.arms]); s.paved = s.road.buffer(3.4, quad_segs=6).difference(cap); s.core = s.paved.intersection(shapely.union_all([a.strip(a.kin + 9, a.kout - 9, 0, min(a.stop + 10, a.long)) for a in s.arms])); s.isles, s.cars = [], []; s.lay(); s.inlaid = s.road.difference(shapely.union_all([g.buffer(.35) for g in s.isles]))
    def dry(s, raised):
        """What of its middle has to be ground where water runs under it: all but the arms that go over that water as bridges, given as (line, width)."""
        return s.core.difference(shapely.union_all([g.buffer(w / 2 + 4, cap_style='flat') for g, w in raised] or [Polygon()])).buffer(-1).buffer(1)
    def meets(s, a, roads, tree):
        """How wide the road is where the crossing ends: the outer and inner edge on the way in, then the inner and outer edge on the way out."""
        got = []; probe = LineString(a.at([a.long, a.long], [24, -24])); p, u = a.at(a.long)[0], a.away(a.long); v = np.array([-u[1], u[0]])
        for k in tree.query(probe, predicate='intersects') if tree is not None else []:
            g, cl, w, br, _ = roads[k]; q = g.intersection(probe)
            if br or not 1 < cl <= 4 or q.geom_type != 'Point': continue
            t = g.project(q); d = np.subtract(*(shapely.get_coordinates(g.interpolate(min(max(t + e, 0), g.length)))[0] for e in (2, -2)))
            if abs(d @ u) > .85 * np.hypot(*d): got.append((float((shapely.get_coordinates(q)[0] - p) @ v), w))
        got = [(d, w) for d, w in got if min(a.kout, -8) - 6 < d < max(a.kin, 8) + 6]
        if not got: a.end = (a.kin, a.min, a.mout, a.kout); return
        mid = (max(d for d, _ in got) + min(d for d, _ in got)) / 2; i, o = ([(d, w) for d, w in got if (d > mid) == side] for side in (True, False)); l, r = max(d + w / 2 for d, w in got), min(d - w / 2 for d, w in got)
        a.end = (l, min(d - w / 2 for d, w in i), max(d + w / 2 for d, w in o), r) if i and o else (l, (l + r) / 2, (l + r) / 2, r)
        if a.end[1] < a.end[2]: m = (a.end[1] + a.end[2]) / 2; a.end = (l, m, m, r)
    def lay(s):
        area = lambda g, mat, info=0: s.flat.append(('area', g, mat, 0, info)); line = lambda g, w, info, mat='paint': s.flat.append(('line', g, w, mat, info)); W, Y, V = .16, .14, PLAIN
        area(s.road, 'avenue', BARE)
        for a in s.arms:
            e = a.end; a0 = a.stop + 1; L = a.long
            if a.walk is not None and not a.a.get('lines'): line(LineString(a.walk), 3.4, BARS)
            elif a.walk is not None:
                for q in (-1.7, 1.7): line(shapely.offset_curve(LineString(a.walk), q), .3, V)
            if a.isle or a.thin or a.end[1] - a.end[2] > .8:  # an island, as long as the road has one
                wide = lambda t: np.interp(t, [a.near, L], [a.min - a.mout, e[1] - e[2]]); g = a.strip(a.min, a.mout, a0, L, e[1], e[2]).buffer(-.05).buffer(.05); area(g.buffer(.35), 'avenue', BARE); area(g, 'sidewalk'); s.isles.append(g)
                if a.a.get('green'): area(g.buffer(-.5), 'scrub')
            else:
                for q in (-.15, .15): line(a.run(a.min + q, a0, L, e[1] + q), Y, YELLOW)
            if a.isle or a.thin:
                line(a.run(a.min + .35, a0, L, e[1] + .35), Y, YELLOW)
                if a.nout: line(a.run(a.eout - .35, a0, L, e[2] - .35), Y, YELLOW)
            n = len(a.turns); x = lambda i: a.min + .4 + a.lane * i; f = (e[0] - e[1]) / max(.1, a.kin - a.min); far = lambda d: e[1] + (d - a.min) * f
            line(LineString(a.at([a.stop, a.stop], [a.min + .3, a.kin - .2])), .5, V)
            for i in range(1, n):
                turn = a.turns[i - 1] != a.turns[i]; d = x(i); solid = a.stop + (50 if turn else 22); line(a.run(d, a.stop, solid), W, V)
                if solid < a.near: line(a.run(d, solid, a.near), W, V | DASHED)
            if a.bin: line(a.run(a.kin - 1.6, a.stop, a.near), W, V); line(a.run(a.kin - .85, a.stop, a.stop + 14), 1.35, BIKE)
            y = lambda i: a.eout - .4 - a.lout * i; first = a.stop - 1.5
            for i in range(1, a.nout): line(a.run(y(i), first, a.near), W, V | DASHED)
            if a.bout: line(a.run(a.kout + 1.6, first, a.near), W, V)
            for i, t in enumerate(a.turns):
                if t in ('left', 'right'):
                    for far_ in (7, 27): s.arrow(a, x(i + .5), a.stop + far_, t)
        for k, a in enumerate(s.arms):  # the traffic: in, over the crossing and out again, all in the same lanes
            n = len(a.turns); thru = [i for i, t in enumerate(a.turns) if t not in ('left', 'right')]; x = lambda i: a.min + .4 + a.lane * i; to = a.a.get('to', (k + 2) % len(s.arms) if len(s.arms) == 4 else None)
            groups = [(thru[0], thru[-1] + 1, True)] if thru else []; turn = [i for i in range(n) if i not in thru]; left = [i for i in turn if not thru or i < thru[0]]; right = [i for i in turn if thru and i > thru[-1]]; groups += [(g[0], g[-1] + 1, False) for g in (left, right) if g]
            for lo, hi, on in groups:
                p = shapely.get_coordinates(a.run((x(lo) + x(hi)) / 2, a.long, a.stop + (0 if on else .8), a.end[1] + ((x(lo) + x(hi)) / 2 - a.min) * (a.end[0] - a.end[1]) / max(.1, a.kin - a.min)))
                if on and to is not None and s.arms[to].nout: b = s.arms[to]; q = shapely.get_coordinates(b.run(b.eout - .4 - b.lout * b.nout / 2, b.stop - 1.5, b.long, (b.end[2] + b.end[3]) / 2)); h = s.bend(p[-1], p[-1] - p[-2], q[0], q[1] - q[0]); p = np.vstack([p, h, q])
                s.cars.append(('line', LineString(p), a.lane * (hi - lo), 'avenue', min(hi - lo, 6) | 16 | CARS))
    def bend(s, a, u, b, v):
        """From one place and heading to another, smoothly."""
        l = np.hypot(*(b - a)); u, v = u / np.hypot(*u) * l, v / np.hypot(*v) * l; t = np.linspace(0, 1, 9)[1:-1, None]; return (2 * t ** 3 - 3 * t ** 2 + 1) * a + (t ** 3 - 2 * t ** 2 + t) * u + (3 * t ** 2 - 2 * t ** 3) * b + (t ** 3 - t ** 2) * v
    def arrow(s, a, d, t, way):
        o = a.at(t, d)[0]; u = -a.away(t); r = np.array([u[1], -u[0]]) * (1 if way == 'right' else -1); p = lambda x, y: o + r * x + u * y
        s.flat += [('line', LineString([p(0, -1.6), p(0, .5), p(.35, .9)]), .22, 'paint', 0), ('area', Polygon([p(.25, 1.45), p(.25, .35), p(1.1, .9)]), 'paint', 0, 0)]
    # ------------------------------------------------------------------ what stands up
    def head(s, B, at, z, u, lit, arrow=False):
        """A signal, facing along u."""
        r = np.array([-u[1], u[0]]); c = np.array([*at, z]); f = np.array([*u, 0.]); B.beam(c + [0, 0, -.55], c + [0, 0, .55], .4, .34, DARK); B.beam(c - f * .19 + [0, 0, -.72], c - f * .19 + [0, 0, .72], .74, .04, DARK) if abs(u[1]) > .7 else B.beam(c - f * .19 + [0, 0, -.72], c - f * .19 + [0, 0, .72], .04, .74, DARK)
        for i, (q, col) in enumerate(((.34, RED), (0, AMBER), (-.34, GO))):
            m = c + f * .215 + [0, 0, q]; R, U = np.array([*r, 0.]) * .13, np.array([0, 0, .13]); on = (i == 0) != lit if i != 1 else False; B.quads(m - R - U, m + R - U, m + R + U, m - R + U, col if on else UNLIT, SIGN if on else MATT)
    def stand(s, lies):
        B = Build(); up = lambda p, z=0.: np.array([*p, float(lies(p[0], p[1])) + z])
        for k, a in enumerate(s.arms):
            u = a.away(min(a.stop, a.long)); go = s.phase[k] == 0
            if a.a.get('mast') and a.nout:  # over the lanes going out, for whoever comes from across
                t = a.a['mast']; foot = a.at(t, a.kout - 1.1)[0]; tip = a.at(t, a.min + (1.6 if a.turns and a.turns[0] == 'left' else -.8))[0]; z0 = float(lies(*foot)); face = -a.away(t); B.column(*foot, z0 - .4, z0 + 9., .15, POLE); B.column(*foot, z0 - .4, z0 + .5, .3, POLE); B.beam([*foot, z0 + 5.9], [*tip, z0 + 6.4], .17, .17, POLE)
                spots = [a.at(t, a.eout - .4 - a.lout * (i + .5))[0] for i in range(a.nout)] + [a.at(t, a.min + 1.7 if a.turns and a.turns[0] == 'left' else a.mout - .4)[0]]; whole = np.hypot(*(tip - foot))
                for p in spots: s.head(B, p + face * .15, z0 + 5.9 + .5 * np.hypot(*(p - foot)) / whole - .35, face, go)
                l = (tip - foot) / whole; p, q = foot + l * 1.2 + face * .14, foot + l * 3.9 + face * .14; B.beam([*p, z0 + 6.6], [*q, z0 + 6.7], .05, .62, SLAB, SIGN); B.beam([*(p + l * .35 + face * .04), z0 + 6.62], [*(q - l * .35 + face * .04), z0 + 6.68], .03, .2, LINE, SIGN)
                B.beam([*foot, z0 + 8.9], [*(foot + l * 2.6), z0 + 9.3], .1, .1, POLE); B.beam([*(foot + l * 2.1), z0 + 9.22], [*(foot + l * 3.1), z0 + 9.32], .3, .1, LINE, SIGN)
            if a.walk is not None:  # and a post with the walk signal at either end of the crosswalk
                for e, p in zip((1, -1), a.walk):
                    w = a.walk[1] - a.walk[0]; w = w / np.hypot(*w); q = p - w * e * 1.5 + a.away(a.stop) * 2.2; z0 = float(lies(*q)); B.column(*q, z0 - .3, z0 + 3.1, .07, POLE, 6); B.beam([*(q + w * e * .12), z0 + 2.45], [*(q + w * e * .12), z0 + 2.9], .34, .34, DARK); c = np.array([*(q + w * e * .3), z0 + 2.68]); r = np.array([-w[1], w[0], 0]) * .11; h = np.array([0, 0, .13]); B.quads(c - r - h, c + r - h, c + r + h, c - r + h, AMBER if go else LINE, SIGN)
        for p in s.stops: s.shelter(B, np.array(p), lies)
        return B.piece(s.name)
    def shelter(s, B, p, lies):
        """A bus shelter back from the kerb, open to the road."""
        k = shapely.get_coordinates(s.road.exterior.interpolate(s.road.exterior.project(Point(*p))))[0]; f = min(s.arms, key=lambda a: a.line.distance(Point(*p))); t = f.line.project(Point(*p)); u = f.away(t); d = k - f.at(t)[0]; r = d - u * (d @ u)
        if np.hypot(*(k - p)) > 14 or np.hypot(*r) < 3: return
        r = r / np.hypot(*r); c = k + r * 3.1; z = float(lies(*c)); q = lambda x, y, h: np.array([*(c + u * x + r * y), z + h])
        for x in (-2.1, 2.1):
            for y in (-.65, .65): B.beam(q(x, y, -.3), q(x, y, 2.55 + .12 * y), .1, .1, POLE)
        B.quads(q(-2.7, -1.15, 2.5), q(2.7, -1.15, 2.5), q(2.7, 1.05, 2.72), q(-2.7, 1.05, 2.72), SHADE); B.quads(q(-2.7, -1.15, 2.6), q(2.7, -1.15, 2.6), q(2.7, 1.05, 2.82), q(-2.7, 1.05, 2.82), SHADE); B.beam(q(-2.7, -1.15, 2.55), q(2.7, -1.15, 2.55), .06, .16, SHADE)
        for x in np.arange(-1.9, 2, .42): B.beam(q(x, .72, .35), q(x, .72, 2.3), .05, .05, SHADE)
        B.beam(q(-1.5, .35, .48), q(1.5, .35, .48), .42, .07, WOOD); B.beam(q(-1.2, .35, -.2), q(-1.2, .35, .45), .08, .3, POLE); B.beam(q(1.2, .35, -.2), q(1.2, .35, .45), .08, .3, POLE); B.column(*q(3.6, -1.4, 0)[:2], z - .3, z + 2.9, .05, POLE, 6); B.beam(q(3.6, -1.4, 2.4), q(3.6, -1.4, 2.9), .4, .05, SLAB, SIGN)

def lay(parts, bx, area, line):
    """Lays flat parts in a tile, in order: area(polygon, material, info), line(line, width, material, info)."""
    for kind, g, *r in parts:
        if g.intersects(bx): area(g, r[0], r[2]) if kind == 'area' else line(g, r[0], r[1], r[2])
