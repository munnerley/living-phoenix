"""The mapped tracks that a transit line runs on.

A timetable's shapes (GTFS) are sketches: often one line for both directions, and metres beside the rails that OpenStreetMap has and
the city is drawn with. Here such a shape only says which way to go. The line itself is made of the tracks, each direction on its own:
a track is mapped the way its trains run."""
import heapq, numpy as np, shapely

KINDS = dict(lightrail=('light_rail', 'tram'), subway=('subway', 'light_rail'), commuter=('rail',))
STEP = 10.  # m: tracks are taken apart into pieces no longer than this
END = -1
AGAINST, ASIDE = 4., 3.  # how much further a metre counts against the track's own direction, and on sidings, crossovers and in yards

def whole(line, limit):
    """What of a line lies within a limit, in order. (shapely alone also cuts a line where it crosses itself.)"""
    if limit.covers(line): return [line]
    c = shapely.get_coordinates(shapely.segmentize(line, 50)); out, run = [], []
    for a, b in zip(c[:-1], c[1:]):
        p = shapely.intersection(shapely.LineString([a, b]), limit)
        if p.geom_type != 'LineString' or p.is_empty: continue
        q = shapely.get_coordinates(p)
        if run and np.hypot(*(run[-1] - q[0])) < 1e-6: run.append(q[-1])
        else:
            if run: out.append(run)
            run = [*q]
    return [shapely.LineString(r) for r in [*out, run] if len(r) > 1]

def unfolded(line, most=1000.):
    """A line without the places where it runs back along itself and then on again, a slip in some timetables' shapes that no train makes."""
    while True:
        c = shapely.get_coordinates(line); d = np.diff(c, axis=0); L = np.hypot(*d.T); c = c[np.r_[True, L > .5]]; d = np.diff(c, axis=0); L = np.hypot(*d.T); u = d / L[:, None]; s = np.r_[0, np.cumsum(L)]
        turns = [i + 1 for i in np.flatnonzero((u[1:] * u[:-1]).sum(1) < -.8)]
        for a, b in zip(turns, turns[1:]):
            if s[b] - s[a] > most: continue
            before = shapely.LineString(c[:a + 1]); q = before.project(shapely.Point(c[b]))  # on from where it came back to
            if before.distance(shapely.Point(c[b])) > 25: continue
            line = shapely.LineString([*c[:np.searchsorted(s[:a + 1], q)], *c[b:]]); break
        else: return line

class Tracks:
    def __init__(s, ways):
        """ways: (line, OpenStreetMap's kind of railway, its service or '')"""
        s.ways = [w for w in ways if w[0].length > 0]; s.tree = shapely.STRtree([w[0] for w in s.ways])
    def follow(s, line, mode, reach=25., most=40.):
        """The tracks along a line, in its direction, or None where they do not lead all the way: nowhere further than `most` from it."""
        shapely.prepare(line); long = line.length; to = {}; at, ids = [], {}
        def node(p):
            k = (round(p[0], 1), round(p[1], 1))
            if k not in ids: ids[k] = len(at); at.append((float(p[0]), float(p[1])))
            return ids[k]
        for i in s.tree.query(line, predicate='dwithin', distance=reach):
            g, kind, service = s.ways[i]
            if kind not in KINDS.get(mode, ()): continue
            c = shapely.get_coordinates(shapely.segmentize(g, STEP))[:, :2]; n = [node(p) for p in c]; m = (c[1:] + c[:-1]) / 2; L = np.hypot(*np.diff(c, axis=0).T); d = shapely.distance(line, shapely.points(m)); w = L * (1 + d / 5) * (ASIDE if service else 1)
            for a, b, x, y in zip(n, n[1:], w, d):
                if a != b and y < reach: to.setdefault(a, []).append((b, x)); to.setdefault(b, []).append((a, x * AGAINST))
        if not at: return None
        # The way there goes by how far along the line it has come, so that a line that passes a place twice does so here: what counts is a
        # track point together with the part of the line that it is on.
        P = np.array(at); marks = np.arange(0, long + STEP, STEP).clip(0, long); M = shapely.get_coordinates(shapely.line_interpolate_point(line, marks))
        near = lambda n, lo, hi: _near(M, marks, P[n], lo, hi)
        ends = lambda p: [(n, float(q)) for n, q in enumerate(np.hypot(*(P - p).T)) if q < reach]
        goal = {n: q for n, q in ends(M[-1])}; best, back, heap = {}, {}, []
        for n, q in ends(M[0]): heapq.heappush(heap, (q * 5, n, 0., None))
        while heap:
            cost, n, m, was = heapq.heappop(heap); key = (n, int(m // 100))
            if key in best: continue
            best[key] = cost; back[key] = was
            if n is END:
                path, key = [], was
                while key is not None: path.append(P[key[0]]); key = back[key]
                g = shapely.LineString(path[::-1]) if len(path) > 1 else None
                return g if g is not None and shapely.hausdorff_distance(g, line, densify=.05) <= most else None
            if n in goal and m > long - 2 * reach: heapq.heappush(heap, (cost + goal[n] * 5, END, m, key))
            for b, w in to.get(n, ()):
                q = near(b, m - 2 * STEP, m + 6 * STEP)
                if q is not None: heapq.heappush(heap, (cost + w, b, q, key))
        return None

def _near(M, marks, p, lo, hi, reach=25.):
    a, b = np.searchsorted(marks, [max(lo, 0), hi]); d = np.hypot(*(M[a:b + 1] - p).T)
    if not len(d): return None
    i = int(np.argmin(d)); return float(marks[a + i]) if d[i] < reach + STEP else None
