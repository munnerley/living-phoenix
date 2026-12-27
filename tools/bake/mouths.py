"""Where a freeway or a ramp goes underground.

The corners of the terrain are 31 m apart, so that a wall as high as a house, with a road at its foot, became a slope up which the road ran to the street above it.
infrastructure.json names such places in a list of its own:
  "mouths"  {"name", "at" [lat, lon], "r"}: within r metres the ground is drawn in steps of two metres, as the laser survey has it, and every freeway or ramp that goes
            into a tunnel there ends at a wall with an opening in it
What is underground is not drawn. Without the list, or without a survey, nothing here has any effect."""
import json, math, os
import numpy as np, shapely, shapely.ops
from scipy.ndimage import distance_transform_edt, maximum_filter1d, uniform_filter1d
from scipy.spatial import cKDTree
from shapely.geometry import LineString, Point

STEPS = 16                       # the fine steps in one of the terrain
AHEAD = 3.4                      # the wall stands so far before the one in the survey: the ground rises to its top behind it, within one fine step
LID = 4.6                        # what covers the gap between the two
HIGH = 5.3                       # an opening
ROOF = .9                        # over the road, close behind the wall, stands at least so much of what does further in
DARK = (4, 4, 4)

def spots(folder, fwd):
    f = os.path.join(folder, 'infrastructure.json')
    return [(b['name'], *(float(v) for v in fwd(b['at'][1], b['at'][0])), b['r']) for b in json.load(open(f, encoding='utf8')).get('mouths', [])] if os.path.exists(f) else []

def wall(laser, line, w, least=2.5, reach=3.):
    """How far along a line, w wide, the earth in the survey first jumps up by a wall's height; None if it does not."""
    s = np.arange(0, line.length, .5); p = shapely.get_coordinates(shapely.line_interpolate_point(line, s)); d = np.gradient(p, axis=0); d /= np.maximum(np.hypot(*d.T), 1e-6)[:, None]; o = np.linspace(-.3, .3, 5) * w
    with np.errstate(all='ignore'): z = np.nanmedian(laser.at(p[:, 0, None] + d[:, 1, None] * o, p[:, 1, None] - d[:, 0, None] * o)[1], 1)
    k = int(reach / .5); up = np.flatnonzero(z[k:] - z[:-k] > least)
    if not len(up): return None
    i = int(up[0]); return float(s[i + int(np.argmax(np.diff(z[i:i + 2 * k + 1])))])  # the steepest of it

def find(places, laser, roads, tunnels, far=45.):
    """roads: (line, class, width, bridge, ...), tunnels: (line, class). The new lines of the roads that end at a mouth, by their number, each up to its wall, and the mouths: of which road, at which of its ends, where, which way in, and half how wide."""
    lines, out = {}, []
    if laser is None or not places: return lines, out
    tree = shapely.STRtree([r[0] for r in roads])
    for name, x, n, r in places:
        for g, cl in tunnels:
            if cl > 1: continue
            for t in (g, g.reverse()):
                p = Point(t.coords[0])
                if math.hypot(p.x - x, p.y - n) > r: continue
                a = shapely.get_coordinates(t); u = (a[1] - a[0]) / np.hypot(*(a[1] - a[0])); best = None
                for k in map(int, tree.query(p.buffer(.5), predicate='intersects')):
                    c = shapely.get_coordinates(roads[k][0])
                    if roads[k][1] > 1 or roads[k][3] or k in lines: continue
                    for e, v in ((0, c[1] - c[0]), (1, c[-2] - c[-1])):
                        if math.hypot(c[-e][0] - p.x, c[-e][1] - p.y) < .5 and (like := -float(v @ u) / np.hypot(*v)) > (best or (.5,))[0]: best = like, k, e
                if best is None: continue  # it runs on into the next piece of the tunnel
                _, k, e = best; road = roads[k][0] if e else roads[k][0].reverse(); whole = LineString(np.concatenate([shapely.get_coordinates(road), a[1:]])); at = road.length; back = max(0., at - far)
                near = shapely.ops.substring(whole, back, min(at + far, whole.length)); s = wall(laser, near, roads[k][2]); s = at if s is None else back + s; s = max(s - AHEAD, 1.); cut = shapely.ops.substring(whole, 0, s + .3); lines[k] = cut if e else cut.reverse()
                q, o = (np.array(whole.interpolate(v).coords[0]) for v in (s, max(s - 6, 0))); out.append(dict(name=name, road=k, end=bool(e), at=q, into=(q - o) / np.hypot(*(q - o)), half=roads[k][2] / 2 + 1.2))
    return lines, out

