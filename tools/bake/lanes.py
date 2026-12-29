"""Where a road divides, and where it gains or loses lanes. OpenStreetMap draws a road as a line with a number of lanes. Where a divided road begins, the
lines of its two halves run together in one point, and where a lane is added the number changes from one metre to the next. Drawn as strips along those lines,
the halves lay across one another there like an X, and lanes came to an end square across the road. So, before anything is drawn, this
  - moves the two halves apart, until each lies beside the other from the point where they part to where there is room for the median between them, and
  - lets a road grow wider or narrower over some way, half of it on either side of the place, with its lane lines and its edges.
At a large junction, or one with signals, a road may be wider on one side than on the other: there nothing is evened out.

Measures are metres along a road from its first point; what lies to the left of it is positive."""
import collections, math
import numpy as np, shapely
from shapely.geometry import LineString, Point, Polygon
from shapely import STRtree
from crossings import BARE, MIDDLE, STRIP

EASE = {0: 80., 1: 80., 5: 30.}  # over how long a road changes its width, by class; the others 50 m
STEP, REACH, ROUND = 1.5, 170., 12.  # how closely the halves of a road are looked at, how far from where they part, and over how long the curves are that they part in
MARGIN = {'highway': 2.4, 'avenue': 1.6}  # what of a road's width is not lanes, as web/src/engine/ground.ts divides it; 2 m for a street
EDGE = .55                       # from the edge of the asphalt to the edge line
SEEN = .6                        # a line between two lanes begins where the new one has this much of its width
Sec = collections.namedtuple('Sec', 'w lw n nl')  # a cross-section: width, that of a lane, lanes, and how many of them lie left of the middle line (-1: one way, all go along)

def unit(v): return v / max(1e-9, float(np.hypot(*v)))
def run(c): return np.r_[0., np.cumsum(np.hypot(*np.diff(c, axis=0).T))]
def sides(c):
    """To the left of a line at each of its points, and by how much further at a bend, so that a strip along it keeps its width."""
    d = np.diff(c, axis=0); u = d / np.maximum(np.hypot(*d.T), 1e-6)[:, None]; n = np.column_stack([-u[:, 1], u[:, 0]]); a, b = np.vstack([n[:1], n]), np.vstack([n, n[-1:]]); m = a + b; l = np.hypot(*m.T); m = np.where(l[:, None] < .3, b, m / np.maximum(l, 1e-6)[:, None])
    return m * np.clip(1 / np.maximum((m * b).sum(1), .5), 1, 1.8)[:, None]
def lines_of(q, many, left, right):
    """Where the lane lines of a cross-section lie: those of a one-way road from its left edge, those of the others outwards from the middle line, which comes first. One that this section does not have lies on its edge, and so grows out of it. Each with the edge it belongs to."""
    half = q.lw * q.n / 2
    if q.nl < 0: return [(half - q.lw * min(j, q.n), -half) for j in range(1, many)]
    c = half - q.lw * q.nl; return [(c, 1e9)] + [(c + q.lw * min(j, q.nl), half) for j in range(1, left)] + [(c - q.lw * min(j, q.n - q.nl), -half) for j in range(1, right)]

def unlined(c, x, z, plain, most=1.):
    """A line c, with its measures x and its heights z, but for what of it runs over plain asphalt at its own height, as where streets and ramps cross on one deck: [(points, measures)]. plain: (area, height there, ...) of each such place; a road beneath the deck or above it keeps its lines."""
    g, own = LineString(c), run(c); rest = g
    for area, high, *_ in plain:
        if not g.intersects(area): continue
        for p in shapely.get_parts(g.intersection(area)):
            if p.length < .01: continue
            q = p.interpolate(.5, normalized=True)
            if abs(float(high(q.x, q.y)) - float(np.interp(g.project(q), own, z))) < most: rest = rest.difference(p.buffer(.01, cap_style='flat'))
    out = []
    for p in shapely.get_parts(rest):
        if p.geom_type != 'LineString' or p.length < .5: continue
        q = shapely.get_coordinates(p); out.append((q, np.interp(shapely.line_locate_point(g, shapely.points(q)), own, x)))
    return out

