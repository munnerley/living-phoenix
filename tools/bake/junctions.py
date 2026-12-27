"""Where streets meet. Every road is a strip with its own lines, laid over the ones it crosses: at a junction those lines ran on through the middle and across the mouths of
side streets, the corners were square, and no crosswalk was drawn. This finds the places where roads meet and says what lies there: asphalt without lines as far as the stop
lines, corners that turn with the kerb, the crosswalks and stop lines OpenStreetMap has (osm_crossings.py), turn arrows, and pavement around the corners.
Everything is flat and goes into the ground tiles with crossings.lay(). The few crossings drawn by hand (crossings.py) are left as they are.

A junction is one or more nodes of the road network that lie within reach of one another, as the two or four where a divided road crosses another do. From it go arms; those that
leave side by side, the two directions of a divided road, are one leg."""
import collections, math, pickle
import numpy as np, shapely
from shapely.geometry import LineString, MultiPoint, Point, Polygon
from shapely.ops import substring
from shapely import STRtree
from crossings import BARE, BARS, CARS, PLAIN
from osm_crossings import key

REACH = 48.                      # how far along an arm a junction may go
WALK, LINE, STOP = 3., .3, .5    # a crosswalk from line to line, the width of its lines, and of a stop line
AIR, ACUTE = .6, math.radians(28)
flat = lambda g, w: g.buffer(w / 2, cap_style='flat', join_style='mitre', mitre_limit=2.)
unit = lambda v: v / max(1e-9, float(np.hypot(*v)))
def polygons(g): return [p for p in (g.geoms if hasattr(g, 'geoms') else [g]) if p.geom_type == 'Polygon' and p.area > .05]
def lines(g): return [p for p in (g.geoms if hasattr(g, 'geoms') else [g]) if p.geom_type == 'LineString' and p.length > .05]
def lane(w, mat, n): return (w - {'highway': 2.4, 'avenue': 1.6}.get(mat, 2.)) / max(1, n)  # as web/src/engine/ground.ts divides a road

rank = lambda a: a.cl + 6 * a.link  # which of two roads the other joins: a ramp or a turning lane is always the lesser

class Chain:
    """A road from one junction to the next, or as far as matters: pieces (road, from, to) in metres along each road, to < from where it is followed backwards."""
    __slots__ = ('a', 'b', 'parts', 'length', 'line', 'ends')
    def __init__(s, a, b, parts, roads):
        s.a, s.b, s.parts = a, b, parts; c, s.ends, t = [], [], 0.
        for k, u, v in parts:
            p = shapely.get_coordinates(substring(roads[k][0], u, v))[:, :2]; c.append(p if not c else p[1:]); t += abs(v - u); s.ends.append(t)
        c = np.concatenate(c); s.line = LineString(c) if len(c) > 1 else None; s.length = t
    def turned(s, roads): return Chain(s.b, s.a, [(k, v, u) for k, u, v in s.parts[::-1]], roads)

class Arm:
    def __init__(s, ch, roads, names):
        s.ch, s.line, s.long = ch, ch.line, min(REACH, ch.length); k = ch.parts[0][0]; r = roads[k]; s.k, s.cl, s.mat, s.w, s.one, s.n, s.name, s.link = k, r[1], names[r[2]], r[3], r[6], r[7], r[8], r[9]
        s.out = ch.parts[0][2] > ch.parts[0][1]; s.at = np.array(s.line.coords[0]); p = np.array(s.line.interpolate(min(12., s.long)).coords[0]); s.dir = unit(p - s.at); s.clear = 0.; s.stop = 0.; s.bare = 0.; s.walks = []; s.sign = False; s.way = s.dir
        s.comes = not s.one or not s.out; s.goes = not s.one or s.out  # traffic towards the junction, and away from it
    def near(s, t):
        """How far out what stands on an arm is this junction's: not past halfway to the next."""
        return min(t, s.long, s.ch.length / 2 if s.ch.b >= 0 else t)
    def strip(s, t0, t1, roads, less=0.):
        """The road from t0 to t1 metres out, each piece with its own width."""
        out, a = [], 0.
        for (k, *_), b in zip(s.ch.parts, s.ch.ends):
            u, v = max(a, t0), min(b, t1)
            if v - u > .02: out.append(flat(substring(s.line, u, v), max(.2, roads[k][3] - less)))
            a = b
            if a >= t1: break
        return shapely.union_all(out) if out else Polygon()
    def scrap(s, t):
        """How much of a dash of the lane lines (4.8 m in every 12, web/src/engine/ground.ts) is left beyond t, where that is only a crumb."""
        i = min(int(np.searchsorted(s.ch.ends, t)), len(s.ch.parts) - 1); _, u, v = s.ch.parts[i]; t0 = s.ch.ends[i] - abs(v - u); at = (u + math.copysign(t - t0, v - u)) % 12; left = (12 - at if v > u else at - 7.2) if at > 7.2 else 0.
        return left + .03 if 0 < left < 1.8 and t + left < s.long else 0.
    def width(s, t, roads): return roads[s.ch.parts[min(int(np.searchsorted(s.ch.ends, t)), len(s.ch.parts) - 1)][0]][3]
    def place(s, t, d=0.):
        """The place t metres out and d to the left of the way out."""
        t = min(max(t, 0.), s.line.length); a, b = (np.array(s.line.interpolate(v).coords[0]) for v in (max(0., t - 1), min(s.line.length, t + 1))); u = unit(b - a); return np.array(s.line.interpolate(t).coords[0]) + np.array([-u[1], u[0]]) * d, u

