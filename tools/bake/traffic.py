"""How busy each road is. The counts of fetch_traffic.py are laid along the roads of the map, and every road gets the number of
vehicles that pass in one of its lanes on an average day. The page then shows as many cars as that makes at each hour (web/src/engine/ground.ts).
A road without a count takes that of the same street nearby, or else what is usual for its kind: `basis` says which."""
import json, math, collections, numpy as np, shapely
from shapely import STRtree
from geo import fwd

STEP = 64                         # a road that carries traffic has its material, 30 to 32, written as 64 and on, three to a step of volume
TURN = .5                         # a turning lane beside a crossing, against a lane of the street it leaves
LOCAL = 400                       # vehicles a day in a neighbourhood street that nobody has counted: the middle of the 80 to 700 the FHWA gives for local streets in a city
SAMPLE, ALIGN, NEAR = 40., math.cos(math.radians(28)), 1500.
COUNTED, SAME, KIND = 1, 2, 3

def level(v): return int(min(64, max(1, round(math.sqrt(max(v, 0) / 8)))))      # 8 a day at the first step, 32,768 at the last
def volume(l): return l * l * 8
def coded(mat, l): return STEP + 3 * (l - 1) + (mat - 30) if l else mat

def way(g, p):
    t = g.project(p); a, b = shapely.get_coordinates([g.interpolate(max(0., t - 5)), g.interpolate(min(g.length, t + 5))]); d = b - a; return d / max(np.hypot(*d), 1e-6)