class Fine:
    """The ground in fine steps about those places. no: which patch each cell of the terrain has, or -1; Z: their heights, corner by corner."""
    def __init__(s, H, places, laser, roads, beds, gx0, gn0, cell, faces=()):
        s.no = np.full(H.shape, -1, 'i4'); s.Z = []; s.gx0, s.gn0, s.cell = gx0, gn0, cell; step = cell / STEPS; tree = shapely.STRtree([r[0] for r in roads])
        for _, x, n, r in places:
            i0, i1 = int((x - r - gx0) // cell) - 1, int((x + r - gx0) // cell) + 2; j0, j1 = int((n - r - gn0) // cell) - 1, int((n + r - gn0) // cell) + 2; ci, cj = np.meshgrid(np.arange(i0, i1), np.arange(j0, j1))
            mine = (np.hypot(gx0 + (ci + .5) * cell - x, gn0 + (cj + .5) * cell - n) < r) & (s.no[j0:j1, i0:i1] < 0); X, N = np.meshgrid(gx0 + i0 * cell + np.arange((i1 - i0) * STEPS + 1) * step, gn0 + j0 * cell + np.arange((j1 - j0) * STEPS + 1) * step)
            fine = np.pad(np.kron(mine, np.ones((STEPS, STEPS), bool)), 1); inner = fine[1:, 1:] & fine[:-1, 1:] & fine[1:, :-1] & fine[:-1, :-1]; edge = distance_transform_edt(np.pad(inner, 1))[1:-1, 1:-1] * step; was = coarse(H, X, N, gx0, gn0, cell)
            o = np.array([(0, 0), (.6, 0), (-.6, 0), (0, .6), (0, -.6)])
            with np.errstate(all='ignore'): z = np.nanmedian(laser.at(X[..., None] + o[:, 0], N[..., None] + o[:, 1])[1], -1)
            z = np.where(np.isfinite(z), z, was); P = shapely.points(X.ravel(), N.ravel()); all_ = shapely.STRtree(P); best = np.full(X.size, np.inf); flat = z.ravel().copy()
            for k in map(int, tree.query(Point(x, n), predicate='dwithin', distance=r * 1.5 + 20)):  # a road is level from edge to edge, though a wall stands right beside it
                g, cl, w, br = roads[k][:4]
                if br or cl > 7 or g.length < 4: continue
                _, _, a, h = beds(roads, laser, tree, [k]); ok = np.isfinite(h)
                if not ok.any(): continue
                i = all_.query(g, predicate='dwithin', distance=w / 2 + 1.2); t = shapely.line_locate_point(g, P[i]); d = shapely.distance(g, P[i]) - w / 2; on = (t > 0) & (t < g.length) & (d < best[i]); i, t, d = i[on], t[on], d[on]; h = np.interp(t, a[ok], h[ok]); keep = np.abs(h - flat[i]) < 12; i = i[keep]; best[i] = d[keep]; flat[i] = h[keep]
            for f in faces:  # over the tunnel the land is as high as further in: beneath a bridge at its mouth the survey guesses, and the edge of it is ragged
                v = np.array([f['into'][1], -f['into'][0]]); rel = np.column_stack([X.ravel(), N.ravel()]) - f['at']; d, t = rel @ f['into'], np.abs(rel @ v); own = t < f['half'] - 1; bed, top = own & (d > -12) & (d < -4), own & (d > 5) & (d < 30)
                if not bed.any() or not top.any(): continue
                floor = float(np.median(flat[bed])); need = floor + ROOF * (float(np.percentile(flat[top], 75)) - floor); low = np.flatnonzero((d > 2.2) & (d < 24) & (t < f['half'] + 4) & (flat < need)); high = np.flatnonzero((d > 2.2) & (d < 45) & (t < f['half'] + 20) & (flat >= need))
                if len(low) and len(high): flat[low] = flat[high[cKDTree(rel[high]).query(rel[low])[1]]]
            z = flat.reshape(X.shape); z = was + (z - was) * np.clip(edge / 12, 0, 1); z = np.round(z * 16) / 16; z[edge == 0] = was[edge == 0]
            for j, i in zip(*np.nonzero(mine)): s.no[j0 + j, i0 + i] = len(s.Z); s.Z.append(z[j * STEPS:(j + 1) * STEPS + 1, i * STEPS:(i + 1) * STEPS + 1])
        s.Z = np.array(s.Z).reshape(-1, STEPS + 1, STEPS + 1)
    def cell_of(s, x, n):
        fx = np.clip((x - s.gx0) / s.cell, 0, s.no.shape[1] - 1.001); fn = np.clip((n - s.gn0) / s.cell, 0, s.no.shape[0] - 1.001); i, j = fx.astype(int), fn.astype(int); return s.no[j, i], fx - i, fn - j
    def touches(s, x, n): return s.cell_of(np.asarray(x, float), np.asarray(n, float))[0] >= 0
    def over(s, z, x, n, flat):
        """The heights z at these places, but for the fine ones. flat: of the two triangles that are drawn for each step, not of the surface through its corners."""
        x, n = np.broadcast_arrays(np.asarray(x, float), np.asarray(n, float)); k, a, b = s.cell_of(x, n); on = k >= 0
        if not on.any(): return z
        z = np.array(np.broadcast_to(z, x.shape), float); k, a, b = k[on], a[on] * STEPS, b[on] * STEPS; i, j = np.minimum(a.astype(int), STEPS - 1), np.minimum(b.astype(int), STEPS - 1); a, b = a - i, b - j; p, q, r, t = s.Z[k, j, i], s.Z[k, j, i + 1], s.Z[k, j + 1, i], s.Z[k, j + 1, i + 1]
        z[on] = np.where(a + b < 1, p + (q - p) * a + (r - p) * b, t + (r - t) * (1 - a) + (q - t) * (1 - b)) if flat else (p * (1 - a) + q * a) * (1 - b) + (r * (1 - a) + t * a) * b; return z if z.ndim else z[()]
    def cells(s, cells):
        """These squares of the terrain, with every fine one cut into its steps."""
        b = shapely.bounds(cells); on = s.touches((b[:, 0] + b[:, 2]) / 2, (b[:, 1] + b[:, 3]) / 2)
        if not on.any(): return cells
        i, j = (v.ravel() for v in np.meshgrid(np.arange(STEPS), np.arange(STEPS))); h = s.cell / STEPS; x, n = b[on, 0, None] + i * h, b[on, 1, None] + j * h; return np.concatenate([cells[~on], shapely.box(x, n, x + h, n + h).ravel()])

def coarse(H, x, n, gx0, gn0, cell):
    fx, fn = (x - gx0) / cell, (n - gn0) / cell; i, j = np.minimum(fx.astype(int), H.shape[1] - 2), np.minimum(fn.astype(int), H.shape[0] - 2); a, b = fx - i, fn - j; p, q, r, s = H[j, i], H[j, i + 1], H[j + 1, i], H[j + 1, i + 1]
    return np.where(a + b < 1, p + (q - p) * a + (r - p) * b, s + (r - s) * (1 - a) + (q - s) * (1 - b))

def together(faces, near=48.):
    """Those that open in one wall."""
    left, out = list(faces), []
    while left:
        own = [left.pop(0)]; more = True
        while more: more = [f for f in left if any(np.hypot(*(f['at'] - g['at'])) < near and f['into'] @ g['into'] > .7 for g in own)]; own += more; left = [f for f in left if not any(f is g for g in more)]
        out.append(own)
    return out

def openings(own):
    """One wall's openings from left to right, as [from, to, how far in], along and across the way in; two that touch are one."""
    u = np.mean([f['into'] for f in own], 0); u /= np.hypot(*u); v = np.array([u[1], -u[0]]); c = np.mean([f['at'] for f in own], 0); got = []
    for t, f in sorted((((f['at'] - c) @ v, f) for f in own), key=lambda q: q[0]):
        d = float((f['at'] - c) @ u)
        if got and t - f['half'] < got[-1][1] + 1.5: got[-1] = [min(got[-1][0], t - f['half']), max(got[-1][1], t + f['half']), min(got[-1][2], d)]
        else: got.append([t - f['half'], t + f['half'], d])
    return c, u, v, got

def build(B, faces, height, crossed, made, coping, wing=6.):
    """The walls, on a Build: up to the ground behind them, with a parapet but where a street or a ramp runs over the top. crossed(points, heights): whether one does."""
    for own in together(faces):
        c, u, v, got = openings(own); path = [(got[0][0] - wing, got[0][2])] + [(t, d) for a, b, d in got for t in (a, b)] + [(got[-1][1] + wing, got[-1][2])]
        T = np.arange(path[0][0], path[-1][0] + .5, .5); D = np.interp(T, *zip(*[(t + 1e-6 * i, d) for i, (t, d) in enumerate(path)])); Q = c + T[:, None] * v + (D + LID)[:, None] * u; crest = uniform_filter1d(maximum_filter1d(height(Q[:, 0], Q[:, 1]), 9, mode='nearest'), 9, mode='nearest')  # its top does not follow every bump of the ground
        for (t0, d0), (t1, d1) in zip(path[:-1], path[1:]):
            if t1 - t0 < .05: continue
            t = np.linspace(t0, t1, max(2, int((t1 - t0) / 1.5) + 1)); d = np.interp(t, [t0, t1], [d0, d1]); p = c + t[:, None] * v + d[:, None] * u; q = p + u * LID; top = np.interp(t, T, crest)[:, None]; low = np.minimum(height(p[:, 0] - u[0] * 2, p[:, 1] - u[1] * 2)[:, None], top) - .8; over = crossed(p + u * 1.5, top[:, 0]); a, b = slice(None, -1), slice(1, None)
            hi = np.where(over[:, None], top - .1, top + .04); on = ~(over[a] | over[b]); j = lambda xy, z, k: np.hstack([xy, z])[k]; B.quads(j(p, low, a), j(p, low, b), j(p, hi, b), j(p, hi, a), made)
            if on.any():
                f = lambda xy, z, k: j(xy, z, k)[on]; w = p + u * .35; B.quads(f(p, hi, a), f(p, hi, b), f(q, hi, b), f(q, hi, a), coping)
                B.quads(f(p, hi, a), f(p, hi, b), f(p, hi + .9, b), f(p, hi + .9, a), made); B.quads(f(p, hi + .9, a), f(p, hi + .9, b), f(w, hi + .9, b), f(w, hi + .9, a), coping); B.quads(f(w, hi, a), f(w, hi, b), f(w, hi + .9, b), f(w, hi + .9, a), made)
        for a, b, d in got:
            p = np.array([c + t * v + (d - .12) * u for t in (a, b)]); o = c + np.linspace(a + 1.5, b - 1.5, 9)[:, None] * v + (d - 1.5) * u; z = height(o[:, 0], o[:, 1]); floor = float(np.median(z)); h = min(HIGH, float(np.interp([a, (a + b) / 2, b], T, crest).min()) - floor - .9)
            if h > 2: B.quads([[*p[0], z.min() - .3]], [[*p[1], z.min() - .3]], [[*p[1], floor + h]], [[*p[0], floor + h]], DARK, 4)
    return B