def level(roads):
    """The roads, but for the pieces no longer than they are wide: those are as wide as what they lie between."""
    s = Lanes.__new__(Lanes); s.roads, s.how, s.count = list(roads), {}, collections.Counter(); s._network(()); s._go_on(); s._stubs(); return s.roads, s.count['stubs']

class Lanes:
    """roads: as given, but for those that were moved. wide: {road: (measures, widths)} of those whose width changes. zones: {road: [(from, to, [(kind, measures, offsets)])]}, the stretches whose lines are no longer the usual ones, with those they have: 'lane', 'middle' or 'edge'.
    flush: ends (road, whether its last) that go on into the next road and stay square. seams: (x, n, parts) what else is laid where a road divides, as crossings.lay() takes it."""
    def __init__(s, roads, names, signals=(), air=(), right=True):
        """roads as bake.py has them; names: material by number; signals: places with traffic lights; air: roads that are not on the ground; right: which side traffic keeps to."""
        s.was, s.roads, s.names, s.air, s.right = [r[0] for r in roads], list(roads), names, air, right; s.wide, s.zones, s.flush, s.seams, s.moved, s.how = {}, {}, set(), [], {}, {}; s.count = collections.Counter()
        s._network(signals); s._go_on(); s._halves(); s._ease(); s._part(); s._settle(); s.stree = STRtree(shapely.points(np.array([q[:2] for q in s.seams]).reshape(-1, 2)))
    # ------------------------------------------------------------------ the network
    def _network(s, signals):
        R = s.roads; s.use = [k for k, r in enumerate(R) if r[1] <= 5 and r[0].length > .05]; s.at = collections.defaultdict(list); s.xy = {}; s.lit = STRtree(shapely.points(np.array(signals, float).reshape(-1, 2)))
        if not s.use: return
        C, ix = shapely.get_coordinates(np.array([R[k][0] for k in s.use]), return_index=True); q = np.round(C * 100).astype(np.int64); _, node = np.unique(q[:, 0] * (1 << 32) + q[:, 1], return_inverse=True); node = node.ravel(); s.C, s.ix = C, ix
        first = np.r_[True, ix[1:] != ix[:-1]]; last = np.r_[first[1:], True]; many = np.bincount(node, weights=np.where(first | last, 1, 2)); d = np.r_[0, np.hypot(*np.diff(C, axis=0).T)]; d[first] = 0; m = np.cumsum(d); s.m = m - np.repeat(m[first], np.diff(np.r_[np.flatnonzero(first), len(C)]))
        for i in np.flatnonzero((first | last) | (many[node] >= 3)):  # arms (road, which way, vertex): those that leave a node
            n, k = int(node[i]), s.use[ix[i]]; s.xy[n] = C[i]
            if not first[i]: s.at[n].append((k, -1, int(i)))
            if not last[i]: s.at[n].append((k, 1, int(i)))
        s.end = lambda a: (a[0], a[1] < 0) if (last if a[1] < 0 else first)[a[2]] else None  # the end of a road an arm begins at, if it is one
    def head(s, a, far=12.):
        """Which way an arm leaves its node."""
        _, sg, i = a; b = i; d = 0.
        while 0 <= b + sg < len(s.C) and s.ix[b + sg] == s.ix[i] and d < far: d += float(np.hypot(*(s.C[b + sg] - s.C[b]))); b += sg
        return unit(s.C[b] - s.C[i])
    def _go_on(s):
        """What each road goes on into, and whether the change between the two may be evened out."""
        R = s.roads; s.on, s.even = {}, set()
        for n, v in s.at.items():
            if len(v) < 2: continue
            U = [s.head(a) for a in v]; got = []
            for i, a in enumerate(v):
                for j in range(i + 1, len(v)):
                    b = v[j]; p, q = R[a[0]], R[b[0]]; ea, eb = s.end(a), s.end(b)
                    if a[0] == b[0] or ea is None or eb is None or p[6] != q[6] or (p[6] and a[1] == b[1]) or (len(v) > 2 and (p[9] != q[9] or p[8] != q[8])): continue
                    t = float(U[i] @ U[j])
                    if t < (-.7 if len(v) == 2 else -.9): got.append((t, a[2], b[2], ea, eb, i, j))
            done = set()
            for t, _, _, ea, eb, i, j in sorted(got):
                if i in done or j in done: continue
                done |= {i, j}; s.on[ea] = eb; s.on[eb] = ea
                if not s.large(n, {i, j}): s.even |= {ea, eb}
                if t < -.97: s.how[ea] = s.how[eb] = 1
    def _stubs(s):
        """A piece no longer than it is wide, as where ramps meet on a bridge, is given the lanes of all that turn there, and lay across its street like a plank. It takes the width of what it lies between."""
        short = lambda k: s.roads[k][0].length < min(12., s.roads[k][3])
        for k in [k for k in s.use if short(k)]:
            by = []
            for end in (False, True):
                e, seen = s.on.get((k, end)), {k}
                while e and short(e[0]) and e[0] not in seen: seen.add(e[0]); e = s.on.get((e[0], not e[1]))
                if e and not short(e[0]): by.append(s.roads[e[0]])
            if len(by) < 2: continue
            r = s.roads[k]; a, b = sorted(by, key=lambda q: q[3]); to = b if r[3] > b[3] + .1 else a if r[3] < a[3] - .1 else None
            if to is not None: q = list(r); q[3], q[7] = to[3], to[7]; s.roads[k] = tuple(q); s.count['stubs'] += 1
    def large(s, n, own):
        """Whether another main road meets the road here, or signals stop it."""
        rest = [a for i, a in enumerate(s.at[n]) if i not in own]
        return any(s.roads[a[0]][1] <= 4 and not s.roads[a[0]][9] for a in rest) or bool(rest) and len(s.lit.query(Point(s.xy[n]), predicate='dwithin', distance=25.)) > 0
    # ------------------------------------------------------------------ where a road divides
    def _halves(s):
        """The places where the two halves of a road run together: s.pairs has (node, the arm that leaves, the arm that comes in)."""
        R = s.roads; s.pairs, s.beyond = [], {}; turn = 1. if s.right else -1.
        for n, v in s.at.items():
            if len(v) < 3 or sum(bool(R[a[0]][6]) for a in v) < 2: continue
            U = [s.head(a) for a in v]; got = []
            for i, a in enumerate(v):
                for j, b in enumerate(v):
                    p, q = R[a[0]], R[b[0]]
                    if a[1] < 0 or b[1] > 0 or not p[6] or not q[6] or a[0] == b[0] or p[8] != q[8] or p[9] != q[9] or abs(p[1] - q[1]) > 1: continue
                    t = float(U[i] @ U[j])
                    if t > .5: got.append((-t, i, j))
            done, P = set(), []
            for t, i, j in sorted(got):
                if i not in done and j not in done: done |= {i, j}; P.append((i, j))
            if not P: continue
            if any(s.crossed(v[i], v[j]) * turn > 0 for i, j in P): s.count['crossed over'] += 1; continue  # as at a diverging diamond, where traffic does change sides
            ax = [unit(U[i] + U[j]) for i, j in P]; stem = [any(not R[a[0]][6] and U[q] @ ax[e] < -.7 for q, a in enumerate(v) if q not in done) for e in range(len(P))]
            if any(R[v[i][0]][9] and not stem[e] for e, (i, j) in enumerate(P)): s.count['ramps that turn'] += 1; continue  # to the left from either side, in the middle of an interchange: they do cross
            for i, j in P: s.pairs.append((n, v[i], v[j]))
            big = s.large(n, done)
            if len(P) == 2 and ax[0] @ ax[1] < -.5:  # divided on either side: each half goes on into one
                for (i, _), (_, j) in ((P[0], P[1]), (P[1], P[0])):
                    a, b = s.end(v[i]), s.end(v[j])
                    if a and b: s.on[a] = b; s.on[b] = a; s.how[a] = s.how[b] = 2; (s.even.discard if big else s.even.add)(a); (s.even.discard if big else s.even.add)(b)
            elif len(P) == 1:
                (i, j), = P; back = [q for q, a in enumerate(v) if q not in done and not R[a[0]][6] and U[q] @ ax[0] < -.7]
                if not back: continue
                t = v[min(back, key=lambda q: (R[v[q][0]][8] != R[v[i][0]][8], float(U[q] @ ax[0])))]; big = s.large(n, done | {v.index(t)}); e, a, b = s.end(t), s.end(v[i]), s.end(v[j])
                if e is None or big: continue
                o, A, B = s.section(e[0]), s.section(a[0]) if a else None, s.section(b[0]) if b else None; one = o._replace(w=o.w / 2, n=max(1, round(o.n / 2)), nl=-1); one = one._replace(lw=s.lane(e[0], o.w) / one.n / 2)
                if A and B: w = A.w + B.w; m = A.n + B.n; l = B.n if e[1] == s.right else A.n; s.beyond[e] = Sec(w, s.lane(e[0], w) / m, m, l); s.how[e] = 2
                for q in (a, b):
                    if q: s.beyond[q] = one; s.how[q] = 2
    def crossed(s, a, b):
        """On which side of the half that comes in the other lies, seen from where they part: below 0 to its right."""
        R = s.roads; g, h = R[a[0]][0], R[b[0]][0]; u, v = s.m[a[2]], s.m[b[2]]; p = s.C[a[2]]; got = 0.
        for t in (6., 12., 20., 32., 50.):
            x, y = (shapely.get_coordinates(q.interpolate(min(max(e, 0.), q.length)))[0] - p for q, e in ((g, u + t), (h, v - t))); got = float(y[0] * x[1] - y[1] * x[0]) / max(1., float(np.hypot(*(x + y))) / 2)
            if abs(got) > 2: break
        return got
    # ------------------------------------------------------------------ wider and narrower
    def lane(s, k, w): return w - MARGIN.get(s.names[s.roads[k][2]], 2.)
    def section(s, k, turned=False):
        r = s.roads[k]; n = max(1, r[7]); return Sec(r[3], s.lane(k, r[3]) / n, n, -1 if r[6] else n - n // 2 if turned else n // 2)
    def ahead(s, e, dist):
        """The cross-sections beyond the end e of a road, as far as dist: [(how long, section)], as seen along that road."""
        out, turned, seen = [], False, {e[0]}
        while dist > .01:
            if e in s.beyond: out.append((dist, s.beyond[e]._replace(nl=s.beyond[e].n - s.beyond[e].nl) if turned and s.beyond[e].nl >= 0 else s.beyond[e])); break
            o = s.on.get(e) if e in s.even else None
            if o is None or o[0] in seen: break
            turned ^= o[1] == e[1]; l = min(dist, s.was[o[0]].length); out.append((l, s.section(o[0], turned))); dist -= l; seen.add(o[0]); e = (o[0], not o[1])
        return out
    def _ease(s):
        for k in {e[0] for e in s.even} | {e[0] for e in s.beyond}:
            me = s.section(k); L = s.was[k].length; T = EASE.get(s.roads[k][1], 50.) if not s.roads[k][9] else 40.; a, b = s.ahead((k, False), T / 2)[::-1], s.ahead((k, True), T / 2); row = [*a, (L, me), *b]
            if all(q == me for _, q in row): continue
            x = np.r_[-sum(l for l, _ in a), np.cumsum([l for l, _ in row]) - sum(l for l, _ in a)]; Q = [q for _, q in row]; x[0] = min(x[0], -T); x[-1] = max(x[-1], L + T); steps = [x[i + 1] for i in range(len(Q) - 1) if Q[i] != Q[i + 1]]
            t = np.unique(np.clip(np.r_[0, L, *(p + o for p in steps for o in (-T / 2, T / 2))], 0, L)); mean = lambda f: (lambda c: (np.interp(t + T / 2, x, c) - np.interp(t - T / 2, x, c)) / T)(np.r_[0, np.cumsum(np.diff(x) * np.array(f, float))])  # the middle value over T metres of what goes in steps is a ramp of that length
            s.wide[k] = (t, mean([q.w for q in Q])); mat = s.names[s.roads[k][2]]; lined = mat in ('avenue', 'highway'); before, after = [p for p in steps if p < L / 2], [p for p in steps if p >= L / 2]; z = [(0., min(L, max(before) + T / 2))] if before else []; z += [(max(0., min(after) - T / 2), L)] if after else []
            z = [(a_, b_) for a_, b_ in z if b_ - a_ > .1]; z = [(0., L)] if len(z) == 2 and z[0][1] > z[1][0] - .5 else z; one = me.nl < 0; Q = [q._replace(nl=-1) if one else q if q.nl >= 0 else q._replace(nl=q.n // 2) for q in Q]
            if not (lined or max(q.n for q in Q) > (1 if one else 2)) or mat not in ('street', 'avenue', 'highway'): continue
            F = [lines_of(q, max(q.n for q in Q), max(q.nl for q in Q), max(q.n - q.nl for q in Q)) for q in Q]; kinds = ['lane'] * len(F[0])
            if not one and kinds: kinds[0] = 'middle' if lined else ''
            rows = [(kind, mean([f[i][0] for f in F]), None if kind == 'middle' else np.abs(mean([f[i][0] - f[i][1] for f in F]))) for i, kind in enumerate(kinds) if kind]
            if lined: rows += [('edge', sg * (s.wide[k][1] / 2 - EDGE), None) for sg in (1, -1)]
            out = []
            for a_, b_ in z:
                u = np.unique(np.r_[a_, t[(t > a_) & (t < b_)], b_]); u = np.unique(np.r_[u, np.arange(a_, b_, 2.)]); got = []
                for kind, off, gap in rows:
                    on = np.ones(len(u), bool) if gap is None else np.interp(u, t, gap) >= SEEN * min(q.lw for q in Q)
                    for f in np.split(np.arange(len(u)), np.flatnonzero(np.diff(on.astype(int))) + 1):
                        if len(f) > 1 and on[f[0]]: v = u[f]; v = np.unique(np.r_[v[0], t[(t > v[0]) & (t < v[-1])], v[-1]]); got.append((kind, v, np.interp(v, t, off)))
                out.append((a_, b_, got))
            s.zones[k] = out
    # ------------------------------------------------------------------ and apart
    def follow(s, a, sg):
        """The half of a road from an arm on, as far as it is that road: its pieces (road, from, to) and the measure they end at."""
        R = s.roads; k, way, i = a; m = float(s.m[i]); out, t, seen, name = [], 0., set(), R[k][8]
        while t < REACH and k not in seen:
            seen.add(k); L = s.was[k].length; to = L if way > 0 else 0.; out.append((k, m, to)); t += abs(to - m); o = s.on.get((k, way > 0))
            if o is None or R[o[0]][8] != name or not R[o[0]][6]: break
            k, way = o[0], -1 if o[1] else 1; m = 0. if way > 0 else s.was[k].length
        return out, min(t, REACH)
    def walk(s, parts, t):
        """The places and widths t metres along such pieces, and which (road, measure) each is."""
        P, W, K, M = np.zeros((len(t), 2)), np.zeros(len(t)), np.zeros(len(t), int), np.zeros(len(t)); at = 0.
        for q, (k, a, b) in enumerate(parts):
            l = abs(b - a); on = (t >= at - 1e-6) & ((t <= at + l + 1e-6) if q == len(parts) - 1 else (t < at + l - 1e-6)); m = a + np.sign(b - a) * (t[on] - at); P[on] = shapely.get_coordinates(shapely.line_interpolate_point(s.was[k], np.clip(m, 0, s.was[k].length))); W[on] = np.interp(m, *s.wide[k]) if k in s.wide else s.roads[k][3]; K[on] = k; M[on] = m; at += l
        return P, W, K, M
    def _part(s):
        """Each half aside by as much as the two lie over one another."""
        nodes = {n for n, _, _ in s.pairs}; spots = STRtree(shapely.points(np.array([s.xy[n] for n in sorted(nodes)]).reshape(-1, 2)))
        for n, a, b in s.pairs:
            A, la = s.follow(a, 1); B, lb = s.follow(b, -1); far = min(la, lb)
            if far < 1.5: continue
            t = np.linspace(0, far, max(3, int(far / STEP) + 1)); pa, wa, ka, ma = s.walk(A, t); pb, wb, kb, mb = s.walk(B, t); mid = raw = (pa + pb) / 2; w = max(1, int(round(8 / (t[1] - t[0])))); pad = lambda v: np.concatenate([2 * v[:1] - v[w:0:-1], v, 2 * v[-1:] - v[-2:-w - 2:-1]]) if len(v) > w + 1 else None; q = pad(mid)
            if q is not None: c = np.cumsum(np.vstack([np.zeros((1, 2)), q]), 0); mid = (c[2 * w + 1:] - c[:-2 * w - 1]) / (2 * w + 1)
            d = np.gradient(mid, axis=0); d /= np.maximum(np.hypot(*d.T), 1e-6)[:, None]; right = np.column_stack([d[:, 1], -d[:, 0]]) * (1 if s.right else -1); gap = ((pa - pb) * right).sum(1); need = (wa + wb) / 2 - gap; ta, tb = (np.gradient(p, axis=0) for p in (pa, pb)); free = np.flatnonzero((need <= 0) | ((ta * tb).sum(1) < .2 * np.hypot(*ta.T) * np.hypot(*tb.T)) & (t > 6)); stop = int(free[0]) if len(free) else len(t); meet = Point((pa[-1] + pb[-1]) / 2)
            if not len(free):  # they come together again, as around an island, or else each goes back to where it was
                close = np.flatnonzero(np.hypot(*(pa - pb).T) < 1.5); close = close[close > len(t) // 3]; lens = len(close) and len(spots.query(Point(mid[close[-1]]), predicate='dwithin', distance=4.)) > 0
                if not lens: f = t > far * .5; need = need * np.where(f, .5 + .5 * np.cos(np.pi * np.clip((t - far * .5) / (far * .5), 0, 1)), 1)
            h = t[1] - t[0]; r = max(1, int(round(ROUND / h))); G = gap + np.maximum(need, 0); q = np.concatenate([np.full(r, G[0]), G, 2 * G[-1] - G[-2:-r - 2:-1]]) if len(G) > r + 1 else None
            if q is not None: c = np.r_[0, np.cumsum(q)]; G = np.maximum((c[2 * r + 1:] - c[:-2 * r - 1]) / (2 * r + 1), np.minimum(G, (wa + wb) / 2))  # they part along a curve, and not at a corner
            last = min(len(t), stop + int(45 / h) + 2) if len(free) else len(t); fade = np.clip((last - 1 - np.arange(len(t))) * h / 20, 0, 1) if len(free) else np.ones(len(t)); D = (G - gap) * fade; D[0] = need[0]; part = wb / (wa + wb); bend = (mid - raw) * fade[:, None]
            va, vb = right * (D * part)[:, None] + bend, -right * (D * (1 - part))[:, None] + bend; s.count['parted' if len(free) else 'lens' if lens else 'never apart'] += 1; end = t[last - 1]
            for parts, V in ((A, va), (B, vb)):
                at = 0.
                for k, m0, m1 in parts:
                    l = min(abs(m1 - m0), end - at)
                    if l < .01: break
                    x = np.r_[at, t[(t > at + .01) & (t < at + l - .01)], at + l]; m = m0 + math.copysign(1, m1 - m0) * (x - at); f = np.argsort(m); s.moved.setdefault(k, []).append((m[f], np.column_stack([np.interp(x, t, V[:, i]) for i in (0, 1)])[f])); at += abs(m1 - m0)
            s._seam(n, a, b, t, pa + va, pb + vb, wa, wb, right, D, last)
    def _seam(s, n, a, b, t, pa, pb, wa, wb, right, D, last):
        """Where the halves touch, the middle line of the road goes on between them."""
        if a[0] in s.air or b[0] in s.air: return
        mat = s.names[s.roads[a[0]][2]]; gap = ((pa - pb) * right).sum(1) - (wa + wb) / 2; f = np.flatnonzero(gap > 1.); z = int(f[0]) if len(f) else len(t)
        if mat not in ('avenue', 'highway') or z < 3: return
        c = ((pa - right * wa[:, None] / 2 + pb + right * wb[:, None] / 2) / 2)[:z]; g = LineString(c).simplify(.05); x, y = (float(v) for v in c[0])
        if g.length < 3: return
        s.seams.append((x, y, g.length, [('line', g, 1.7, mat, BARE), ('line', g, STRIP[mat], 'paint', MIDDLE)]))
    def _settle(s):
        """The roads as they lie now, and all that was measured along them."""
        for k, rows in s.moved.items():
            c = shapely.get_coordinates(s.was[k])[:, :2]; own = run(c); keep = np.ones(len(own), bool)
            for x, _ in rows: keep &= (own <= x[0] + .001) | (own >= x[-1] - .001)  # what is moved is a curve of its own, without the corners the line had
            keep[[0, -1]] = True; m = np.unique(np.concatenate([own[keep], *(r[0] for r in rows), s.wide[k][0] if k in s.wide else []]).clip(0, own[-1]).round(4)); m = m[np.r_[True, np.diff(m) > .01]]; m[-1] = own[-1]; V = np.zeros((len(m), 2))
            for x, v in rows:
                q = np.column_stack([np.interp(m, x, v[:, i], left=0, right=0) for i in (0, 1)]); low, high = m < x[0], m > x[-1]; q[low | high] = 0; far = np.hypot(*q.T) > np.hypot(*V.T); V[far] = q[far]
            p = np.column_stack([np.interp(m, own, c[:, i]) for i in (0, 1)]); q = p + V; g = LineString(q).simplify(.04)
            if not g.is_simple and s.was[k].is_simple: V *= 0; q = p; g = s.was[k]; s.count['left where it was'] += 1  # a loop too small for it
            keep = run(q); s.moved[k] = (m, keep * (g.length / max(keep[-1], 1e-9)), V); s.roads[k] = (g, *s.roads[k][1:])
            if k in s.wide: s.wide[k] = (s.measure(k, s.wide[k][0]), s.wide[k][1])
            if k in s.zones: s.zones[k] = [(float(s.measure(k, a)), float(s.measure(k, b)), [(kind, s.measure(k, x), y) for kind, x, y in rows_]) for a, b, rows_ in s.zones[k]]
        s.flush = {e for e, h in s.how.items() if h == 2 or (e[0] in s.wide or s.on.get(e, e)[0] in s.wide)}
    # ------------------------------------------------------------------ for those who draw
    def measure(s, k, m):
        """How far along road k a place is that was m metres along it before it was moved."""
        return np.interp(m, s.moved[k][0], s.moved[k][1]) if k in s.moved else m
    def aside(s, k, m): return np.column_stack([np.interp(m, s.moved[k][0], s.moved[k][2][:, i]) for i in (0, 1)])
    def widths(s, k, m):
        """How wide each of the roads k is at m along it."""
        k = np.asarray(k, int); m = np.asarray(m, float); w = np.array([s.roads[i][3] for i in k], float); o = np.argsort(k, kind='stable'); q = k[o]
        for g in np.split(o, np.flatnonzero(np.diff(q)) + 1) if len(k) else []:
            if int(k[g[0]]) in s.wide: w[g] = s.width(int(k[g[0]]), m[g])
        return w
    def beside(s, q, tree, keep=()):
        """Points that stand in the lanes of a street, moved to the side they are nearest to; NaN for one far out in the road or with no room beside it. The roads in keep, such as those on bridges, are not looked at."""
        q = np.array(q, float); ask = np.arange(len(q))
        for turn in range(3):
            at = shapely.points(q[ask]); a, b = tree.query(at, predicate='dwithin', distance=14); ok = np.array([s.roads[k][1] <= 5 and k not in keep for k in b], bool); a, b = a[ok], b[ok]; g = tree.geometries[b]
            m = shapely.line_locate_point(g, at[a]); half = s.widths(b, m) / 2; deep = half - shapely.distance(g, at[a]); o = np.lexsort((-deep, a)); o = o[deep[o] > .01]; o = o[np.unique(a[o], return_index=True)[1]]; ask, a, b, m, half, deep, g = ask[a[o]], a[o], b[o], m[o], half[o], deep[o], g[o]
            if not len(ask): return q
            if turn == 2: break
            q[ask[deep > 3]] = np.nan; ok = deep <= 3; ask, m, half, g = ask[ok], m[ok], half[ok], g[ok]; c, e, f = (shapely.get_coordinates(shapely.line_interpolate_point(g, np.maximum(m + d, 0))).reshape(-1, 2) for d in (0, -.5, .5)); u = f - e; u /= np.maximum(np.hypot(*u.T), 1e-6)[:, None]
            v = np.column_stack([-u[:, 1], u[:, 0]]); q[ask] = c + v * (np.where(((q[ask] - c) * v).sum(1) < 0, -1., 1.) * (half + .6))[:, None]
        q[ask] = np.nan; return q
    def width(s, k, m):
        """The width of road k at these measures: one number where it has only one."""
        return np.interp(m, *s.wide[k]) if k in s.wide else s.roads[k][3]
    def tip(s, k, last):
        """The last few centimetres of a road, or its first, outwards."""
        g = s.roads[k][0]; c = shapely.get_coordinates(g)[:, :2]; a, b = (c[-2], c[-1]) if last else (c[1], c[0]); return np.array([b - unit(b - a) * .1, b])
    def band(s, k, a, b, less=0.):
        """The asphalt of road k between two measures."""
        from shapely.ops import substring
        a, b = min(a, b), max(a, b); g = substring(s.roads[k][0], a, b)
        if k not in s.wide or g.geom_type != 'LineString': return g.buffer(max(.2, s.roads[k][3] - less) / 2, cap_style='flat', join_style='mitre', mitre_limit=2.)
        c, m = s.points(k, a, b); w = np.maximum(.2, s.width(k, m) - less) / 2
        if np.ptp(w) < .01: return g.buffer(float(w[0]), cap_style='flat', join_style='mitre', mitre_limit=2.)
        e = sides(c) * w[:, None]; p = Polygon(np.vstack([c + e, (c - e)[::-1]])); return p if p.is_valid else p.buffer(0)
    def points(s, k, a, b, step=None):
        """Road k between two measures: its points, and those where its width begins to change, or closer; and their measures."""
        g = s.roads[k][0]; own = run(shapely.get_coordinates(g)[:, :2]); x = np.r_[a, own[(own > a + .02) & (own < b - .02)], b, s.wide[k][0] if k in s.wide else []]; x = np.unique(x[(x >= a) & (x <= b)].round(3)); x = x[np.r_[True, np.diff(x) > .02]] if len(x) > 1 else np.array([a, b])
        if step: x = np.concatenate([np.linspace(u, v, max(1, math.ceil((v - u) / step)) + 1)[:-1] for u, v in zip(x[:-1], x[1:])] + [x[-1:]])
        return shapely.get_coordinates(shapely.line_interpolate_point(g, x)), x
    def cuts(s, k, a=0., b=None):
        """Road k from a to b in stretches (from, to, lines), lines None where they are the usual ones of its number of lanes."""
        b = s.roads[k][0].length if b is None else b; out, at = [], a
        for lo, hi, rows in s.zones.get(k, ()):
            lo, hi = max(lo, a), min(hi, b)
            if hi - lo < .05: continue
            if lo - at > .05: out.append((at, lo, None))
            else: lo = at
            out.append((lo, hi, rows)); at = hi
        if b - at > .05: out.append((at, b, None))
        elif out: out[-1] = (out[-1][0], b, out[-1][2])
        return out or [(a, b, None)]
    def paint(s, k, rows, a, b):
        """The lines of such a stretch between two measures: (kind, points, measures)."""
        for kind, m, off in rows:
            lo, hi = max(a, float(m[0])), min(b, float(m[-1]))
            if hi - lo < .5: continue
            c, x = s.points(k, lo, hi, 12.); yield kind, c + sides(c) * np.interp(x, m, off)[:, None], x
    def near(s, bx, far=REACH):
        """What is laid where roads divide on this ground."""
        return [s.seams[int(i)][3] for i in s.stree.query(bx.buffer(far)) if s.seams[int(i)][3][0][1].intersects(bx.buffer(2))]
