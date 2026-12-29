"""Moves the line of a bus from the middle of the road, where timetables sketch it, to the lane at the right-hand edge, in the
direction the bus goes. Two buses that meet then pass each other, and a bus on a divided road is on its own half of it.

The roads are those the page draws (city/w, roadlines.py): their middle lines, how wide they are, and which are one way."""
import glob, os, numpy as np, shapely
from codec import read

Q, SZ, ONE = 16., 4000, 8   # as roadlines.py writes them
STEP = 12.                  # how often along its way a bus looks where the road is
REACH = 32.                 # how far from the sketched line its road may lie
CURB = 2.1                  # from the edge of the road to the middle of a bus
MOST = 30.                  # a bus is never moved farther than this

def unhooked(p, short=30.):
    """A line without the small hooks that moving it aside leaves at its corners: a point goes if the line turns back at it and one of its two sides is short. A real turning place is wider."""
    for _ in range(8):
        d = np.diff(p, axis=0); n = np.hypot(*d.T).clip(1e-6); u = d / n[:, None]; back = (u[1:] * u[:-1]).sum(1) < -.2; bad = np.flatnonzero(back & (np.minimum(n[1:], n[:-1]) < short)) + 1
        if not len(bad) or len(p) - len(bad) < 2: break
        bad = bad[np.r_[True, np.diff(bad) > 1]]; p = np.delete(p, bad, 0)   # one of two neighbours at a time
    return p

class Roads:
    """lines: [(points [(x, n)], width or widths in metres, whether it is one way, along the line)]"""
    def __init__(s, lines):
        s.g = [shapely.LineString(np.asarray(p, float)[:, :2]) for p, _, _ in lines]; s.w = [np.broadcast_to(np.asarray(w, float), len(p)) for p, w, _ in lines]; s.one = [bool(o) for *_, o in lines]
        s.m = [np.r_[0., np.cumsum(np.hypot(*np.diff(shapely.get_coordinates(g), axis=0).T))] for g in s.g]; s.tree = shapely.STRtree(s.g)

    @classmethod
    def drawn(cls, out):
        """The roads of a baked city; none if it was baked without them."""
        L = []
        for f in glob.glob(f'{out}/w/*_*.bin.gz'):
            tx, ty = map(int, os.path.basename(f)[:-7].split('_')); _, S = read(f)
            for c in 'MS':
                if c + 'p' not in S: continue
                p = S[c + 'p'].reshape(-1, 3) / Q; p = np.column_stack([p[:, 0] + (tx + .5) * SZ, (ty + .5) * SZ - p[:, 2]]); a = S[c + 'a'].reshape(-1, 3); w = S[c + 'w'].reshape(-1) / 4 if c + 'w' in S else None; i = 0
                for n, k in zip(S[c + 'n'].reshape(-1), a):
                    n = int(n)
                    if n > 1 and np.ptp(p[i:i + n], axis=0).max() > .1: L.append((p[i:i + n], w[i:i + n] if w is not None else k[1] / 4, int(k[0]) & ONE))
                    i += n
        return cls(L) if L else None

    def aside(s, x, u, last=None):
        """How far to the right of the point x, going in the direction u, the curb lane lies; None where no road runs that way."""
        pt = shapely.Point(x); right = np.array([u[1], -u[0]]); best, out = 1e9, None
        for k in s.tree.query(pt, predicate='dwithin', distance=REACH):
            g = s.g[k]; m = g.project(pt); a, b = shapely.get_coordinates([g.interpolate(max(0., m - 4)), g.interpolate(min(g.length, m + 4))]); d = b - a; n = np.hypot(*d)
            if n < .5: continue
            along = float(d @ u) / n
            if abs(along) < .92 or s.one[k] and along < 0: continue   # a side street, or the other half of a divided road
            c = float((shapely.get_coordinates(g.interpolate(m))[0] - x) @ right); w = float(np.interp(m, s.m[k], s.w[k])); to = c + max(0., w / 2 - CURB)
            cost = abs(c) - min(w, 24) * .5 + (0 if last is None else .5 * abs(to - last))   # rather the wide road than the lane beside it, and no hopping between them
            if cost < best: best, out = cost, to
        return out

    def keep_right(s, line):
        """The line [(x, n)], in the direction of travel, moved to the curb lane. Where no road is found it eases from what lies before to what lies after."""
        g = shapely.LineString(line)
        if g.length < STEP * 2: return np.asarray(line, float)
        own = np.r_[0., np.cumsum(np.hypot(*np.diff(np.asarray(line, float), axis=0).T))]; m = np.unique(np.r_[np.arange(0, g.length, STEP), own].round(2)); p = np.column_stack([np.interp(m, own, v) for v in np.asarray(line, float).T])
        a, b = (np.column_stack([np.interp(np.clip(m + e, 0, own[-1]), own, v) for v in np.asarray(line, float).T]) for e in (-6., 6.)); u = b - a; n = np.hypot(*u.T); u = u / np.where(n < 1e-6, 1, n)[:, None]
        o = np.full(len(m), np.nan); last = None
        for i in range(len(m)):
            if n[i] < 8: continue     # it turns back on itself here
            v = s.aside(p[i], u[i], last)
            if v is not None and abs(v) <= MOST: o[i] = last = v
        ok = np.isfinite(o)
        if ok.sum() < 3: return np.asarray(line, float)
        e = np.arange(0, own[-1] + STEP, STEP); f = np.interp(e, m[ok], o[ok]); r = 3; f = np.median(np.stack([np.pad(f, r, 'edge')[j:j + len(f)] for j in range(2 * r + 1)]), 0)
        k = np.array([1, 2, 3, 4, 3, 2, 1]) / 16; f = np.convolve(np.pad(f, 3, 'edge'), k, 'valid'); q = p + np.column_stack([u[:, 1], -u[:, 0]]) * np.interp(m, e, f)[:, None]
        keep = [0]   # inside a bend the moved points run back over themselves: only those that go on are kept
        for i in range(1, len(q)):
            if (q[i] - q[keep[-1]]) @ (u[i] + u[keep[-1]]) > .5: keep.append(i)
        return unhooked(shapely.get_coordinates(shapely.LineString(q[keep]).simplify(.6))) if len(keep) > 1 else np.asarray(line, float)