class Junction:
    """What lies at one place where roads meet. paved: with its pavement; flat: what is laid, in order; cars: the traffic that goes on over it; again: roads (which, from, to) laid once more, under flat, with their lines and traffic, over one that lay across them; inlaid: where rails are let into the road."""
    __slots__ = ('x', 'n', 'paved', 'flat', 'cars', 'inlaid', 'bounds', 'kind', 'legs', 'again')
    def __init__(s): s.flat, s.cars, s.again, s.inlaid = [], [], [], Polygon()

class Junctions:
    def __init__(s, path, roads, names, air=(), hand=()):
        """roads as bake.py has them; names: material by number; air: roads that are on a bridge or a bank, which have no junction on the ground; hand: ground that is drawn otherwise."""
        X = pickle.load(open(path, 'rb')); s.roads, s.names = roads, names; s.hand = shapely.union_all(list(hand)) if len(hand) else None
        if s.hand is not None: shapely.prepare(s.hand)
        s.walks = X['walk']; s.wt = STRtree([g for g, _ in s.walks]); s.turns = X['turns']; s.sig = np.array(X['signal']).reshape(-1, 2); s.stops = X['stop']; s.sgt = STRtree(shapely.points(s.sig)); s.stt = STRtree(shapely.points(np.array([v[:2] for v in s.stops]).reshape(-1, 2)))
        s.use = [k for k, r in enumerate(roads) if (1 <= r[1] <= 5 or r[1] == 0 and r[9]) and not r[4] and k not in air]; s.rt = STRtree([roads[k][0] for k in s.use]); s.kept = {}; s.free = {}
        s.network(X['rings']); s.tree = STRtree([MultiPoint([s.xy[n] for n in c]) for c in s.groups]); s.loose()
    # ------------------------------------------------------------------ the network
    def network(s, rings):
        R = s.roads; G = np.array([R[k][0] for k in s.use]); C, ix = shapely.get_coordinates(G, return_index=True); q = np.round(C * 100).astype(np.int64); _, node = np.unique(q[:, 0] * (1 << 32) + q[:, 1], return_inverse=True); node = node.ravel()
        first = np.r_[True, ix[1:] != ix[:-1]][:len(C)]; last = np.r_[first[1:], True][:len(C)]; deg = np.bincount(node, weights=np.where(first | last, 1, 2)); s.xy = np.zeros((len(deg), 2)); s.xy[node] = C; end = first | last
        d = np.r_[0, np.hypot(*np.diff(C, axis=0).T)][:len(C)]; d[first] = 0; along = np.cumsum(d); along -= np.repeat(along[first], np.diff(np.r_[np.flatnonzero(first), len(C)]))
        cut = np.flatnonzero(end | (deg[node] >= 3)); at = collections.defaultdict(list)  # node: (road, from, to, node at the other end)
        for i, j in zip(cut[:-1], cut[1:]):
            if ix[i] != ix[j] or along[j] - along[i] < .02: continue
            k = s.use[ix[i]]; a, b = int(node[i]), int(node[j]); at[a].append((k, float(along[i]), float(along[j]), b)); at[b].append((k, float(along[j]), float(along[i]), a))
        s.widths(at); hubs = [n for n, v in at.items() if len(v) >= 3]; hub = set(hubs); s.chains = collections.defaultdict(list); s.round = set()
        ring = {k for k in s.use if key(R[k][0]) in rings} if rings else set()
        for n in hubs:
            if any(e[0] in ring for e in at[n]): s.round.add(n)
            for e in at[n]:
                parts, m, t = [e[:3]], e[3], abs(e[2] - e[1])
                while m not in hub and len(at[m]) == 2 and t < REACH + 20 and len(parts) < 12:
                    f = next((v for v in at[m] if not (v[0] == parts[-1][0] and v[1] == parts[-1][2] and v[2] == parts[-1][1])), None)
                    if f is None: break
                    parts.append(f[:3]); t += abs(f[2] - f[1]); m = f[3]
                s.chains[n].append((parts, m if m in hub else -1, t))
        # nodes within reach of one another are one junction: nearest first, so that a row of them does not run together
        near = []; head = lambda c: s.heading(c[0])
        for n in hubs:
            for c in s.chains[n]:
                if c[1] <= n or c[2] > 60 or n in s.round or c[1] in s.round: continue
                u = head(c); back = next((b for b in s.chains[c[1]] if b[1] == n and abs(b[2] - c[2]) < .1), None)
                if back is None: continue
                wide = lambda m, v, me: max([R[b[0][0][0]][3] / 2 for b in s.chains[m] if b is not me and abs(head(b) @ v) < .82] or [0]); a, b = wide(n, u, c), wide(c[1], head(back), back)
                if a and b and (c[2] <= a + b + 9 or c[2] <= 44 and s.divided(n, c[1], u)): near.append((c[2], n, c[1]))
        up = {n: n for n in hubs}; box = {n: (*s.xy[n], *s.xy[n]) for n in hubs}
        def top(n):
            while up[n] != n: up[n] = up[up[n]]; n = up[n]
            return n
        for _, a, b in sorted(near):
            a, b = top(a), top(b)
            if a == b: continue
            p, q = box[a], box[b]; m = (min(p[0], q[0]), min(p[1], q[1]), max(p[2], q[2]), max(p[3], q[3]))
            if math.hypot(m[2] - m[0], m[3] - m[1]) < 72: up[b] = a; box[a] = m
        by = collections.defaultdict(list)
        for n in hubs: by[top(n)].append(n)
        s.groups = list(by.values()); s.forks = [n for n in hubs if n not in s.round and s.sharp([head(c) for c in s.chains[n]])]; s.ft = STRtree(shapely.points(s.xy[s.forks])); s.split = {}
    def sharp(s, v): return any(a @ b > math.cos(ACUTE) - .06 for i, a in enumerate(v) for b in v[i + 1:])
    def widths(s, at):
        """Where a road goes on wider or narrower, as before a turning lane: (the wider piece, the narrower, from and to along it). flush: the ends (road, whether its last) that stay square there, not round."""
        s.flush, s.tapers = set(), []
        for n, v in at.items():
            if len(v) != 2 or v[0][0] == v[1][0]: continue
            a, b = sorted(v, key=lambda e: -s.roads[e[0]][3]); r, q = s.roads[a[0]], s.roads[b[0]]
            if r[3] - q[3] < .4 or s.heading([a[:3]]) @ s.heading([b[:3]]) > -.97: continue
            s.flush |= {(e[0], e[1] > e[2]) for e in v}; L = min(max(6., (r[3] - q[3]) * 2.5), 25., abs(b[2] - b[1]) * .9)
            if L > 2: s.tapers.append((a[0], b[0], b[1], b[1] + math.copysign(L, b[2] - b[1]), s.xy[n]))
        s.tt = STRtree(shapely.points(np.array([t[4] for t in s.tapers]).reshape(-1, 2))); s.slim = {}
    def taper(s, i):
        """The road narrows over some metres, and its edge lines with it: a wedge along either side."""
        wide, k, u, v, at = s.tapers[i]; r, w = s.roads[k], s.roads[wide][3]; mat = s.names[s.roads[wide][2]]; mat = mat if mat in ('street', 'avenue', 'highway') else 'avenue'
        if s.hand is not None and s.hand.intersects(Point(at)): return None
        g = substring(r[0], u, v); t = np.linspace(0, g.length, 5); e = r[3] / 2 + (w - r[3]) / 2 * (1 - t / g.length); p, q = (np.array([shapely.get_coordinates(g.interpolate(min(max(x + o, 0), g.length)))[0] for x in t]) for o in (-.5, .5)); c = np.array([shapely.get_coordinates(g.interpolate(x))[0] for x in t]); d = q - p; d /= np.hypot(*d.T)[:, None]; m = np.column_stack([-d[:, 1], d[:, 0]])
        whole = Polygon(np.vstack([c + m * e[:, None], (c - m * e[:, None])[::-1]])).buffer(0); J = Junction(); J.x, J.n = map(float, at); J.kind, J.legs = 'taper', 2; J.paved = whole.buffer(1.8 if r[1] < 5 else 1.3, cap_style='flat', join_style='mitre') if 2 <= r[1] <= 5 and not r[9] else whole; J.bounds = J.paved.bounds
        side = [flat(s.roads[j][0], s.roads[j][3]) for j in (s.use[int(q)] for q in s.rt.query(whole, predicate='dwithin', distance=12)) if j not in (k, wide)]; side = shapely.union_all([q for q in side if q.intersects(whole)])  # a turning lane or the other half of the road beside it lies as it did
        J.flat = [('area', g_, mat, 0, BARE) for g_ in polygons(whole.difference(flat(g, r[3] - 1.7)).difference(side))]
        if mat != 'street': J.flat += [('line', l, .1, 'paint', PLAIN) for o in (-1, 1) for l in lines(LineString(c + m * (o * (e - .55))[:, None]).difference(side)) if l.length > 1]
        return J
    def merge(s, n):
        """Where a turning lane or a ramp leaves a road or joins it: the road keeps its lines, but for the edge line at the mouth."""
        R = s.roads; arms = [a for a in (Arm(Chain(n, m, parts, R), R, s.names) for parts, m, _ in s.chains[n]) if a.line is not None]
        if s.hand is not None and s.hand.intersects(Point(s.xy[n])): return None
        first = lambda a: (rank(a), -a.w); got = None
        for a in arms:
            for b in arms:
                if a is b or first(a) >= first(b) or a.dir @ b.dir < math.cos(ACUTE): continue
                on = [o for o in arms if o is not a and o is not b and o.dir @ a.dir < -.9 and rank(o) <= rank(b)]
                if on: got = (a, b, min(on, key=first))
        if got is None: return None
        a, b, o = got; main = a.strip(0, a.long, R); shapely.prepare(main); t = np.arange(0, b.long, .75); p = np.array([b.place(v, d * (b.width(v, R) / 2 - .1))[0] for v in t for d in (1, -1)]); on = shapely.contains_xy(main, p[:, 0], p[:, 1]).reshape(-1, 2)
        out = np.flatnonzero(~on.any(1)); T = float(t[out[0]]) if len(out) else b.long; back = min(o.long, b.w / 2 + 1.5); J = Junction(); J.x, J.n = map(float, s.xy[n]); J.kind, J.legs = 'merge', 3
        J.again = s.along(a, 0, min(a.long, T + 1)) + s.along(o, 0, back); road = shapely.union_all([a.strip(0, min(a.long, T + 1), R), o.strip(0, back, R)]); J.paved = road; J.bounds = road.bounds
        mouth = b.strip(0, T, R, 1.2).intersection(road.difference(shapely.union_all([a.strip(0, a.long, R, 1.7), o.strip(0, back, R, 1.7)]))); J.flat = [('area', g, a.mat if a.mat != 'busway' else 'avenue', 0, BARE) for g in polygons(mouth)]
        return J
    def along(s, a, t0, t1):
        """The pieces of road under an arm from t0 to t1 metres out: (road, from, to), as the road itself runs."""
        out, t = [], 0.
        for (k, u, v), e in zip(a.ch.parts, a.ch.ends):
            f, g = max(t0, t) - t, min(t1, e) - t; d = 1 if v > u else -1; t = e
            if g - f > .3: out.append((k, *sorted((u + d * f, u + d * g))))
        return out
    def heading(s, parts):
        k, a, b = parts[0]; g = s.roads[k][0]; t = a + math.copysign(min(10., abs(b - a)), b - a); return unit(shapely.get_coordinates(g.interpolate(t))[0] - shapely.get_coordinates(g.interpolate(a))[0])
    def divided(s, a, b, u):
        """Whether the two halves of one divided road run through these nodes, across the way from one to the other."""
        one = lambda n: [(s.roads[c[0][0][0]][8], s.heading(c[0]) * (1 if c[0][0][2] > c[0][0][1] else -1)) for c in s.chains[n] if s.roads[c[0][0][0]][6] and not s.roads[c[0][0][0]][9]]
        return any(p and p == q and v @ w < -.8 and abs(v @ u) < .5 for p, v in one(a) for q, w in one(b))
    # ------------------------------------------------------------------ one junction
    def near(s, bx):
        """The junctions whose ground meets bx, and the crosswalks away from any."""
        out = []
        for i in s.tt.query(bx.buffer(20)):
            i = int(i)
            if i not in s.slim: s.slim[i] = s.taper(i)
            if s.slim[i] is not None and s.slim[i].paved.intersects(bx): out.append(s.slim[i])
        for i in s.ft.query(bx.buffer(REACH + 12)):
            i = int(i)
            if i not in s.split: s.split[i] = s.merge(s.forks[i])
            if s.split[i] is not None and s.split[i].paved.intersects(bx): out.append(s.split[i])
        for i in s.tree.query(bx.buffer(REACH + 12)):
            i = int(i)
            if i not in s.kept: s.kept[i] = s.build(s.groups[i])
            if s.kept[i] is not None and s.kept[i].paved.intersects(bx): out.append(s.kept[i])
        for i in s.lt.query(bx.buffer(20)):
            i = int(s.lone[i])
            if i not in s.free: s.free[i] = s.between(i)
            if s.free[i] is not None and s.free[i].paved.intersects(bx): out.append(s.free[i])
        return out
    def arms(s, group):
        own = set(group); arms, inner = [], []
        for n in group:
            for parts, m, t in s.chains[n]:
                if m in own and t < 60:
                    if m > n or m == n: inner.append(Arm(Chain(n, m, parts, s.roads), s.roads, s.names))
                else: arms.append(Arm(Chain(n, m, parts, s.roads), s.roads, s.names))
        return [a for a in arms if a.line is not None], [a for a in inner if a.line is not None]
    def build(s, group):
        R = s.roads
        if any(n in s.round for n in group): return None
        c = s.xy[group].mean(0)
        if s.hand is not None and s.hand.intersects(Point(c).buffer(30)): return None
        arms, inner = s.arms(group)
        half = lambda a, b: a.ch.a == b.ch.a and a.one and b.one and a.out != b.out and a.name and a.name == b.name and not a.link and not b.link and a.dir @ b.dir > .3  # the two of a road that divides right here
        # a road that leaves beside another, as a ramp or a turning lane does, is not one that crosses it
        aside = set()
        for i, a in enumerate(arms):
            for b in arms[i + 1:]:
                if a.ch.a == b.ch.a and a.dir @ b.dir > math.cos(ACUTE) and not half(a, b): aside.add(id(max(a, b, key=lambda v: (v.link, v.cl, -v.w))))
        beside = [a for a in arms if id(a) in aside]; arms = [a for a in arms if id(a) not in aside]
        legs = []
        for a in sorted(arms, key=lambda a: math.atan2(a.dir[1], a.dir[0])):
            for l in legs:
                if a.dir @ l[0].dir > .9 and a.one and l[0].one and a.ch.a != l[0].ch.a or half(a, l[0]): l.append(a); break
            else: legs.append([a])
        pairs = [(l[0], b) for l in legs for b in l[1:] if half(l[0], b)]
        if len(legs) < 3 and not any(a.dir @ b.dir < math.cos(ACUTE) for a, b in pairs) or all(a.cl < 2 for a in arms): return None
        for l in legs:  # the way a leg runs, seen from some way out: the halves of a divided road often come together in a point
            u = unit(sum((unit(np.subtract(a.place(min(a.long, 36.))[0], a.place(min(a.long, 12.) if a.long > 16 else 0.)[0])) for a in l), np.zeros(2)))
            for a in l: a.way = u if u @ a.dir > .8 else a.dir
        # how far out each arm is clear of the others
        whole = [shapely.union_all([a.strip(0, a.long, R) for a in l]) for l in legs]; mid = shapely.union_all([a.strip(0, a.long, R) for a in inner]) if inner else Polygon()
        for l, me in zip(legs, whole):
            for a in l:
                rest = shapely.union_all([w for w in whole if w is not me] + [b.strip(0, b.long, R) for b in inner if abs(b.dir @ a.dir) < .8]); shapely.prepare(rest); t = np.arange(0, a.long, .75); h = [a.width(v, R) / 2 - .1 for v in t]
                p = np.array([a.place(v, d * w)[0] for v, w in zip(t, h) for d in (1, -1)]); on = shapely.contains_xy(rest, p[:, 0], p[:, 1]).reshape(-1, 2).any(1); a.clear = min(float(t[on][-1]) + .75 if on.any() else 0., a.long)
            m = max(range(len(l)), key=lambda i: l[i].clear)
            for a in l:  # both halves of a divided road end level with one another
                a.clear = min(a.long, max(a.clear, a.line.project(Point(l[m].place(l[m].clear)[0]))))
        big = sum(a.cl <= 4 and not a.link for a in arms) >= 3; r = 8. if big else 5.
        lit = s.signal(arms, inner, group); s.signs(arms)
        for l in legs: s.crosswalks(l, lit, whole)
        # the ground it takes
        J = Junction(); J.x, J.n = float(c[0]), float(c[1]); J.legs = len(legs)
        for a in arms:
            a.stop = min(a.long - .3, a.clear + r)
            if a.walks: a.stop = min(a.long - .1, max(a.clear + 1, max(t for t, _ in a.walks) + WALK / 2 + LINE + 1.2))
            elif a.ch.b >= 0 and not lit and a.ch.length < 2 * a.stop + 9: a.stop = min(a.long, a.ch.length / 2 + .1)  # no scrap of a line between two corners
        for a in arms: a.bare = a.stop + a.scrap(a.stop)
        solid = [shapely.union_all([a.strip(0, min(a.long, a.clear + r + 1), R) for a in l]).convex_hull if len(l) > 1 else l[0].strip(0, min(l[0].long, l[0].clear + r + 1), R) for l in legs]
        core = s.whole(shapely.union_all(solid + [mid])); bent = core.buffer(r, quad_segs=5).buffer(-r, quad_segs=5); corner = bent.difference(shapely.union_all([core.buffer(.01)] + [w.convex_hull for w, l in zip(whole, legs) if len(l) > 1]))
        corner = shapely.union_all([p for p in polygons(corner) if max(np.hypot(*np.diff(shapely.get_coordinates(p.minimum_rotated_rectangle)[:3], axis=0).T)) < 3.2 * r]); bent = shapely.union_all([core, corner.buffer(.02)])  # not the long gap between two roads that part slowly
        fork = []  # where the two halves of a road still lie on one another their lines would cross
        for a, b in pairs:
            for g in polygons(a.strip(0, a.long, R).intersection(b.strip(0, b.long, R))):
                fork.append(g.buffer(1., join_style='mitre'))
                if len(legs) > 2: continue
                far = max(max(q.line.project(Point(c)) for c in g.exterior.coords) for q in (a, b)) + 1  # nothing crosses here: the road only divides, and is as wide there as before it does
                for q in (a, b): q.stop = max(q.stop, min(q.long - .3, far)); q.bare = q.stop
                fork.append(shapely.union_all([a.strip(0, far, R), b.strip(0, far, R)] + [o.strip(0, 1, R) for o in arms if o is not a and o is not b]).convex_hull)
        nose = [shapely.union_all([a.strip(0, min(a.long, max(a.clear + r / 2, max([t for t, _ in a.walks], default=-9) + WALK / 2 + .8)), R) for a in l]).convex_hull for l in legs if len(l) > 1]
        road = s.whole(shapely.union_all([a.strip(0, a.bare, R) for a in arms] + nose + fork + [mid, corner]).buffer(.02)); J.inlaid = road
        side = [a for a in arms if not a.link and a.cl >= 2]; J.paved = shapely.union_all([bent, road]).buffer(1.8 if any(a.cl < 5 for a in side) else 1.3, quad_segs=5) if side else road
        J.bounds = J.paved.bounds; add = lambda kind, g, *a: J.flat.append((kind, g, *a))
        # a road that goes on past side streets keeps its lines: only its edge line gives way at their mouths, and its middle line
        lead = min(map(rank, arms)); main = [a for a in arms if rank(a) == lead]; rest = [a for a in arms if rank(a) > lead]
        goes = not lit and lead <= 4 and rest and not any(a.sign for a in main) and not any(a.walks for a in main) and any(a.dir @ b.dir < -.8 for a in main for b in main); J.kind = 'lit' if lit else 'past' if goes else 'even'
        mat = 'avenue' if lit or any(a.walks for a in arms) else min(arms, key=lambda a: (a.cl, -a.w)).mat; mat = 'avenue' if mat == 'busway' else mat
        if goes:
            on = main + [b for b in inner if rank(b) == lead]; J.again = [q for a in on for q in s.along(a, 0, a.bare if a in main else a.long)] if any(a.cl <= lead and a not in on for a in [*arms, *inner, *beside]) else []; keep = shapely.union_all([a.strip(0, a.long, R, 1.7) for a in on]).difference(shapely.union_all(fork))
            mouth = shapely.union_all([a.strip(0, a.long, R) for a in [*rest, *beside, *[b for b in inner if b not in on]]] + [corner] + nose + fork); shapely.prepare(mouth)
            for g in polygons(road.difference(keep)):
                if mouth.intersects(g): add('area', g, mat, 0, BARE)  # not the edge line across from a side street
            for a in on:
                if a.n > 1 and not a.one: g = s.middle(a, 0, a.clear + 1 if a in main else a.long); add('line', g, .9, mat, BARE)
        else:
            for g in polygons(road): add('area', g, mat, 0, BARE)
            s.traffic(J, main, inner, lead)
        s.mapped(J, road, s.paint(J, arms, legs, road, lit), mat)
        return J
    def whole(s, g):
        """Without the small holes between the roads that cross: that is all asphalt."""
        return shapely.union_all([Polygon(p.exterior, [h for h in p.interiors if Polygon(h).area > 1600]) for p in polygons(g)])
    def signal(s, arms, inner, group):
        c = s.xy[group].mean(0); near = [s.sig[i] for i in s.sgt.query(Point(c).buffer(REACH + 30))]
        if not near: return False
        p = shapely.points(np.array(near)); return any((shapely.distance(Point(s.xy[n]), p) < 4).any() for n in group) or any((shapely.distance(substring(a.line, 0, a.near(40)), p) < 1).any() for a in arms) or any((shapely.distance(a.line, p) < 1).any() for a in inner)
    def signs(s, arms):
        for a in arms:
            for i in s.stt.query(a.line.interpolate(min(10., a.long)).buffer(24)):
                x, n, way = s.stops[i]; p = Point(x, n)
                if a.comes and a.line.distance(p) < 1 and a.line.project(p) < a.near(30) and (not way or (way > 0) != a.out): a.sign = True
    def crosswalks(s, leg, lit, whole):
        """The crosswalks over the arms of a leg, out of the way of the road they run beside. Each arm gets (how far out, its paint and line)."""
        reach = shapely.union_all([LineString([a.place(0)[0], a.place(1)[0]]) if a.long < 2 else substring(a.line, 0, a.near(40)) for a in leg]); known = False; best = {}
        for i in s.wt.query(reach, predicate='intersects'):
            g, kind = s.walks[i]; hit = []
            for a in leg:
                q = substring(a.line, 0, a.near(40)).intersection(g)
                if not q.is_empty: hit.append((a, a.line.project(q if q.geom_type == 'Point' else q.centroid)))
            if not hit or max(t for _, t in hit) > max(a.clear for a in leg) + 17: continue
            known = True
            if kind: best[int(i)] = (hit, kind, g)
        if not best and lit and not known: s.bare_leg = getattr(s, 'bare_leg', 0) + 1
        for hit, kind, g in best.values():
            a, t = hit[0]; q = a.line.project(Point(a.place(t)[0])); m = g.project(Point(a.place(t)[0])); p0, p1 = (np.array(g.interpolate(min(max(m + e, 0), g.length)).coords[0]) for e in (-3, 3))
            if len(hit) > 1: p0, p1 = hit[0][0].place(hit[0][1])[0], hit[-1][0].place(hit[-1][1])[0]
            v = unit(p1 - p0); u = a.way
            if abs(v @ u) > .5: continue  # it goes along this road rather than over it
            if abs(v @ u) < .3: v = np.array([-u[1], u[0]])  # mapped by hand from kerb to kerb: one that is nearly square to the road is square to it
            off = max(0., max(b.clear + WALK / 2 + .9 - k for b, k in hit)); at = (p0 + p1) / 2 + u * off
            if any(np.hypot(*(at - o)) < 4.5 for b in leg for _, (_, o, _) in b.walks): continue  # the two halves of one, or one mapped twice
            for b in leg:
                l = LineString([at - v * 60, at + v * 60]).intersection(b.line)
                if not l.is_empty: b.walks.append((float(b.line.project(l if l.geom_type == 'Point' else l.centroid)), (kind, at, v)))
    # ------------------------------------------------------------------ paint
    def paint(s, J, arms, legs, road, lit):
        all_ = []
        for l in legs:
            done = []
            for a in l:
                for _, (kind, at, v) in a.walks:
                    if any(np.hypot(*(at - o)) < 1 for o in done): continue
                    done.append(at); all_.append(at); s.walk(J, kind, at, v, shapely.union_all([road] + [b.strip(0, b.stop, s.roads) for b in l]))
        for a in arms:
            if not a.comes or not (lit or a.sign and (a.cl <= 4 or a.walks)) or a.long < a.clear + 1.5: continue
            t = a.stop - STOP / 2 - .1; v = a.walks[0][1][2] if a.walks else np.array([-a.way[1], a.way[0]]); w = a.width(t, s.roads); lo, hi = (-w / 2 + .5, w / 2 - .5) if a.one else (s.mid(a) + .25, w / 2 - .5)  # to the left of the way out, which is the right of the way in
            o, u = a.place(t); m = np.array([-u[1], u[0]]); v = m if abs(v @ m) < .85 else v if v @ m > 0 else -v; c = v @ m; p, q = o + v * lo / c, o + v * hi / c; J.flat.append(('line', LineString([p, q]), STOP, 'paint', PLAIN))
            if lit and a.one: s.arrows(J, a)
        return all_
    def mapped(s, J, road, done, mat):
        """The crosswalks that lie on this ground and over none of its arms, as where a road divides within the junction: just as they are mapped."""
        inside = road.buffer(-WALK / 2 - LINE); shapely.prepare(inside)
        for i in sorted(map(int, s.wt.query(road, predicate='intersects'))):
            g, kind = s.walks[i]
            if not kind or any(g.distance(Point(o)) < 5 for o in done): continue
            for k, t, p in s.over(g):
                v = s.along_walk(g, p)
                if abs(v @ s.course(k, t)) > .5 or not inside.contains(p): continue
                at = np.array(p.coords[0]); e = (shapely.get_coordinates(g) - at) @ v; done.append(at); band = flat(LineString([at + v * (e.min() - 1), at + v * (e.max() + 1)]), WALK + 2 * LINE + 1).intersection(road)
                if J.kind == 'past': J.flat += [('area', q, mat, 0, BARE) for q in polygons(band)]
                s.walk(J, kind, at, v, band); break
    def mid(s, a):
        """Where the middle line of a two-way arm is, to the left of the way out."""
        d = lane(a.w, a.mat, a.n) * (a.n // 2 - a.n / 2); return -d if a.out else d
    def middle(s, a, t0, t1):
        d = s.mid(a); t = np.linspace(t0, max(t0 + .5, min(t1, a.long)), 4); return LineString([a.place(v, d)[0] for v in t])
    def walk(s, J, kind, at, v, ground):
        u = np.array([-v[1], v[0]]); shapely.prepare(ground); inside = ground.buffer(-.12)
        def across(o):
            g = LineString([at + u * o - v * 45, at + u * o + v * 45]).intersection(inside); g = lines(g)
            return min(g, key=lambda q: q.distance(Point(at + u * o))) if g else None
        if kind != 'lines':
            g = across(0.)
            if g is not None and g.length > 2: J.flat.append(('line', g, WALK - .2, 'paint', BARS))
        if kind != 'bars':
            for o in (-WALK / 2, WALK / 2):
                g = across(o)
                if g is not None and g.length > 2: J.flat.append(('line', g, LINE, 'paint', PLAIN))
    def arrows(s, J, a):
        got = s.turns.get(key(s.roads[a.k][0])); got = got.split('|') if got else []
        if len(got) != a.n: return
        lw = lane(a.w, a.mat, a.n)
        for i, t in enumerate(got):
            if t not in ('left', 'right'): continue
            for far in (6.5, 24.):
                if a.stop + far + 3 > min(a.ch.ends[0], a.ch.length - 12): break
                o, u = a.place(a.stop + far, lw * (i + .5) - a.n * lw / 2); f = -u; r = np.array([f[1], -f[0]]) * (1 if t == 'right' else -1); p = lambda x, y: o + r * x + f * y
                J.flat += [('line', LineString([p(0, -1.6), p(0, .5), p(.35, .9)]), .22, 'paint', PLAIN), ('area', Polygon([p(.25, 1.45), p(.25, .35), p(1.1, .9)]), 'paint', 0, PLAIN)]
    def traffic(s, J, main, inner, lead):
        """The traffic of the road that lay on top goes on over the bare asphalt, in the lanes it had."""
        top = max(main, key=lambda a: a.k).name; seen = set()
        for a in main + [b for b in inner if rank(b) == lead]:
            if a.name != top: continue
            t = 0.
            for (k, u, v), e in zip(a.ch.parts, a.ch.ends):
                lim = a.long if a in inner else a.bare; f = min(1., max(0., (lim - t) / max(.01, e - t))); v = u + (v - u) * f; t = e; lo, hi = min(u, v), max(u, v)
                if hi - lo > .5 and (k, round(lo)) not in seen: seen.add((k, round(lo))); J.cars.append((k, lo, hi))
                if t >= lim: break
    # ------------------------------------------------------------------ crosswalks between junctions
    def loose(s):
        """Crosswalks that belong to no junction: over a slip lane, or halfway along a block."""
        w = [i for i, (g, p) in enumerate(s.walks) if p]; s.lone = w; s.lt = STRtree([s.walks[i][0] for i in w])
    def between(s, i):
        g, kind = s.walks[i]; c = g.interpolate(.5, normalized=True)
        if s.hand is not None and s.hand.intersects(g): return None
        for j in s.tree.query(c.buffer(REACH + 12)):  # those the junctions around it have drawn
            j = int(j)
            if j not in s.kept: s.kept[j] = s.build(s.groups[j])
            if s.kept[j] is not None and s.kept[j].paved.intersection(g).length > min(3., g.length * .3): return None
        hit = s.over(g)
        if not hit or len(hit) > 4: return None
        J = Junction(); J.x, J.n = c.x, c.y; J.kind = 'walk'; J.legs = 2; need = WALK / 2 + LINE + .9; strips, parts = [], {}
        for k, t, p in hit:
            on = s.stretch(k, t, need)
            if on is None: return None
            strips.append(shapely.union_all([flat(substring(s.roads[q][0], a, b), s.roads[q][3]) for q, a, b in on]).convex_hull); parts.update({(q, round(a, 1), round(b, 1)): (q, a, b) for q, a, b in on})
        J.cars = list(parts.values()); road = shapely.union_all(strips); J.inlaid = road; J.paved = road; J.bounds = road.bounds; done = []
        for p in polygons(road): J.flat.append(('area', p, 'avenue', 0, BARE))
        for (k, t, p), ground in zip(hit, strips):
            if any(p.distance(o) < 1 for o in done): continue  # where one piece of a road ends and the next begins
            u, v = s.course(k, t), s.along_walk(g, p); done.append(p)
            if not .3 < abs(v @ u) < .5: v = np.array([-u[1], u[0]])
            s.walk(J, kind, np.array(p.coords[0]), v, ground)
        return J
    def over(s, g):
        """The roads a crosswalk goes over: (road, how far along it, where)."""
        out = []
        for q in sorted(map(int, s.rt.query(g, predicate='intersects'))):
            k = s.use[q]; p = s.roads[k][0].intersection(g)
            if p.geom_type == 'Point': out.append((k, s.roads[k][0].project(p), p))
        return out
    def course(s, k, t):
        g = s.roads[k][0]; a, b = (np.array(g.interpolate(min(max(t + e, 0), g.length)).coords[0]) for e in (-1, 1)); return unit(b - a)
    def along_walk(s, g, p):
        m = g.project(p); a, b = (np.array(g.interpolate(min(max(m + e, 0), g.length)).coords[0]) for e in (-3, 3)); return unit(b - a)
    def stretch(s, k, t, need):
        """The road for some metres either way of t, on into the next piece where it is one road in two: [(road, from, to)], or None where it ends there."""
        g = s.roads[k][0]; L = g.length; out = [(k, max(0., t - need), min(L, t + need))]
        for end, left in ((0, t), (-1, L - t)):
            if left >= need: continue
            c = Point(g.coords[end]); o = [s.use[int(q)] for q in s.rt.query(c, predicate='dwithin', distance=.02) if s.use[int(q)] != k]; first, last = (Point(s.roads[o[0]][0].coords[e]).distance(c) < .03 if len(o) == 1 else False for e in (0, -1))
            if first or last: m = s.roads[o[0]][0].length; out.append((o[0], 0., min(m, need - left)) if first else (o[0], max(0., m - need + left), m))
            elif left < 1: return None
        return out