class Counts:
    """per lane and day for every road k that carries traffic; 0 for the rest"""
    def __init__(s, path, roads):
        s.roads = roads; rows = json.load(open(path, encoding='utf8')); s._pieces(rows); n = len(roads); s.lane = np.zeros(n); s.basis = np.zeros(n, 'u1'); s.total = np.zeros(n)
        s.use = np.array([k for k, r in enumerate(roads) if 30 <= r[2] <= 32 and r[0].length > 1]); s._freeways(); s._match(); s._fill()
        s.level = np.array([level(v) if v else 0 for v in s.lane]); s.tree = None
    def _pieces(s, rows):
        a, b, row, state = [], [], [], []
        for i, (route, v, how, paths) in enumerate(rows):
            for p in paths:
                q = np.asarray(p, float); x, n = fwd(q[:, 0], q[:, 1]); c = np.column_stack([x, n]); a.append(c[:-1]); b.append(c[1:]); row += [i] * (len(c) - 1)
        s.a, s.b, s.row = np.concatenate(a), np.concatenate(b), np.array(row); d = s.b - s.a; ln = np.hypot(*d.T); ok = ln > .5
        s.a, s.b, s.row, s.u = s.a[ok], s.b[ok], s.row[ok], (d[ok] / ln[ok, None]); s.v = np.array([r[1] for r in rows], float); s.route = [r[0] for r in rows]
        st = [r[:4].strip() in ('I', 'U', 'S') for r in s.route]; s.ramp = np.array([q and r.strip()[-1:].isalpha() for q, r in zip(st, s.route)]); s.state = np.array(st) & ~s.ramp
        s.ptree = STRtree(shapely.linestrings(np.stack([s.a, s.b], 1)))
    def _samples(s, ks):
        P, U, K = [], [], []
        for k in ks:
            g = s.roads[k][0]; L = g.length; m = max(1, int(L // SAMPLE)); t = (np.arange(m) + .5) * L / m; e = min(4., L / 2)
            p = shapely.get_coordinates(shapely.line_interpolate_point(g, t)); q = shapely.get_coordinates(shapely.line_interpolate_point(g, np.minimum(t + e, L))) - shapely.get_coordinates(shapely.line_interpolate_point(g, np.maximum(t - e, 0)))
            P.append(p); U.append(q / np.maximum(np.hypot(*q.T), 1e-6)[:, None]); K += [k] * m
        return np.concatenate(P), np.concatenate(U), np.array(K)
    def _freeways(s):
        """Which stretches of a state route are freeway, so that the street beside one does not take its count."""
        f = [k for k in s.use if s.roads[k][1] == 0 and not s.roads[k][9]]; s.fwy = np.zeros(len(s.row), bool)
        if not f: return
        t = STRtree([s.roads[k][0] for k in f]); m = shapely.points((s.a + s.b) / 2); on = np.flatnonzero(s.state[s.row]); i, j = t.query(m[on], predicate='dwithin', distance=60.); hit = on[np.unique(i)]; s.fwy[hit] = True
    def _match(s):
        P, U, K = s._samples(s.use); cl = np.array([s.roads[k][1] for k in K]); link = np.array([bool(s.roads[k][9]) for k in K]); one = np.array([bool(s.roads[k][6]) for k in K])
        free = (cl <= 1) & ~link; tol = np.where(free, 60., np.where(link, 22., np.where(one, 26., 20.)))
        i, j = s.ptree.query(shapely.points(P), predicate='dwithin', distance=60.); r = s.row[j]; al = (U[i] * s.u[j]).sum(1)
        w = np.clip(((P[i] - s.a[j]) * s.u[j]).sum(1), 0, np.hypot(*(s.b[j] - s.a[j]).T)); d = np.hypot(*(P[i] - s.a[j] - s.u[j] * w[:, None]).T)
        kind = np.where(link[i], s.ramp[r], np.where(cl[i] == 0, s.fwy[j], ~s.fwy[j] & ~s.ramp[r]))
        ok = (d <= tol[i]) & (np.abs(al) > ALIGN) & kind; i, r, al, d = i[ok], r[ok], al[ok], d[ok]
        o = np.lexsort((d, i)); i, r, al = i[o], r[o], al[o]; _, first = np.unique(i, return_index=True); i, r, al = i[first], r[first], al[first]
        # a count is of both directions together; where the two are drawn as roads of their own, each takes its half
        both = collections.defaultdict(lambda: [0, 0])
        for q, a in zip(r[one[i]], al[one[i]]): both[q][int(a > 0)] += 1
        near = {q: min(v) >= .25 * max(v) for q, v in both.items()}; twin = s._twins(); share = np.array([.5 if one[a] and not link[a] and (s.state[q] or near.get(q) or int(K[a]) in twin) else 1. for a, q in zip(i, r)]); val = s.v[r] * share
        have = collections.defaultdict(list); need = collections.Counter(K.tolist())
        for a, v in zip(i, val): have[int(K[a])].append(v)
        for k, v in have.items():
            if len(v) >= .5 * need[k]: s.total[k] = float(np.median(v)); s.lane[k] = s.total[k] / max(1, s.roads[k][7]); s.basis[k] = COUNTED
    def _twins(s):
        """The one-way roads with another of the same name beside them that goes the other way."""
        o = [k for k in s.use if s.roads[k][6] and not s.roads[k][9] and s.roads[k][8]]; out = set()
        if not o: return out
        t = STRtree([s.roads[k][0] for k in o]); m = shapely.line_interpolate_point([s.roads[k][0] for k in o], .5, normalized=True)
        for i, j in zip(*t.query(m, predicate='dwithin', distance=45.)):
            a, b = s.roads[o[i]], s.roads[o[j]]
            if a[8] == b[8] and i != j and way(a[0], m[i]) @ way(b[0], m[i]) < -ALIGN: out.add(o[i])
        return out
    def _fill(s):
        """The same street nearby, then what is usual: the middle value of the counted roads of its kind; a neighbourhood street, LOCAL."""
        by = collections.defaultdict(list); kinds = collections.defaultdict(list)
        for k in s.use:
            if s.basis[k] == COUNTED:
                r = s.roads[k]; kinds[(r[1], bool(r[9]))].append((s.lane[k], r[0].length))
                if r[8] and not r[9]: by[r[8]].append(k); by[(r[8],)] += [k] if r[1] > 3 else []  # a neighbourhood street does not take after the main road of its name
        s.usual = {}
        for q, v in kinds.items(): v = np.array(sorted(v)); s.usual[q] = float(v[np.searchsorted(np.cumsum(v[:, 1]), v[:, 1].sum() / 2), 0])
        trees = {}
        for k in s.use:
            if s.basis[k]: continue
            r = s.roads[k]; name = r[8] if r[1] < 5 else (r[8],); c = by.get(name) if r[8] and not r[9] else None
            if c:
                if name not in trees: trees[name] = STRtree([s.roads[q][0] for q in c])
                j, d = trees[name].query_nearest(r[0], max_distance=NEAR if r[1] < 5 else NEAR / 4, return_distance=True, all_matches=False)
                if len(j): q = s.roads[c[int(j[0])]]; two = 1 if bool(q[6]) == bool(r[6]) else .5 if r[6] else 2; s.total[k] = s.total[c[int(j[0])]] * two; s.lane[k] = s.total[k] / max(1, r[7]); s.basis[k] = SAME; continue
            s.basis[k] = KIND
            if r[1] == 5 and not r[9]: s.total[k] = LOCAL * (.5 if r[6] else 1); s.lane[k] = s.total[k] / max(1, r[7])
            elif r[9] and r[1] > 1: s.lane[k] = s.usual.get((r[1], False), LOCAL / 2) * TURN; s.total[k] = s.lane[k] * r[7]
            else: s.lane[k] = s.usual.get((r[1], bool(r[9])), LOCAL / 2); s.total[k] = s.lane[k] * r[7]
    def mat(s, k, m=None):
        """the material of road k, or m in its stead, with its volume"""
        m = s.roads[k][2] if m is None else m; return coded(m, int(s.level[k])) if 30 <= m <= 32 else m
    def along(s, k):
        """Where the measure of road k begins, so that two streets side by side do not show the same cars; it stays within the 8 km the measure has."""
        return float((k * 2654435761 % 4294967296) / 4294967296 * max(0., 7900. - s.roads[k][0].length)) // 1
    def at(s, line, m):
        """a line of traffic that belongs to no road of the map: as busy as the road it runs along"""
        if s.tree is None: s.tree = STRtree([s.roads[k][0] for k in s.use])
        c = line.interpolate(.5, normalized=True); p = shapely.get_coordinates(line); u = p[-1] - p[0]; u = u / max(np.hypot(*u), 1e-6); best = None
        for j in s.tree.query(c, predicate='dwithin', distance=30.):
            k = s.use[j]; g = s.roads[k][0]; t = g.project(c); q = shapely.get_coordinates([g.interpolate(max(0, t - 4)), g.interpolate(t + 4)]); e = q[1] - q[0]; f = abs((e * u).sum()) / max(np.hypot(*e), 1e-6)
            if f > ALIGN and (best is None or (s.roads[k][1], g.distance(c)) < best[0]): best = ((s.roads[k][1], g.distance(c)), k)
        return coded(m, int(s.level[best[1]])) if best else coded(m, level(s.usual.get((3, False), 4000)))
