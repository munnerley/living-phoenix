"""Bridges, interchanges, stations, streets and rocks from models, set on the city's own ground, roads and tracks.

  infrastructure.py <folder of .glb files>    packs each model named in cities/<CITY>/infrastructure.json into cities/<CITY>/infrastructure/<model>.npz

Unlike a famous building (landmarks.py), most of these are long, repeated or drawn in general terms, so the model is bent to the place and not the place to the
model. infrastructure.json holds eight lists, each entry with a "name":
  "bridges"       {"model", "line" [[lat, lon], ...] from its south or west end, "width" and "deck" (the model's own, in metres), "level" (the deck, if the survey cannot tell), "tall" (what stands above the deck is part of its height), "fall" (how steeply the road goes down beyond its ends, .04 if not said), "under" (how far up its piers reach, 1.4 below the deck if not said), "ground" (so many metres about its ends the ground is the survey's own)}
  "interchanges"  {"at", "r", "look" [band, concrete, wall] (the model's colours), "quiet" (no name of its own), "mark" (where its name goes, if not in the middle), "dark" (its freeway has no lamps), "on" (a freeway that is still on its bank where the circle ends is followed for so many metres more, until it is down), "old" (its street bridges are newer than the survey, which does not count for them), "ground" (so many metres about it the ground and the street bridges are the survey's own, as they are wherever there is a "look")}: every raised highway and ramp there takes its height from the laser survey, and is given piers, walls, banks, lamps and signs in the model's manner
  "corridors"     {"line" [[lat, lon], ...], "r"}: a freeway along which the land, and every bridge within r metres, is the survey's own, between its interchanges too
  "changed"       {"at", "r", "new"}: where the land was rebuilt after the survey, which has nothing to say there: the roads are as high as they are before and after, and the bridges so near ("new" metres, else r) are new too
  "mouths"        where a freeway or a ramp goes underground: see mouths.py
  "crossings"     street crossings, kerb by kerb: see crossings.py
  "guideways"     {"rail" (the name of the tracks), "box" [south, west, north, east]}: the same for a raised railway
  "places"        {"model", "at", "turn", "scale" [east, north, up]} and, where wanted,
                  "parts" (a pattern for the parts to take), "x" and "n" [from, to] (only what stands between), "skip" [[x, n, radius], ...] (not this), "over" (only what rises above this height), "origin" [x, n] (what stands at "at"),
                  "lift", "flat" (everything at one height), "sit" (its lowest point is its base), "levels" [[height in the model, height above the ground], ...], "rail" (the height of its tracks, which go to that of the real ones), "lay" (every corner follows the ground), "loose" (each stone stands on the ground where it falls; its own
                  scale), "steep" (only where the ground is), "stand" (on which part of its ground, from 0, the lowest, to 100), "deep" (how far its foot goes down), "along" [[lat, lon], ...] (repeated along a line), "beds" (what lies flat farther than this from such a line is its planting: it goes, and the bake draws what the photographs show), "lit" [colours], "tint" [colour, how much of it], "trees" ("palm" or "date palm": what those along it are, where no list says otherwise), "instead" (of the building there), "clear" (of trees), "plain" (rock: unlit at night), "quiet" (no name of its own), "z" (its base is so high above the sea, whatever the ground)
                  and for a dam "crest" [[lat, lon], ...] (its line, with the water on the left), "back" (so many metres below it the land is as low as it is at its foot), "holds" (how high the water behind it stands, above the sea), "ground" (so many metres about it the ground is the survey's own)
A model is in metres, x east, y up, z south. The heights of the decks go on to shapes.py, so that trains and buses cross on them.
Around all of these, where there is a laser survey: fit() bends the height grid to the surveyed roads, overs() sets every other bridge at its surveyed height, or high enough to clear the road beneath
if it was built since, a whole crossing of streets, or of ramps over a street, on one deck being one slab (plates, joined, fill), and meet() brings the streets that join a raised road down from it on a bank, so that no road ends above or below the next."""
import collections, json, math, os, pickle, re, sys
import numpy as np, shapely, shapely.ops
from scipy.ndimage import map_coordinates, median_filter
from scipy.spatial import cKDTree
from shapely.geometry import LineString, Point
from landmarks import MATT, SIGN, glb
import mouths

PLAIN = 4                        # ground and rock: no light of its own at night
Q = 16.                          # steps to a metre in the packed models
def ink(v): return tuple(round(255 * (c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4)) for c in (int(v[i:i + 2], 16) / 255 for i in (0, 2, 4)))  # the models' colours are linear
CONCRETE, WALL, PIER, CAP, STEEL, GREEN, RAIL, BANK, WHITE = map(ink, ('c7ae91', 'ded3bd', 'c7b9a3', 'd3c8b6', '86918a', '4a806d', '8b9394', 'c2b295', 'f3eee2'))

# ------------------------------------------------------------------ models
def pack(path):
    P, C, W, names = [], [], [], []
    for name, _, meshes in glb(path)[0]:
        for p, _, c, i in meshes: i = i.reshape(-1, 3).astype(int); P.append(np.stack([p[i][..., 0], -p[i][..., 2], p[i][..., 1]], -1)); C.append(c[i[:, 0], :3].astype('u1')); W.append(np.full(len(i), len(names), 'u1'))
        names.append(name)
    P, C, W = np.concatenate(P), np.concatenate(C), np.concatenate(W); v, back = np.unique(np.round(P.reshape(-1, 3) * Q).astype('i4'), axis=0, return_inverse=True); i = back.reshape(-1, 3)
    if np.abs(v).max() > 32767: raise SystemExit(f'{path}: wider than four kilometres')
    ok = (i[:, 0] != i[:, 1]) & (i[:, 1] != i[:, 2]) & (i[:, 0] != i[:, 2]); return dict(p=v.astype('i2'), i=i[ok].astype('u4'), c=C[ok], part=W[ok], names=np.array(names))

def finer(P, C, most, along=(1, 1, 0)):
    """The same triangles with none longer than this, so that they can be bent."""
    w = np.array(along, float)
    while len(P):
        e = np.linalg.norm((P - np.roll(P, -1, 1)) * w, axis=2); k = e.argmax(1); big = e.max(1) > most
        if not big.any(): break
        B, j = P[big], k[big]; r = np.arange(len(B)); a, b, c = B[r, j], B[r, (j + 1) % 3], B[r, (j + 2) % 3]; m = (a + b) / 2
        P = np.concatenate([P[~big], np.stack([a, m, c], 1), np.stack([m, b, c], 1)]); C = np.concatenate([C[~big], C[big], C[big]])
    return P, C

def stones(P):
    """Which stone each triangle belongs to."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    _, v = np.unique(np.round(P.reshape(-1, 3) * 8).astype(int), axis=0, return_inverse=True); v = v.reshape(-1, 3); n = v.max() + 1
    return connected_components(coo_matrix((np.ones(2 * len(v)), (np.concatenate([v[:, 0], v[:, 1]]), np.concatenate([v[:, 1], v[:, 2]]))), (n, n)), directed=False)[1][v[:, 0]]

class Piece:
    """Triangles in the city's frame (x east, n north, up), each with a colour and what it is made of."""
    def __init__(s, name, P, C, made=MATT): s.name = name; s.P = np.asarray(P, float).reshape(-1, 3, 3); s.C = np.column_stack([np.broadcast_to(np.asarray(C, 'u1'), (len(s.P), 3)), np.broadcast_to(np.asarray(made, 'u1'), len(s.P))])
    def foot(s, over=.5):
        T = s.P[..., :2]; g = shapely.polygons(shapely.linearrings(T)); return shapely.union_all(g[shapely.area(g) > .02].tolist(), grid_size=.05) if len(g) else Point(0, 0)

class Build:
    """Boxes, walls and beams, gathered."""
    def __init__(s): s.P, s.C, s.M = [], [], []
    def quads(s, a, b, c, d, col, made=MATT):
        a, b, c, d = (np.asarray(v, float).reshape(-1, 3) for v in (a, b, c, d)); s.P += [np.stack([a, b, c], 1), np.stack([a, c, d], 1)]; s.C.append(np.tile(col, (2 * len(a), 1))); s.M.append(np.full(2 * len(a), made))
    def beam(s, a, b, w, h, col, made=MATT):
        a, b = np.asarray(a, float), np.asarray(b, float); d = b - a; d /= np.linalg.norm(d); u = np.cross(d, [0, 0, 1.]) if abs(d[2]) < .9 else np.array([1., 0, 0]); u /= np.linalg.norm(u); v = np.cross(u, d); r = [u * i * w / 2 + v * j * h / 2 for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        for k in range(4): s.quads(a + r[k], a + r[(k + 1) % 4], b + r[(k + 1) % 4], b + r[k], col, made)
        s.quads(a + r[0], a + r[1], a + r[2], a + r[3], col, made); s.quads(b + r[0], b + r[1], b + r[2], b + r[3], col, made)
    def column(s, x, n, lo, hi, r, col, sides=8):
        t = np.arange(sides + 1) * 2 * math.pi / sides; c = np.column_stack([x + r * np.cos(t), n + r * np.sin(t)]); z = np.ones(sides)[:, None]; s.quads(np.hstack([c[:-1], z * lo]), np.hstack([c[1:], z * lo]), np.hstack([c[1:], z * hi]), np.hstack([c[:-1], z * hi]), col)
    def flare(s, x, n, lo, hi, r, R, col, sides=8):
        t = np.arange(sides + 1) * 2 * math.pi / sides; a, b = (np.column_stack([x + q * np.cos(t), n + q * np.sin(t), np.full(sides + 1, z)]) for q, z in ((r, lo), (R, hi))); s.quads(a[:-1], a[1:], b[1:], b[:-1], col)
    def piece(s, name): return Piece(name, np.concatenate(s.P), np.concatenate(s.C), np.concatenate(s.M)) if s.P else None

# ------------------------------------------------------------------ heights of decks
class Way:
    """One stretch of road or track, sampled every few metres. z is what is known of its height, NaN where nothing is."""
    def __init__(s, key, g, w, br, layer, cl, step=8.):
        s.key, s.g, s.w, s.br, s.layer, s.cl = key, g, w, br, layer, cl; s.s = np.linspace(0, g.length, max(3, int(math.ceil(g.length / step)) + 1)); s.p = shapely.get_coordinates(shapely.line_interpolate_point(g, s.s)); d = np.gradient(s.p, axis=0); s.d = d / np.hypot(*d.T)[:, None].clip(1e-6); s.side = np.column_stack([s.d[:, 1], -s.d[:, 0]]); s.raised = br; s.slab = None; s.hid = np.zeros(len(s.s), bool); s.gap = np.zeros(len(s.s), bool)

PARAPET = .9
def parapets(w, laser):
    """A deck by the walls along its two edges, which stand in the survey as two thin lines though the deck between them may have been left out of it. Beside them are trees, cars and other decks, so of all the heights seen at each step those are kept that make the longest smooth line from end to end."""
    side = np.arange(w.w / 2 - 1, w.w / 2 + 5.1, .5); off = np.r_[-side, side]; q = w.p[:, None] + w.side[:, None] * off[None, :, None]; top, low = laser.at(q[..., 0], q[..., 1]); seen = []
    for j in range(len(w.s)):
        k = np.flatnonzero(top[j] - low[j] > 2.5); v = np.sort(top[j][k]); left = np.sort(top[j][k][off[k] < 0]); g = np.split(v, np.flatnonzero(np.diff(v) > .3) + 1) if len(v) else []
        for c in g:
            n = len(c); l = np.count_nonzero((left >= c[0]) & (left <= c[-1])); seen.append((j, float(np.median(c)) - PARAPET, min(n, 8) / 8 + (.6 if 0 < l < n else 0)))
    z = np.full(len(w.s), np.nan)
    if not seen: return z
    J = np.array([v[0] for v in seen]); H = np.array([v[1] for v in seen]); gain = np.array([v[2] for v in seen]); best = gain.copy(); back = np.full(len(J), -1)
    for i in range(len(J)):
        a = np.flatnonzero((J[:i] < J[i]) & (J[:i] >= J[i] - 9)); d = (w.s[J[i]] - w.s[J[a]]) if len(a) else a; ok = np.abs(H[i] - H[a]) < .075 * d + .3 if len(a) else a.astype(bool); a, d = a[ok], d[ok] if len(a) else d
        if len(a):
            c = best[a] - .12 * (J[i] - J[a] - 1) - 4 * np.abs(H[i] - H[a]) / d; m = int(c.argmax())
            if c[m] > 0: best[i] += c[m]; back[i] = a[m]
    i = int(best.argmax()); n = 0
    while i >= 0: z[J[i]] = H[i]; n += 1; i = back[i]
    return z if n >= max(3, .2 * len(w.s)) else np.full(len(w.s), np.nan)

def read(ways, laser, height, hide=None, edges=False):
    """What the survey saw of each. Decks are only partly in it, so a deck is where something stands clear of the earth; not where a higher road crosses over, nor under a roof."""
    tree = shapely.STRtree([w.g for w in ways])
    for w in ways:
        q = w.p[:, None] + w.side[:, None] * (np.linspace(-.34, .34, 7) * w.w)[None, :, None]; top, low = laser.at(q[..., 0], q[..., 1])
        with np.errstate(all='ignore'):
            w.low = np.nanmedian(low, 1).astype(float); z = np.where(top - low > 2.5, top, np.nan); enough = np.isfinite(z).sum(1) >= 3; w.z = np.where(enough, np.nanmedian(z, 1), np.nan) if w.br else w.low.copy()
        w.ground = height(w.p[:, 0], w.p[:, 1])
        if edges and not w.br: w.z = np.where(np.isfinite(w.z), w.z, w.ground + .05)  # where there is no survey the land is all that is known, or the last of the slope before it would run on for ever
        if edges and not w.br:  # a bank ends at a bridge, and there the earth in the survey falls away beneath the road
            for e in (0, -1):
                if any(ways[k].br and ways[k].g.distance(Point(w.p[e])) < .8 for k in tree.query(Point(w.p[e]).buffer(1))): w.z[np.abs(w.s - w.s[e]) < min(18, w.g.length / 3)] = np.nan
        if not w.br: continue
        if edges: e = parapets(w, laser); w.z = e if np.isfinite(e).any() else np.full(len(e), np.nan)
        for k in tree.query(w.g, predicate='intersects'):
            o = ways[k]
            if o is w or not o.br or (o.layer, -o.cl) <= (w.layer, -w.cl): continue
            w.z[shapely.distance(o.g, shapely.points(w.p)) < o.w / 2 + 5] = np.nan
        if hide is not None: w.hid = shapely.intersects_xy(hide, w.p[:, 0], w.p[:, 1])
        if hide is not None: w.z[shapely.intersects_xy(hide, w.p[:, 0], w.p[:, 1])] = np.nan
    for w in ways if edges else []:  # a deck that the survey takes for the earth is not the bed of the road beneath it, but it is the bridge
        if w.br: continue
        for k in tree.query(w.g, predicate='intersects'):
            o = ways[k]
            if not o.br or o.layer <= w.layer: continue
            m = shapely.distance(o.g, shapely.points(w.p)) < o.w / 2 + 5; far = np.isfinite(w.z) & ~m & (shapely.distance(o.g, shapely.points(w.p)) < o.w / 2 + 60)
            if not (m & np.isfinite(w.z)).any() or far.sum() < 2: continue
            up = w.z - np.interp(w.s, w.s[far], w.z[far])
            if np.nanmax(up[m]) < 2.2: continue
            w.z[m] = np.nan
            if not np.isfinite(o.z).any(): o.z = np.where(shapely.distance(w.g, shapely.points(o.p)) < w.w / 2 + 25, o.low, np.nan)
    for w in ways if edges else []:  # a bridge may be longer than the map has it: earth too far below the road before and after it is not the road's
        if w.br: continue
        for e in (0, -1):
            t = np.abs(w.s - w.s[e]); T, Z = [t], [w.z]
            for k in tree.query(Point(w.p[e]).buffer(1)):
                o = ways[k]
                for f in (0, -1):
                    if o.br and np.hypot(*(o.p[f] - w.p[e])) < .05: T.append(-np.abs(o.s - o.s[f])); Z.append(o.z)
            if len(T) == 1: continue
            T, Z = np.concatenate(T), np.concatenate(Z); ok = np.isfinite(Z) & (T > -120)
            for i in np.flatnonzero((t < 150) & np.isfinite(w.z)):
                if (Z[ok] - w.z[i] > .09 * np.abs(T[ok] - t[i]) + 1.5).sum() > 2: w.z[i] = np.nan

def settle(ways, firm=.02, reach=.8, level=0., over=(), wide0=6., trust=.6):
    """One smooth height for every way, together: near what was measured, level across every join, and on the ground where a way meets one that lies on it; ways on two levels meet only at a point they share, since a road may be cut in two just beneath a deck. Readings off the deck (a lorry, a sign, the road beneath) lose their say.
    over: (upper way, where along it, lower way, where, by how much) for decks that have to pass clear of what is beneath them; with no lower way, the height of a street there."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.linalg import spsolve
    at = np.cumsum([0] + [len(w.s) for w in ways]); n = at[-1]; rows, cols, vals, rhs = [], [], [], []; m = 0
    def eq(c, v, b, sigma):
        nonlocal m
        rows.extend([m] * len(c)); cols.extend(c); vals.extend(np.asarray(v, float) / sigma); rhs.append(b / sigma); m += 1
    tree = shapely.STRtree([w.g for w in ways])
    for k, w in enumerate(ways):
        for j in range(1, len(w.s) - 1): eq([at[k] + j - 1, at[k] + j, at[k] + j + 1], [1, -2, 1], 0, firm * ((w.s[1] / 8) ** 2 + .05))
        for e, inner in ((0, 1), (len(w.s) - 1, len(w.s) - 2)):
            p = Point(w.p[e]); met = [int(o) for o in tree.query(p.buffer(reach + .2)) if o != k and ways[o].g.distance(p) < reach and (ways[o].layer == w.layer or np.hypot(*(np.asarray(ways[o].g.coords)[:, :2] - w.p[e]).T).min() < .05)]; up = [o for o in met if ways[o].raised]
            if not w.raised: continue
            if not up and (met or not w.br): eq([at[k] + e], [1], w.ground[e] + .05, .03)  # a deck that ends in the air, or runs on out of the area, is left alone
            if not met and w.br: eq([at[k] + e, at[k] + inner], [1, -1], 0, .04)
            for o in up:
                v = ways[o]; s = v.g.project(p); j = min(int(np.searchsorted(v.s, s, 'right')) - 1, len(v.s) - 2); t = (s - v.s[j]) / (v.s[j + 1] - v.s[j]); eq([at[k] + e, at[o] + j, at[o] + j + 1], [1, -(1 - t), -t], 0, .01)
                f = 0 if s < reach else len(v.s) - 1 if s > v.g.length - reach else None
                if f is not None:
                    g = 1 if f == 0 else f - 1; a, b = w.p[inner] - w.p[e], v.p[g] - v.p[f]
                    if a @ b < -.85 * np.hypot(*a) * np.hypot(*b): r = np.hypot(*a) / np.hypot(*b); eq([at[k] + inner, at[k] + e, at[o] + g, at[o] + f], [1, -1, r, -r], 0, .06)
        if level and w.raised:  # the two tracks of a pair keep level with each other
            for j in range(0, len(w.s), 2):
                p = Point(w.p[j]); best = min(((ways[o].g.distance(p), int(o)) for o in tree.query(p.buffer(level)) if o != k and ways[o].raised), default=None)
                if best is None or best[0] < 1.5 or best[0] > level: continue
                v = ways[best[1]]; q = v.g.project(p); i = min(int(np.searchsorted(v.s, q, 'right')) - 1, len(v.s) - 2); t = (q - v.s[i]) / (v.s[i + 1] - v.s[i])
                if .5 < q < v.g.length - .5 and abs(w.d[j] @ v.d[i]) > .9: eq([at[k] + j, at[best[1]] + i, at[best[1]] + i + 1], [1, -(1 - t), -t], 0, .15)
    for a, sa, b, sb, gap in over:
        if b is None: i = min(max(int(np.searchsorted(ways[a].s, sa, 'right')) - 1, 0), len(ways[a].s) - 2); t = (sa - ways[a].s[i]) / (ways[a].s[i + 1] - ways[a].s[i]); eq([at[a] + i, at[a] + i + 1], [1 - t, t], sb + gap, .03); continue
        i, j = (min(max(int(np.searchsorted(ways[k].s, v, 'right')) - 1, 0), len(ways[k].s) - 2) for k, v in ((a, sa), (b, sb))); t, u = (sa - ways[a].s[i]) / (ways[a].s[i + 1] - ways[a].s[i]), (sb - ways[b].s[j]) / (ways[b].s[j + 1] - ways[b].s[j]); eq([at[a] + i, at[a] + i + 1, at[b] + j, at[b] + j + 1], [1 - t, t, -(1 - u), -u], gap, .03)
    A0 = coo_matrix((vals, (rows, cols)), (m, n)).tocsr(); b0 = np.array(rhs); base = A0.T @ A0; bb = A0.T @ b0
    z = np.concatenate([w.z if w.raised else w.ground + .05 for w in ways]); known = np.isfinite(z); fixed = np.concatenate([np.full(len(w.s), not w.raised) for w in ways]); sigma = np.concatenate([np.full(len(w.s), trust if w.br else .35) for w in ways]); g = np.concatenate([w.ground for w in ways])
    x = np.where(known, z, g); say = np.where(known, 1., 0.)
    for turn in range(14):
        W = np.where(fixed, 1e6, say / sigma ** 2) + 1e-7; x = spsolve((base + coo_matrix((W, (range(n), range(n))), (n, n)).tocsr()).tocsc(), bb + W * np.where(known, z, x))
        r = np.where(known, z - x, 0.); wide = max(wide0 * .7 ** turn, 1.2); say = np.where(known, np.where(np.abs(r) < wide, (1 - (r / wide) ** 2) ** 2, 0.), 0.)
    for k, w in enumerate(ways): w.deck = np.maximum(x[at[k]:at[k + 1]], w.ground + (.35 if w.br else .06))

def roomy(ways, over, turns=6):
    """Settle them with at least the room asked for beneath each deck. A demand is met exactly, so one that would hold a deck down, which has to climb over the next road, is left out."""
    now = over
    for _ in range(turns):
        settle(ways, over=now, wide0=20., trust=.45); at = lambda k, v: float(np.interp(v, ways[k].s, ways[k].deck))
        was, now = now, [o for o in over if at(o[0], o[1]) - (o[3] if o[2] is None else at(o[2], o[3])) < o[4] + .02]
        if now == was: break
def unknown(ways, w, far=110.):
    """Forget what was measured of the roads that lead up to a bridge, so far from it, through as many pieces as that takes."""
    go, done = [(w.p[e], far) for e in (0, -1)], {id(w)}
    while go:
        p, left = go.pop()
        for v in ways:
            if v.br or id(v) in done: continue
            for e in (0, -1):
                if np.hypot(*(v.p[e] - p)) < .05:
                    done.add(id(v)); v.z[np.abs(v.s - v.s[e]) < left] = np.nan
                    if v.g.length < left: go.append((v.p[-1 - e], left - v.g.length))
                    break
def crossings(ways, least=5.2, gap=6.4):
    """Where one way passes over another with less room than a lorry needs, and the survey, being older than the bridge, has nothing to say about it."""
    tree = shapely.STRtree([w.g for w in ways]); out = []
    for a, w in enumerate(ways):
        if not w.br: continue
        for b in tree.query(w.g, predicate='intersects'):
            o = ways[b]
            if o.layer >= w.layer: continue
            for p in shapely.get_parts(w.g.intersection(o.g)):
                if p.geom_type != 'Point': continue
                sa, sb = w.g.project(p), o.g.project(p)
                low = np.interp(sb, o.s, o.deck)
                if min(sa, w.g.length - sa) < 3 or np.interp(sa, w.s, w.deck) - low >= least: continue
                seen = w.z[(np.abs(w.s - sa) < 45) & np.isfinite(w.z)]
                if len(seen) >= 3 and np.median(seen) - (np.nanmin(np.append(o.low[np.abs(o.s - sb) < 20], low))) > 4: continue  # the survey has this bridge
                out.append((a, sa, int(b), sb, gap))
    return out

# ------------------------------------------------------------------ what holds them up
def dress(ways, name, height, others, signs=False, rail=False, walls=True, look=None, streets=None):
    """Walls along both edges, a slab and piers under a bridge, a bank under what is raised on earth. look: the colours of the band along its edges, of its concrete and of its walls; streets: (tree, roads, decks, split) of all there are, so that a bank ends in a wall where one runs along its foot, and that no wall stands in the lanes of one that lies beside it at about its height."""
    band, CONCRETE_, CAP_ = map(ink, look) if look else (None, CONCRETE, CAP)
    B = Build(); tree = shapely.STRtree([w.g for w in others]) if others else None; half = [w.w / 2 for w in others]
    def beside(w, xy, z, near):  # points that lie on some other road at much the same height
        hit = np.zeros(len(xy), bool)
        if tree is None: return hit
        a, b = tree.query(shapely.points(xy), predicate='dwithin', distance=14)
        for i, o in zip(a, b):
            v = others[o]
            if v is w or v.key == w.key: continue
            p = Point(xy[i]); d = v.g.distance(p)
            if d < half[o] + near and abs(np.interp(v.g.project(p), v.s, v.deck) - z[i]) < 2.6: hit[i] = True
        return hit
    def under(w, xy, z):  # another road runs here, lower down
        if tree is None: return False
        p = Point(xy); return any(others[o].key != w.key and others[o].g.distance(p) < half[o] + 1.9 and np.interp(others[o].g.project(p), others[o].s, others[o].deck) < z - 3 for o in tree.query(p.buffer(16)))
    decks = {v.key: v for v in others}
    def room(w, E, out, want):  # how far a bank may reach before it comes to a lower road
        rise = w.deck - w.ground; i = np.flatnonzero(rise > 1)
        if streets is None or not len(i): return want
        ray = shapely.linestrings(np.stack([E[i], E[i] + out[i] * want[i][:, None]], 1)); a, b = streets[0].query(ray, predicate='dwithin', distance=13); want = want.copy()
        for j, k in zip(a, b):
            r, v = streets[1][k], decks.get(('r', int(k)))
            if r[3] or r[1] > 7 or w.key == ('r', int(k)) or shapely.distance(ray[j], r[0]) > r[2] / 2 + .8: continue
            p = Point(E[i[j]]); q = r[0].interpolate(r[0].project(p)); h = np.interp(v.g.project(q), v.s, v.deck) if v is not None else float(height(q.x, q.y))
            if h < w.deck[i[j]] - 1.2: want[i[j]] = min(want[i[j]], max(q.distance(p) - r[2] / 2 - .8, .4))
        return want
    def level(w, xy, z, most=1.2):  # points in the lanes of a road that is on the ground there, and about as high
        hit = np.zeros(len(xy), bool)
        if streets is None: return hit
        a, b = streets[0].query(shapely.points(xy), predicate='dwithin', distance=14)
        for k in np.unique(b):
            key, r = ('r', int(k)), streets[1][k]
            if r[1] > 7 or key == w.key or int(k) in getattr(w, 'of', ()): continue
            i = a[b == k]; p = shapely.points(xy[i]); t = shapely.line_locate_point(r[0], p); m = (shapely.distance(r[0], p) < r[2] / 2) & (t > 0) & (t < r[0].length)
            if key in streets[2]: c, d = streets[3].get(key, (0, r[0].length)); m &= (t < c) | (t > d)  # what of it is raised is among the others
            i, t = i[m], t[m]
            if len(i): c = shapely.get_coordinates(shapely.line_interpolate_point(r[0], t)); hit[i[np.abs(height(c[:, 0], c[:, 1]) + .05 - z[i]) < most]] = True
        return hit
    def piers(w, a, b, drop=1.3):
        """What stands under a deck from a to b along it."""
        n = max(1, int(round((b - a) / (30. if rail else 36.))))
        for t in a + (np.arange(n) + .5) / n * (b - a):
            for shift in (0, 5, -5, 10, -10, 15, -15):
                s = t + shift
                if not a + 1 < s < b - 1: continue
                h = float(np.interp(s, w.s, w.deck)); q = shapely.get_coordinates(w.g.interpolate(s))[0]; gz = float(height(q[0], q[1]))
                if h - gz < 2.6 or w.hid[min(int(np.searchsorted(w.s, s)), len(w.s) - 1)]: break
                if under(w, q, h): continue
                j = min(int(np.searchsorted(w.s, s)), len(w.s) - 1); u = w.side[j]; wide = w.w * (.42 if rail else .4); posts = [0] if w.w < 15 else [-.27 * w.w, .27 * w.w]
                head = min(2.6, (h - gz) * .35) if look else 0
                for o in posts:
                    B.column(*(q + u * o), gz - 1.5, h - drop - .9 - head, (.95 if rail else 1.25), PIER if not look else CONCRETE_)
                    if head: B.flare(*(q + u * o), h - drop - .9 - head, h - drop - .9, 1.25, 2.3, CONCRETE_)
                B.beam([*(q - u * wide), h - drop - .5], [*(q + u * wide), h - drop - .5], 2., 1.05, CAP); break
    signed = []
    for w in ways:
        if not w.raised or (w.g.length < 6 and not rail and walls): continue
        z = w.deck[:, None]; hw = w.w / 2 + (0 if rail else .45); L, R = w.p - w.side * hw, w.p + w.side * hw; wall, tall = (.3, .85) if rail else (.42, .9); drop = 1.3 if w.br else .3
        foot = []
        for E, sg in ((L, -1), (R, 1)):
            free = ~beside(w, E + w.side * sg * .3, w.deck, .5) & (True if w.slab is None else ~shapely.contains_xy(w.slab, *E.T)); ok = free[:-1] & free[1:] & ~w.hid[1:] & ~w.hid[:-1]; by = level(w, E, w.deck); bar = ok & ~by[:-1] & ~by[1:]; I, O = E - w.side * sg * wall / 2, E + w.side * sg * wall / 2; lo, hi = z - .1, z + tall; f = lambda q, h, j: np.hstack([q, h])[j][ok]; a, b = slice(None, -1), slice(1, None)
            if walls:
                for ok, hi in ((bar, hi), (ok & ~bar, None)):  # beside such lanes only the side of the deck, up to the lanes on it
                    if not ok.any(): continue
                    if hi is None: hi = z - .1; O = E
                    else: B.quads(f(I, lo, a), f(I, lo, b), f(I, hi, b), f(I, hi, a), WALL); B.quads(f(I, hi, a), f(I, hi, b), f(O, hi, b), f(O, hi, a), CAP_)
                    for u, v, col in ([(z - drop, z - 1.05, CONCRETE_), (z - 1.05, z - .2, band), (z - .2, hi, CONCRETE_)] if band and w.br else [(z - drop, hi, CONCRETE_)]): B.quads(f(O, u, a), f(O, u, b), f(O, v, b), f(O, v, a), col)
                ok = free[:-1] & free[1:] & ~w.hid[1:] & ~w.hid[:-1]
            if not w.br:
                shut = ~(w.gap[:-1] | w.gap[1:]) & ok; f = lambda q, h, j: np.hstack([q, h])[j][shut]
                rise = np.maximum(w.deck - w.ground, 0); reach = np.where(by, .1, room(w, E, w.side * sg, rise * 1.6 + .4)); F = E + w.side * sg * reach[:, None]; under_ = height(F[:, 0], F[:, 1])[:, None] - .4; steep = (reach < rise * .8) & (rise > 1); steep = steep[:-1] | steep[1:]; foot.append((np.where(free[:, None], F, E), under_)); both = shut
                for shut, *made in ((both & ~steep, BANK, PLAIN), (both & steep, CONCRETE_)): B.quads(f(E, z - .15, a), f(E, z - .15, b), f(F, under_, b), f(F, under_, a), *made)
        if not w.br:
            for e in (0, -1):  # the end of a bank, beneath the first of a bridge, but not that of a path in the lanes of a road
                if w.cl > 7 and (level(w, w.p[[e]], w.deck[[e]])[0] or any(v.cl <= 7 and v.g.distance(Point(w.p[e])) < v.w / 2 and abs(np.interp(v.g.project(Point(w.p[e])), v.s, v.deck) - w.deck[e]) < 1.5 for v in (others[o] for o in tree.query(Point(w.p[e]).buffer(13))))): continue
                if w.deck[e] - w.ground[e] > 1 and any(v.br and v.key != w.key and min(np.hypot(*(v.p[i] - w.p[e])) for i in (0, -1)) < .8 for v in (others[o] for o in tree.query(Point(w.p[e]).buffer(1))) ): (FL, hl), (FR, hr) = foot; B.quads([[*FL[e], *hl[e]]], [[*FR[e], *hr[e]]], [[*R[e], z[e, 0] - .15]], [[*L[e], z[e, 0] - .15]], CONCRETE_)
            if w.gap.any():  # a slab over the street, and a wall at each side of it
                m = w.gap[:-1] | w.gap[1:]; B.quads(np.hstack([L, z - 1.])[:-1][m], np.hstack([R, z - 1.])[:-1][m], np.hstack([R, z - 1.])[1:][m], np.hstack([L, z - 1.])[1:][m], CONCRETE)
                for E in (L, R): B.quads(np.hstack([E, z - 1.])[:-1][m], np.hstack([E, z - 1.])[1:][m], np.hstack([E, z])[1:][m], np.hstack([E, z])[:-1][m], CONCRETE)
                reach = (np.maximum(w.deck - w.ground, 0) * 1.6 + .4)[:, None]; FL, FR = L - w.side * reach, R + w.side * reach; hl, hr = (height(F[:, 0], F[:, 1])[:, None] - .4 for F in (FL, FR)); e = np.flatnonzero(np.diff(np.r_[False, m, False].astype(int))); e = e[(e > 0) & (e < len(w.s) - 1)]
                B.quads(np.hstack([FL, hl])[e], np.hstack([FR, hr])[e], np.hstack([R, z])[e], np.hstack([L, z])[e], CONCRETE)
                e = np.flatnonzero(np.diff(np.r_[False, m, False].astype(int)))
                for a, b in zip(w.s[e[::2]], w.s[e[1::2]]):
                    if b - a > 30 and w.cl <= 1: piers(w, a, b, 1.)  # more than a street passes beneath
            continue
        lo = z - drop; see = ~(w.hid[1:] & w.hid[:-1]); strip = lambda l, r, h, col: B.quads(np.hstack([l, h])[:-1][see], np.hstack([r, h])[:-1][see], np.hstack([r, h])[1:][see], np.hstack([l, h])[1:][see], col); strip(L, R, lo, CONCRETE)
        if rail:
            strip(L, R, z - .02, CAP)
            for o in (-.8, .8): q = w.p + w.side * o; strip(q - w.side * .3, q + w.side * .3, z + .13, RAIL)
        piers(w, 0, w.g.length)
        if signs and w.w > 12 and w.g.length > 150:
            q = shapely.get_coordinates(w.g.interpolate(.5, normalized=True))[0]; h = float(np.interp(w.g.length / 2, w.s, w.deck)); j = len(w.s) // 2; u = w.side[j]; e = w.w / 2 + .5
            if all(np.hypot(*(q - o)) > 260 for o in signed):
                signed.append(q); a, b = q - u * e, q + u * e
                for p in (a, b): B.beam([*p, h], [*p, h + 7.8], .36, .36, STEEL)
                B.beam([*a, h + 7.4], [*b, h + 7.4], .6, .7, STEEL)
                for f in (.27, .73):
                    c = a + (b - a) * f; B.beam([*(c - u * w.w * .19), h + 7.4], [*(c + u * w.w * .19), h + 7.4], .8, 3., GREEN, SIGN)
                    if look:  # two lines of lettering and an arrow, as far as one can read them
                        for up, l, r in ((8.15, .15, .15), (7.35, .15, .05), (6.5, .02, .02)): B.beam([*(c - u * w.w * l), h + up], [*(c + u * w.w * r), h + up], 1.1, .42, WHITE, SIGN)
    return B.piece(name)

def lamps(ways, height, streets, name=''):
    """A row of lamps along the right of every road here, where no other road of theirs is in the way and nothing passes over. streets: (tree, roads, decks, split) of all there are: one that would stand in the lanes of any goes a little further on, or across."""
    B = Build(); tree = shapely.STRtree([w.g for w in ways]); rd, roads, decks, split = streets
    def lanes(w, p, z):  # some road that is not among these, or one that passes over
        for k in rd.query(p, predicate='dwithin', distance=14):
            key, r = ('r', int(k)), roads[k]
            if key == w.key or r[1] > 7 or r[0].distance(p) > r[2] / 2 + .3: continue
            d = decks.get(key); t = r[0].project(p) - split.get(key, (0,))[0]
            if -2.5 < (float(np.interp(t, d[0], d[2])) if d is not None and -.1 <= t <= d[0][-1] + .1 else float(height(p.x, p.y)) + .05) - z < 12: return True
        return False
    def spot(w, t, sg):
        q = shapely.get_coordinates(w.g.interpolate(t))[0]; j = min(int(np.searchsorted(w.s, t)), len(w.s) - 1); u = w.side[j] * sg; h = float(np.interp(t, w.s, w.deck)); e = q + u * (w.w / 2 + (.45 if w.raised else 1.6)); p = Point(e); z = h if w.raised else float(height(*e))
        return None if w.hid[j] or any(ways[o] is not w and ways[o].g.distance(p) < ways[o].w / 2 + .8 and -2.5 < np.interp(ways[o].g.project(p), ways[o].s, ways[o].deck) - z < 12 for o in tree.query(p.buffer(16))) else (e, u, p, z)
    for w in ways:
        for t in np.arange(34., w.g.length - 20, 96.):
            if (at := spot(w, t, 1)) is None: continue
            if lanes(w, *at[2:]): at = next((v for sg in (1, -1) for d in (0, 8, -8, 16, -16, 24, -24, 32, -32) if 2 < t + d < w.g.length - 2 and (v := spot(w, t + d, sg)) is not None and not lanes(w, *v[2:])), None)
            if at is None: continue
            e, u, _, z = at; top = z + 9.6; i = e - u * 4.2; B.beam([*e, z - .3], [*e, top - .5], .2, .2, STEEL); B.beam([*e, top - .55], [*i, top], .14, .14, STEEL); B.beam([*(i + u * .6), top], [*(i - u * .6), top], .45, .16, WHITE, SIGN)
    return B.piece(name)

# ------------------------------------------------------------------ all of it
def surveyed(spec, fwd):
    """Where the ground is to be the survey's own: a point or a line, and how far about it."""
    here = lambda at: tuple(float(v) for v in fwd(at[1], at[0])); return [(LineString([here(v) for v in b['line']]), b['r']) for b in spec.get('corridors', [])] + [(Point(here(at)), r) for at, r in [(b['at'], b['r'] + 150) for b in spec.get('interchanges', []) if 'look' in b] + [(b['at'], b['ground']) for b in spec.get('interchanges', []) if 'ground' in b] + [(e, b['ground']) for b in spec.get('bridges', []) if 'ground' in b for e in (b['line'][0], b['line'][-1])] + [(b['at'], b['ground']) for b in spec.get('places', []) if 'ground' in b]]

class Since:
    """The survey, without the places that were rebuilt after it ("changed")."""
    def __init__(s, laser, spec, fwd): s.laser, s.gone = laser, [(*(float(v) for v in fwd(b['at'][1], b['at'][0])), b['r'], b.get('new', b['r'])) for b in spec.get('changed', [])]
    def at(s, x, n):
        top, low = s.laser.at(x, n)
        for a, b, r, _ in s.gone:
            if (m := np.hypot(np.asarray(x) - a, np.asarray(n) - b) < r).any(): top, low = np.where(m, np.nan, top), np.where(m, np.nan, low)
        return top, low
    def touches(s, g): return any(g.distance(Point(a, b)) < n for a, b, _, n in s.gone)

def ground(H, folder, fwd, laser, gx0, gn0, cell):
    """The heights of the terrain (rows from the south) with the ground about every interchange that has a "look" or a "ground", and the ends of every bridge with a "ground", as the survey has it: a freeway lies in a cutting, and a road climbs to a bridge on a bank, that a map of the whole region smooths away."""
    f = os.path.join(folder, 'infrastructure.json')
    if laser is None or not os.path.exists(f): return H
    H = H.copy(); o = np.stack(np.meshgrid(np.arange(-12, 13, 4.), np.arange(-12, 13, 4.)), -1).reshape(-1, 2)
    spec = json.load(open(f, encoding='utf8')); laser = Since(laser, spec, fwd)
    for g, r in surveyed(spec, fwd):
        c = shapely.get_coordinates(g); at = []
        for p, q in zip(c[:-1], c[1:]) if len(c) > 1 else [(c[0], c[0])]:  # the corners about each piece of it
            (a, b), (d, e) = np.minimum(p, q) - r, np.maximum(p, q) + r; i, j = np.meshgrid(np.arange(max(math.ceil((a - gx0) / cell), 0), min(int((d - gx0) / cell), H.shape[1] - 1) + 1), np.arange(max(math.ceil((b - gn0) / cell), 0), min(int((e - gn0) / cell), H.shape[0] - 1) + 1)); at.append((j * H.shape[1] + i).ravel())
        j, i = np.divmod(np.unique(np.concatenate(at)), H.shape[1]); far = shapely.distance(g, shapely.points(gx0 + i * cell, gn0 + j * cell)); i, j, far = i[far < r], j[far < r], far[far < r]
        off = np.full(len(i), np.nan)
        for k in np.array_split(np.arange(len(i)), len(i) // 20000 + 1):
            low = laser.at((gx0 + i[k] * cell)[:, None] + o[:, 0], (gn0 + j[k] * cell)[:, None] + o[:, 1])[1]; known = np.isfinite(low).sum(-1) > len(o) / 2; off[k] = np.where(known, np.nanmean(np.where(known[:, None], low, 0), -1) - H[j[k], i[k]], np.nan)
        bare = np.isnan(off)
        if bare.any() and not bare.all(): d, at = cKDTree(np.column_stack([i, j])[~bare]).query(np.column_stack([i, j])[bare]); off[bare] = off[~bare][at] * (1 - d * cell / 500).clip(0, 1)  # past the end of the survey what it is off by there fades away, so that no road has a step in it
        H[j, i] += np.nan_to_num(off) * np.clip((r - far) / 250, 0, 1)
    return H

def dams(folder, fwd):
    """[(crest, how far back, how high the water stands behind it)]"""
    f = os.path.join(folder, 'infrastructure.json'); return [(LineString([[float(v) for v in fwd(lon, lat)] for lat, lon in b['crest']]), b.get('back', 40.), b.get('holds')) for b in json.load(open(f, encoding='utf8')).get('places', []) if 'crest' in b] if os.path.exists(f) else []

def feet(H, dams, gx0, gn0, cell):
    """Behind the crest of a dam the land falls away within a few metres. A grid this coarse makes a slope of that, which comes up through the wall: beside the crest, on both sides, the ground is taken as low as it is "back" metres below it. What lies under the water is not seen."""
    was = H; H = H.copy()
    for g, back, _ in dams:
        a, b, c, d = g.buffer(back).bounds; i, j = (v.ravel() for v in np.meshgrid(np.arange(math.ceil((a - gx0) / cell), int((c - gx0) / cell) + 1), np.arange(math.ceil((b - gn0) / cell), int((d - gn0) / cell) + 1))); p = shapely.points(gx0 + i * cell, gn0 + j * cell); s = shapely.line_locate_point(g, p); k = (shapely.distance(g, p) < back - 1) & (s > 0) & (s < g.length); i, j, s = i[k], j[k], s[k]
        at = lambda s: shapely.get_coordinates(shapely.line_interpolate_point(g, s)); t = at(np.minimum(s + 1, g.length)) - at(np.maximum(s - 1, 0)); t /= np.hypot(*t.T)[:, None]; q = at(s) + np.column_stack([t[:, 1], -t[:, 0]]) * back; H[j, i] = np.minimum(H[j, i], map_coordinates(was, [(q[:, 1] - gn0) / cell, (q[:, 0] - gx0) / cell], order=1))
    return H

def beds(roads, laser, tree, some=None, step=8.):
    """The surface of these roads (numbers in the list) as the survey has it: points along each, which road, how far along it, and the height. Beneath a bridge, where the survey sees the bridge, it is taken from before and after, on the next piece of the same street too if this one ends there; NaN where nothing is known."""
    P, K, S = [], [], []; mine = [int(k) for k in some]; end = lambda k, e: (lambda c: (c[0], c[1] - c[0]) if e == 0 else (c[-1], c[-2] - c[-1]))(shapely.get_coordinates(roads[k][0])); on = {}
    for k in mine:
        for e in (0, 1):
            p, d = end(k, e); best = -.8
            for o in map(int, tree.query(Point(p).buffer(.1), predicate='intersects')):
                if o == k or roads[o][3] or roads[o][4] != roads[k][4] or roads[o][0].length < 4 or (roads[o][1] > 7) != (roads[k][1] > 7): continue
                for i in (0, 1):
                    q, v = end(o, i); c = float(d @ v / max(np.hypot(*d) * np.hypot(*v), 1e-9))
                    if np.hypot(*(q - p)) < .1 and c < best: best = c; on[k, e] = o, i
    for k in list(dict.fromkeys(mine + [o for o, _ in on.values()])):
        g = roads[k][0]; a = np.linspace(0, g.length, max(2, int(g.length / step) + 1)); P.append(shapely.get_coordinates(shapely.line_interpolate_point(g, a))); K.append(np.full(len(a), k)); S.append(a)
    if not P: return np.zeros((0, 2)), np.zeros(0, int), np.zeros(0), np.zeros(0)
    P, K, S = map(np.concatenate, (P, K, S)); o = np.stack(np.meshgrid((-2., 0, 2.), (-2., 0, 2.)), -1).reshape(-1, 2)
    with np.errstate(all='ignore'): Z = np.nanmedian(laser.at(P[:, None, 0] + o[:, 0], P[:, None, 1] + o[:, 1])[1], 1).astype(float)
    a, b = tree.query(shapely.points(P), predicate='dwithin', distance=32); up = np.array([bool(roads[k][3]) for k in b], bool); a, b = a[up], b[up]; under = {}
    for i, k in set(zip(K[a].tolist(), b.tolist())): under[i, k] = 16 if roads[i][1] <= 1 < roads[k][1] and roads[i][4] < roads[k][4] and shapely.crosses(roads[i][0], roads[k][0]) else 6
    Z[a[shapely.distance(shapely.points(P[a]), np.array([roads[k][0] for k in b], object)) < np.array([roads[k][2] / 2 + under[i, k] for i, k in zip(K[a].tolist(), b.tolist())])]] = np.nan
    cut = np.flatnonzero(np.diff(K)) + 1; part = {int(K[i]): (i, j) for i, j in zip(np.r_[0, cut], np.r_[cut, len(K)])}; seen = Z.copy()
    for k in mine:
        i, j = part[k]; z, a = Z[i:j], S[i:j]; ok = np.isfinite(z); A, V = [a[ok]], [z[ok]]
        for e in (0, 1):  # what is known of the piece beyond this end, as far along as if it were one with this
            if (k, e) in on: o, b = on[k, e]; u, v = part[o]; far = S[u:v] if b == 0 else S[v - 1] - S[u:v]; use = np.isfinite(seen[u:v]) & (far < 60) & (far > .1); A.append(-far[use] if e == 0 else a[-1] + far[use]); V.append(seen[u:v][use])
        A, V = np.concatenate(A), np.concatenate(V); go = np.argsort(A); A, V = A[go], V[go]
        if len(A) < 2: z[:] = np.nan; continue
        q = np.flatnonzero(~ok); n = np.searchsorted(A, a[q]); gap = A[n.clip(0, len(A) - 1)] - A[(n - 1).clip(0)]; near = (np.abs(a[q][:, None] - A[None]).min(1) < 45) | ((n > 0) & (n < len(A)) & (gap < 120)); z[q] = np.where(near, np.interp(a[q], A, V), np.nan)
        if j - i >= 5: known = np.isfinite(z); z[:] = np.where(known, median_filter(np.where(known, z, np.nanmedian(z)), 5, mode='nearest'), np.nan)
    own = np.isin(K, mine); return P[own], K[own], S[own], Z[own]

def fit(H, folder, fwd, laser, roads, gx0, gn0, cell, loose=.3):
    """The same ground, moved so that the streets on it lie as high as the survey has them. Its corners are 31 m apart, and where a ramp runs along the foot of a freeway's bank, or a street dips beneath a bridge, the mean of what is about each corner is metres off. A freeway on a bank, or above a street close by, has no say: it brings its own bank (dress)."""
    from scipy.sparse import coo_matrix, identity
    from scipy.sparse.linalg import spsolve
    f = os.path.join(folder, 'infrastructure.json')
    if laser is None or not os.path.exists(f): return H
    spec = json.load(open(f, encoding='utf8')); zone = surveyed(spec, fwd); laser = Since(laser, spec, fwd)
    if not zone: return H
    tree = shapely.STRtree([r[0] for r in roads]); near = sorted({int(k) for g, r in zone for k in tree.query(g, predicate='dwithin', distance=r)}); P, K, _, Z = beds(roads, laser, tree, [k for k in near if not roads[k][3] and roads[k][1] <= 7 and roads[k][0].length >= 4])
    o = np.array([(r * math.cos(t), r * math.sin(t)) for r in (15, 24, 33) for t in np.arange(8) * math.pi / 4])
    with np.errstate(all='ignore'): about = np.nanpercentile(laser.at(P[:, None, 0] + o[:, 0], P[:, None, 1] + o[:, 1])[1], 25, axis=1)
    say = np.zeros(len(P)); spots = shapely.STRtree(shapely.points(P))
    for g, r in zone: k = spots.query(g, predicate='dwithin', distance=r); say[k] = np.maximum(say[k], np.clip((r - shapely.distance(g, spots.geometries[k])) / 100, 0, 1))
    kind = np.array([roads[k][1] for k in K]); use = np.isfinite(Z) & (say > 0) & ~((kind <= 1) & (Z - about > 2))
    street = np.flatnonzero(np.isfinite(Z) & (kind > 1)); high = np.flatnonzero(use & (kind <= 1)); a, b = shapely.STRtree(shapely.points(P[street])).query(shapely.points(P[high]), predicate='dwithin', distance=45); low = np.full(len(high), np.inf); np.minimum.at(low, a, Z[street[b]]); use[high[Z[high] - low > 2]] = False; P, Z, say = P[use], Z[use], np.sqrt(say[use])
    fx, fn = (P[:, 0] - gx0) / cell, (P[:, 1] - gn0) / cell; i, j = fx.astype(int), fn.astype(int); a, b = fx - i, fn - j; gw = H.shape[1]; at, back = np.unique(np.stack([j * gw + i, j * gw + i + 1, (j + 1) * gw + i, (j + 1) * gw + i + 1], 1), return_inverse=True); back = back.reshape(-1, 4); part = np.stack([(1 - a) * (1 - b), a * (1 - b), (1 - a) * b, a * b], 1)
    was = H.flat[at].astype(float); lo, hi = was.copy(), was.copy(); mine = np.where(part > .02, Z[:, None], np.nan)
    for v, take, m in ((lo, np.fmin, 1), (hi, np.fmax, -1)): take.at(v, back.ravel(), mine.ravel())  # no corner goes beyond the roads about it and what it was
    held, d = np.zeros(len(at), bool), np.zeros(len(at))
    for _ in range(5):
        A = coo_matrix(((part * say[:, None]).ravel(), (np.repeat(np.arange(len(P)), 4), back.ravel())), (len(P), len(at))).tocsr(); r = (Z - (part * (was + np.where(held, d, 0))[back]).sum(1)) * say; free = np.flatnonzero(~held); B = A[:, free]; e = spsolve((B.T @ B + loose * identity(len(free))).tocsc(), B.T @ r); d[free] = e; c = np.clip(d, lo - .3 - was, hi + .3 - was); new = c != d; d = c
        if not new.any(): break
        held |= new
    H = H.copy(); H.flat[at] = was + d; mine = np.array([k for k in near if roads[k][1] <= 1 and not roads[k][3] and roads[k][0].length >= 4], int)
    if not len(mine): return H
    P, K, A, Z = beds(roads, laser, tree, mine); m = np.isfinite(Z) & np.isin(K, mine); P, K, A, Z = P[m], K[m], A[m], Z[m]; g = np.array([roads[k][0] for k in K], object); v = shapely.get_coordinates(shapely.line_interpolate_point(g, np.minimum(A + 1, shapely.length(g)))) - shapely.get_coordinates(shapely.line_interpolate_point(g, np.maximum(A - 1, 0))); v /= np.maximum(np.hypot(*v.T), 1e-6)[:, None]; w = np.array([roads[k][2] for k in K])
    q = np.concatenate([P + np.column_stack([-v[:, 1], v[:, 0]]) * (o * w)[:, None] for o in (-.5, -.25, 0, .25, .5)]); e = beds(roads, laser, tree, [k for k in near if not roads[k][3] and 1 < roads[k][1] <= 7 and roads[k][0].length >= 4]); m = np.isfinite(e[3])
    most = np.full(H.shape, np.inf); x, n = np.meshgrid(gx0 + np.arange(H.shape[1]) * cell, gn0 + np.arange(H.shape[0]) * cell)
    for b in spec.get('interchanges', []):
        if 'ground' in b: a, c = (float(v) for v in fwd(b['at'][1], b['at'][0])); most[np.hypot(x - a, n - c) < b['ground']] = 1.
    return cleared(H, q, np.tile(Z, 5), gx0, gn0, cell, (e[0][m], e[3][m]), most=most)

def corners(P, gx0, gn0, cell, shape):
    """The three corners of the triangle of ground that each point lies in, and how much each counts there."""
    tall, wide = shape; fx, fn = np.clip((P[:, 0] - gx0) / cell, 0, wide - 1.001), np.clip((P[:, 1] - gn0) / cell, 0, tall - 1.001); i, j = np.floor(fx).astype(int), np.floor(fn).astype(int); a, b = fx - i, fn - j; low = a + b < 1; at = j * wide + i
    return np.column_stack([np.where(low, at, at + wide + 1), at + 1, at + wide]), np.column_stack([np.where(low, 1 - a - b, a + b - 1), np.where(low, a, 1 - b), np.where(low, b, 1 - a)])
def drawn(H, P, gx0, gn0, cell): at, part = corners(P, gx0, gn0, cell, H.shape); return (H.flat[at] * part).sum(1)
def cleared(H, P, Z, gx0, gn0, cell, keep=None, rounds=80, least=.05, slack=.2, most=None):
    """The same ground, let down where it would lie over the lanes of a freeway: P are points across them and Z how high the lanes are. Between a freeway and the ramp that climbs beside it, its corners, 31 m apart, make a slope that begins on the outer lanes. The ramp brings its own bank; keep: points and heights of what lies on the ground itself, a street beside the freeway, which stays up wherever both can be had; slack: so much of it over the lanes does not show; most: at each corner, how far it may go down below the lanes that lie on it."""
    inside = lambda P: (P[:, 0] > gx0) & (P[:, 1] > gn0) & (P[:, 0] < gx0 + (H.shape[1] - 1) * cell) & (P[:, 1] < gn0 + (H.shape[0] - 1) * cell); m = inside(P); P, Z = P[m], Z[m]  # a freeway goes on past the edge of the map
    if keep is not None: m = inside(keep[0]); keep = keep[0][m], keep[1][m]
    at, part = corners(P, gx0, gn0, cell, H.shape); was = H.astype(float).ravel(); G = was.copy(); some = (part ** 2).sum(1); end = np.full(len(G), np.inf); np.minimum.at(end, at.ravel(), np.repeat(Z, 3)); end = np.where(np.isfinite(end), np.minimum(was, end - (np.inf if most is None else most.ravel())), was)
    if keep is not None: on, share = corners(keep[0], gx0, gn0, cell, H.shape); floor = np.minimum((was[on] * share).sum(1), keep[1]) - .1; all_ = (share ** 2).sum(1)
    for n in range(rounds):
        over = (G[at] * part).sum(1) - Z - slack; m = over > least
        if not m.any(): break
        down = np.zeros(len(G)); np.maximum.at(down, at[m].ravel(), (part[m] * (over[m] / some[m])[:, None]).ravel()); G = np.maximum(G - down, end)
        if keep is None or n > rounds * .7: continue
        short = floor - (G[on] * share).sum(1); m = short > least; up = np.zeros(len(G)); np.maximum.at(up, on[m].ravel(), (share[m] * (short[m] / all_[m])[:, None]).ravel()); G = np.minimum(was, G + up)
    return G.reshape(H.shape).astype(H.dtype)

def within(P, C, reach=511.):
    """Triangles, and halves of those that reach too far beyond the tile their middle lies in: a place is kept as its offset from the tile's own middle, up to 512 m."""
    while True:
        far = (np.abs(P[..., :2] - (np.floor(P[..., :2].mean(1) / 1000) * 1000 + 500)[:, None]) > reach).any((1, 2))
        if not far.any(): return P, C
        T, K, r = P[far], C[far], np.arange(far.sum()); i = np.linalg.norm(np.roll(T, -1, axis=1) - T, axis=2).argmax(1); a, b, c = (T[r, (i + j) % 3] for j in range(3)); m = (a + b) / 2  # across the longest side
        P = np.concatenate([P[~far], np.stack([a, m, c], 1), np.stack([m, b, c], 1)]); C = np.concatenate([C[~far], K, K])

def high_of(ways, P, soft):
    """How high it is at points on a deck that several roads share: as on the road that runs there; between them, or where they overlap, something between, the nearer counting more."""
    q = shapely.points(np.asarray(P, float)); D = np.array([(shapely.distance(w.g, q) - w.w / 2).clip(0) for w in ways]); Z = np.array([np.interp(shapely.line_locate_point(w.g, q), w.s, w.deck) for w in ways]); k = 1 / (D + soft) ** 3; return (Z * k).sum(0) / k.sum(0)


class Infrastructure:
    def __init__(s, folder, fwd, height, laser=None, roads=(), rails=(), roofs=None, faces=()):
        """roads: (line, class, width, bridge, layer) and rails: (line, bridge, passage under a roof, name, service), as the bake has them; roofs: outlines of large buildings."""
        s.fwd, s.height, s.folder, s.pieces, s.boxes, s.instead, s.clear, s.decks, s.kept, s.split, s.planted, s.beds, s.crossings, s.walled = fwd, height, folder, [], [], [], [], {}, {}, {}, [], [], [], {}  # walled: how wide the decks are that have a slab and walls here, so that the bake gives them none (0: as wide as it makes them)
        f = os.path.join(folder, 'infrastructure.json'); s.spec = json.load(open(f, encoding='utf8')) if os.path.exists(f) else {}
        s.on = bool(s.spec) and laser is not None; s.slabs, s.bare, s.lent, s.on_deck = [], [], [], set()  # lent: the names of the interchanges, and where they go; whole crossings on one deck; and, for the bake, where the asphalt of each is bare: (area, height, the streets whose traffic goes over it)
        if not s.on: return
        laser = Since(laser, s.spec, fwd); s.laser, s.roads, s.rails = laser, roads, rails; s.rd = shapely.STRtree([r[0] for r in roads]); s.rl = shapely.STRtree([r[0] for r in rails])
        if s.spec.get('bridges'): s.bridges(s.spec['bridges'])
        if s.spec.get('interchanges'): s.interchanges(s.spec['interchanges'])
        s.overs(); s.fill(); s.meet()
        if s.spec.get('interchanges'): s.furnish(s.spec['interchanges'])
        if faces: s.add(mouths.build(Build(), faces, height, s.topped({f['road'] for f in faces}), CONCRETE, CAP).piece(''))
        for b in s.spec.get('guideways', []): s.guideway(b, roofs)
        for b in s.spec.get('places', []): s.place(b)
        for b in s.spec.get('crossings', []):  # flat in the ground tiles, but for the signals and shelters
            from crossings import Crossing
            c = Crossing(b, fwd, roads, s.rd); s.crossings.append(c); z = float(height(c.x, c.n)); s.add(c.stand(s.lies), c.name, (c.x - 32, c.n - 32, c.x + 32, c.n + 32, z, z + 8)); s.clear.append(c.road.buffer(.8))
        s.tiles = collections.defaultdict(list)
        for p in s.pieces:
            P, C = within(p.P, p.C); t = np.floor(P[..., :2].mean(1) / 1000).astype(int)
            for a in np.unique(t, axis=0): k = (t == a).all(1); s.tiles[tuple(int(v) for v in a)].append((p.name, P[k], C[k]))
        drawn = {n for v in s.tiles.values() for n, _, _ in v}
        for name, at in s.lent:  # where nothing raised is an interchange's own, the bridge that is there goes by its name
            near = [q for w in [*s.over_, *getattr(s, 'ways', [])] if name not in drawn and w.br and w.g.distance(Point(*at)) < 60 for q in w.p]
            for q in sorted(near, key=lambda q: math.hypot(*(q - at))):
                if (t := tuple(int(v) for v in np.floor(q / 1000))) in s.tiles: s.tiles[t].append((name, np.zeros((0, 3, 3)), np.zeros((0, 4), 'u1'))); break
        s.cuts = [type('Cut', (), {'solid': g}) for g in s.instead]; s.open = shapely.STRtree(s.clear) if s.clear else None
    def line(s, L): return LineString([[float(v) for v in s.fwd(lon, lat)] for lat, lon in L])
    def model(s, name):
        if name not in s.kept: d = np.load(os.path.join(s.folder, 'infrastructure', name + '.npz')); s.kept[name] = (d['p'][d['i']] / Q, d['c'], d['part'], [str(v) for v in d['names']])
        return s.kept[name]
    def lies(s, x, n):
        """The ground as it is drawn, in triangles; height() is smooth between the same corners and up to a metre off."""
        x, n = np.asarray(x, float), np.asarray(n, float); C = 1000 / 32; i, j = np.floor(x / C) * C, np.floor(n / C) * C; u, v = (x - i) / C, (n - j) / C; h = s.height; a, b, c, d = h(i, j), h(i + C, j), h(i + C, j + C), h(i, j + C)
        return np.where(u + v < 1, a + (b - a) * u + (d - a) * v, c + (d - c) * (1 - u) + (b - c) * (1 - v))
    def add(s, piece, name=None, box=None):
        if piece is None: return
        s.pieces.append(piece)
        if name: g = box or (*piece.P[..., :2].min((0, 1)), *piece.P[..., :2].max((0, 1)), piece.P[..., 2].min(), piece.P[..., 2].max()); s.boxes.append((*(float(v) for v in g), name))

    def bridges(s, list_):
        """The decks of all of them together, with the banks of the roads and tracks that lead up to their ends."""
        lines = [s.line(b['line']) for b in list_]; near = [L.buffer(b['width'] / 2 + 5, cap_style='flat') for L, b in zip(lines, list_)]; W = [Way('it', L, b['width'], True, 9, 0, 6.) for L, b in zip(lines, list_)]; on = {}
        for tag, tree, arr, br in (('r', s.rd, s.roads, 3), ('t', s.rl, s.rails, 1)):
            for i, a in enumerate(near):
                for k in tree.query(a, predicate='intersects'):
                    if arr[k][br] and arr[k][0].intersection(a).length > .5 * arr[k][0].length: on[(tag, int(k))] = i
        read(W, s.laser, s.height)
        for w, b in zip(W, list_):
            if 'level' in b: w.z[:] = np.nan; w.z[(w.s > .16 * w.g.length) & (w.s < .84 * w.g.length)] = b['level']
            for r in s.rd.query(w.g.buffer(20), predicate='intersects'):  # not the freeway that passes over its end
                o = s.roads[r]
                if o[1] <= 1 and o[3]: w.z[shapely.distance(o[0], shapely.points(w.p)) < o[2] / 2 + 6] = np.nan
        settle(W); lead = {}
        for w, b in zip(W, list_):  # near its ends the earth comes up beneath a deck, which then does not stand clear of it: there it is as high as the road that the survey sees running on to it
            for e in (0, -1) if 'ground' in b else ():
                q = w.p[:, None] + w.side[:, None] * (np.linspace(-.3, .3, 9) * w.w)[None, :, None]; low = np.nanmedian(s.laser.at(q[..., 0], q[..., 1])[1], 1)[::1 if e == 0 else -1]; t = np.abs(w.s - w.s[e])[::1 if e == 0 else -1]; n = 1
                while n < len(low) and abs(low[n] - low[n - 1]) < .07 * (t[n] - t[n - 1]) + .15: n += 1
                deck = w.deck[::1 if e == 0 else -1]; off = low[n - 1] - deck[n - 1]; u = ((t - t[n - 1]) / max(45., abs(off) * 32)).clip(0, 1); new = np.where(t <= t[n - 1], low, deck + off * (1 - u * u * (3 - 2 * u))); w.deck[:] = new[::1 if e == 0 else -1]
        for i, (w, b) in enumerate(zip(W, list_)):  # down to the ground again beyond its ends, on a bank
            tag, tree, arr, br, fall = ('t', s.rl, s.rails, 1, .02) if any(t == 't' for (t, _), j in on.items() if j == i) else ('r', s.rd, s.roads, 3, b.get('fall', .04)); kind = {arr[k][1] for (t, k), j in on.items() if j == i} if tag == 'r' else None
            go = [(Point(w.p[e]), float(w.deck[e]), 5.) for e in (0, -1)]
            while go:
                p, h, reach = go.pop()
                for k in tree.query(p.buffer(reach), predicate='intersects'):
                    r = arr[k]; key = (tag, int(k))
                    if key in on or key in lead or (kind is not None and r[1] not in kind) or r[0].length < 2 or (tag == 'r' and r[1] <= 1): continue
                    v = Way(key, r[0], r[2] if tag == 'r' else 4., bool(r[br]), 0, 0); v.raised = True; v.ground = s.height(v.p[:, 0], v.p[:, 1]); s0 = r[0].project(p); d = np.abs(v.s - s0); line = h - (min(fall, .015) if v.br else fall) * d  # a bridge goes on nearly level
                    if 'ground' in b and not v.br:
                        _, _, a, z = beds(arr, s.laser, tree, [int(k)]); z = np.interp(v.s, a, z); off = h - float(np.interp(s0, v.s, z)); line = np.where(np.isfinite(z), z + np.sign(off) * np.maximum(abs(off) - fall * d, 0), line) if np.isfinite(off) else line
                    v.deck = np.maximum(v.ground + .06, line); lead[key] = v
                    for e in (0, -1):
                        if abs(v.s[e] - s0) > 3 and v.deck[e] > v.ground[e] + .3: go.append((Point(v.p[e]), float(v.deck[e]), .8))
        lead = [s.raised_part(v) for v in lead.values() if float(np.max(v.deck - v.ground)) > .3]
        for v in lead:
            s.decks[v.key] = [v.s, v.p, v.deck]
            for r in s.rd.query(v.g, predicate='intersects') if not v.br else []:  # a street that passes beneath
                o = s.roads[r]
                if ('r', int(r)) != v.key and ('r', int(r)) not in s.decks and not o[3] and o[1] <= 9: v.gap |= (shapely.distance(o[0], shapely.points(v.p)) < o[2] / 2 + 3) & (v.deck - v.ground > 3.4)
        s.add(dress([v for v in lead if not v.br], '', s.height, lead, walls=False, streets=(s.rd, s.roads, s.decks, s.split))); s.add(dress([v for v in lead if v.br], '', s.height, lead, streets=(s.rd, s.roads, s.decks, s.split))); s.walled.update({**{k: 0. for k in on}, **{v.key: v.w for v in lead if v.br and v.g.length >= 6}}); s.report3 = [(b['name'], round(float(w.deck[0]), 1), round(float(np.median(w.deck)), 1), round(float(w.deck[-1]), 1), round(float(np.abs(np.diff(w.deck) / np.diff(w.s)).max() * 100), 1)) for w, b in zip(W, list_)] + [(v.key, round(v.g.length), round(float((v.deck - v.ground).max()), 1)) for v in lead]
        for (tag, k), i in on.items():
            L, b, w = lines[i], list_[i], W[i]; g = (s.roads if tag == 'r' else s.rails)[k][0]; a = np.linspace(0, g.length, max(2, int(math.ceil(g.length / 8)) + 1)); p = shapely.get_coordinates(shapely.line_interpolate_point(g, a)); q = shapely.line_locate_point(L, shapely.points(p)); off = shapely.distance(L, shapely.points(p)) > b['width'] / 2 + 2; h = s.height(p[:, 0], p[:, 1]) + .1; d = np.interp(q, w.s, w.deck)
            s.decks[(tag, k)] = [a, p, np.where(off, np.maximum(h, d - np.maximum(shapely.distance(L, shapely.points(p)) - b['width'] / 2, 0) * .1), d)]  # a path that runs on past the end goes down to the ground
        for b, L, w in zip(list_, lines, W): s.bridge(b, L, w)
    def raised_part(s, v):
        """Only as much of a way as leaves the ground; the bake makes the rest a way of its own."""
        up = np.flatnonzero(v.deck - v.ground > .12); a, b = max(int(up[0]) - 1, 0), min(int(up[-1]) + 1, len(v.s) - 1); a, b = (0 if v.s[a] < 25 else a), (len(v.s) - 1 if v.s[-1] - v.s[b] < 25 else b)
        if v.br or (a == 0 and b == len(v.s) - 1): return v
        u = Way(v.key, shapely.ops.substring(v.g, v.s[a], v.s[b]), v.w, False, v.layer, v.cl); u.raised = True; u.ground = s.height(u.p[:, 0], u.p[:, 1]); u.deck = np.interp(u.s + v.s[a], v.s, v.deck); s.split[v.key] = (float(v.s[a]), float(v.s[b])); return u
    def bridge(s, b, L, w):
        z = lambda q: np.interp(q, w.s, w.deck)
        P, C, _, _ = s.model(b['model']); long, deck = float(np.abs(P[..., 1]).max()), b['deck']; P, C = finer(P, C, 13, (0, 1, 0)); u = (P[..., 1] / long / 2 + .5) * L.length; q = u.clip(0, L.length); j = np.interp(q, w.s, np.arange(len(w.s))); i0 = np.floor(j).astype(int).clip(0, len(w.s) - 2); f = (j - i0)[..., None]
        side = w.side[i0] * (1 - f) + w.side[i0 + 1] * f; side /= np.linalg.norm(side, axis=-1, keepdims=True); mid = shapely.get_coordinates(shapely.line_interpolate_point(L, q.ravel())).reshape(*q.shape, 2); xy = mid + side * P[..., :1] * b.get('wide', 1.)
        h, top, bed = P[..., 2], z(q), np.minimum(s.height(xy[..., 0], xy[..., 1]), z(q) - 2) - 2.5; under = b.get('under', deck - 1.4); rise = b.get('rise', 1.)
        up = np.where(h > deck + .05, top + (h - deck) * rise, np.where(h >= under - .01, top + h - deck - .24, bed + h / under * (top - (deck - under) - .24 - bed))); box = (*xy.min((0, 1)), *xy.max((0, 1)), float(np.median(s.height(w.p[:, 0], w.p[:, 1]))), float(up.max()) if b.get('tall') else float(np.median(w.deck)) + 1.1); s.add(Piece(b['name'], np.concatenate([xy, up[..., None]], -1), C), b['name'], box)  # as high as its deck, or its arches, over the water
        s.clear.append(L.buffer(b['width'] / 2 + 2, cap_style='flat'))

    def streets_under(s, ways, least=5.2, gap=5.6):
        """Where a ramp or a freeway passes over a street with less room than that."""
        out = []
        for a, w in enumerate(ways):
            for k in s.rd.query(w.g, predicate='intersects') if w.br else ():
                r = s.roads[k]
                if not 2 <= r[1] <= 7 or r[3] or r[4] >= w.layer: continue
                for p in shapely.get_parts(w.g.intersection(r[0])):
                    if p.geom_type != 'Point': continue
                    t, h = w.g.project(p), float(s.height(p.x, p.y)) + .05
                    if 3 < t < w.g.length - 3 and np.interp(t, w.s, w.deck) - h < least: out.append((a, t, None, h, gap))
        return out
    def shared(s, list_, at):
        """Where an interchange has a "ground": the ramps on the same deck as a street there. They are as high as that deck (plates), and not as the survey has them, which takes the signals above them for the road."""
        got = set()
        for b, p in zip(list_, at):
            if 'ground' not in b: continue
            near = [int(k) for k in s.rd.query(Point(*p), predicate='dwithin', distance=b['r']) if s.roads[k][3] and s.roads[k][1] <= 7]; go = [k for k in near if s.roads[k][1] > 1]
            while go:
                k = go.pop(); more = [o for o in near if s.roads[o][1] <= 1 and o not in got and s.roads[o][4] == s.roads[k][4] and s.roads[o][0].dwithin(s.roads[k][0], .1)]; got.update(more); go += more
        return got
    def interchanges(s, list_):
        """The heights of all of them are found together, since the ramps of one may run on into the next."""
        whose = {}; at = [tuple(float(v) for v in s.fwd(b['at'][1], b['at'][0])) for b in list_]; shared = s.on_deck = s.shared(list_, at)
        def banked(k, e):  # whether the survey has that end of it well above the land beside it
            g = s.roads[k][0]; c = np.array([g.interpolate(d if e == 0 else g.length - d).coords[0] for d in (0, 8, 16)]); low = s.laser.at(c[:, 0], c[:, 1])[1]; return bool(np.isfinite(low).any() and np.nanmedian(low - s.height(c[:, 0], c[:, 1])) > 1.2)
        for i, b in enumerate(list_):
            area = Point(*at[i]).buffer(b['r']); got = {int(k) for k in s.rd.query(area, predicate='intersects') if s.roads[k][1] <= 1 and s.roads[k][0].length > 2} - shared; new = set(got)
            while new:  # a viaduct is followed out of the area to where it comes down
                more = {int(o) for k in new for e in (0, -1) if s.roads[k][3] or ('on' in b and Point(s.roads[k][0].coords[e]).distance(area) < b['on'] and banked(k, e)) for o in s.rd.query(Point(s.roads[k][0].coords[e]).buffer(.8), predicate='intersects') if s.roads[o][1] <= 1 and s.roads[o][0].length > 2} - got - shared; new = {o for o in more if s.roads[o][0].distance(area) < 3000}; got |= new
            for k in sorted(got): whose.setdefault(k, i)
        for g, r in ((g, r) for g, r in surveyed(s.spec, s.fwd) if g.geom_type != 'Point'):  # and between them, along a freeway that is followed, what stands on a bank that the land here is too coarse for
            for k in map(int, s.rd.query(g, predicate='dwithin', distance=r / 3)):
                o = s.roads[k]
                if o[1] > 1 or o[3] or k in whose or k in shared or o[0].length < 40: continue
                p = shapely.get_coordinates(shapely.line_interpolate_point(o[0], np.arange(4, o[0].length - 2, 10.))); low = s.laser.at(p[:, 0], p[:, 1])[1] - s.height(p[:, 0], p[:, 1])
                if (low > .9).sum() >= 4: m = o[0].interpolate(.5, normalized=True); whose[k] = min(range(len(at)), key=lambda i: math.hypot(at[i][0] - m.x, at[i][1] - m.y))
        ways = [Way(('r', k), r[0], r[2], bool(r[3]), r[4], r[1]) for k in whose for r in [s.roads[k]]]
        read(ways, s.laser, s.height, edges=True); over = []
        for w in ways:
            if w.br and s.laser.touches(w.g): w.z[:] = np.nan  # a bridge over a place that was rebuilt is new as well
        for w in ways: w.raised = True
        settle(ways, wide0=20., trust=.45)
        for _ in range(4):
            more = [v for v in crossings(ways) + s.streets_under(ways) if v[:3] not in {u[:3] for u in over}]
            if not more: break
            for a, *_ in more:  # a bridge the survey does not know has banks it does not know either
                if np.isfinite(ways[a].z).mean() < .1: unknown(ways, ways[a])
            over += more; roomy(ways, over)
        for w in ways: w.raised = w.br or float(np.max(w.deck - w.ground)) > .9
        roomy(ways, over); s.over = over
        ways, lead = [w for w in ways if w.raised], [w for w in ways if not w.raised]; low = {w.key[1]: w for w in lead}
        for w in lead: w.deck = w.ground + .05
        go = [(w.p[e], float(w.deck[e]), whose[w.key[1]]) for w in ways for e in (0, -1) if w.deck[e] - w.ground[e] > .3]; up = {w.key[1] for w in ways}
        while go:  # where a raised road runs on into one that is not, that one comes down to the ground on a bank
            p, h, i = go.pop()
            for k in s.rd.query(Point(p).buffer(.8), predicate='intersects'):
                k, r = int(k), s.roads[k]
                if k in up or k in shared or r[1] > 1 or r[0].length <= 2: continue
                v = Way(('r', k), r[0], r[2], bool(r[3]), r[4], r[1]); v.raised = True; v.ground = s.height(v.p[:, 0], v.p[:, 1]); s0 = r[0].project(Point(p)); v.deck = np.maximum(v.ground + .05, h - (.015 if v.br else .03) * np.abs(v.s - s0))
                if not v.br:  # as the survey has it, if that has the road where it starts from
                    _, _, a, z = beds(s.roads, s.laser, s.rd, [k]); ok = np.isfinite(z)
                    if ok.sum() > 1 and abs(np.interp(s0, a[ok], z[ok]) - h) < 1.5: v.deck = np.maximum(v.ground + .05, np.minimum(v.deck, np.interp(v.s, a[ok], z[ok]) + (h - np.interp(s0, a[ok], z[ok])) * (1 - np.abs(v.s - s0) / 60).clip(0, 1)))
                if float(np.max(v.deck - v.ground)) < .3: continue
                go += [(v.p[e], float(v.deck[e]), i) for e in (0, -1) if abs(v.s[e] - s0) > 3 and v.deck[e] > v.ground[e] + .3]; low.pop(k, None); up.add(k); whose[k] = i; ways.append(s.raised_part(v))
        for w in ways: s.decks[w.key] = [w.s, w.p, w.deck]
        for w in ways:
            if not w.br: w.gap |= s.aloft(w)
        s.ways, s.whose, s.at = ways + list(low.values()), whose, at
    def aloft(s, w, least=3.):
        """Where a raised road that the map does not call a bridge is one: the survey has a wall along either edge of it, and the earth far beneath."""
        side = np.arange(w.w / 2 - 1, w.w / 2 + 5.1, .5); wall = []
        for sg in (-1, 1): q = w.p[:, None] + w.side[:, None] * (sg * side)[None, :, None]; top, low = s.laser.at(q[..., 0], q[..., 1]); wall.append(((top - low > 2.5) & (np.abs(top - PARAPET - w.deck[:, None]) < .9)).any(1))
        up = (w.deck - s.laser.at(w.p[:, 0], w.p[:, 1])[1] > least) & (np.convolve(wall[0] & wall[1], np.ones(7), 'full')[3:-3] >= 4); e = np.flatnonzero(np.diff(np.r_[False, up, False].astype(int)))
        for a, b in zip(e[::2], e[1::2]):
            if b - a < 5: up[a:b] = False
        return up
    def furnish(s, list_):
        """Their walls, banks, piers, lamps and signs."""
        ways, whose, at = s.ways, s.whose, s.at
        for i, b in enumerate(list_):
            own = [w for w in ways if whose[w.key[1]] == i]; look = b.get('look'); s.walled.update({w.key: w.w for w in own if w.br and w.raised and w.g.length >= 6}); s.add(dress(own, '' if b.get('quiet') else b['name'], s.height, ways + s.over_ + s.met, signs=True, look=look, streets=(s.rd, s.roads, s.decks, s.split))); s.add(lamps([w for w in own if w.g.distance(Point(*at[i])) < b['r'] or w.raised and not look], s.height, (s.rd, s.roads, s.decks, s.split)) if look or not b.get('quiet') and not b.get('dark') else None)
            if not b.get('quiet'): x, n = q = tuple(float(v) for v in s.fwd(b['mark'][1], b['mark'][0])) if 'mark' in b else at[i]; s.lent.append((b['name'], q)); s.boxes.append((x - 150, n - 150, x + 150, n + 150, float(s.height(x, n)), float(max([w.deck.max() for w in own + s.over_ if w.br and w.deck is not None and w.g.distance(Point(x, n)) < 400], default=s.height(x, n) + 6)), b['name'])); s.clear += [w.g.buffer(w.w / 2 + 1.5, cap_style='flat') for w in own if w.raised]
        s.report = [(w.key, w.br, round(w.g.length), round(float((w.deck - w.ground).max()), 1), round(float(np.abs(np.diff(w.deck) / np.diff(w.s)).max() * 100), 1)) for w in ways if w.raised]

    def overs(s):
        """The other bridges about here, most of them streets over a freeway, as high as the survey has them: the ground they cross is a cutting, into which an arch of the bake's own would sink."""
        zone = surveyed(s.spec, s.fwd); on = s.on_deck; got = sorted({int(k) for g, r in zone for k in s.rd.query(g, predicate='dwithin', distance=r) if s.roads[k][3] and s.roads[k][0].length > 2 and ('r', int(k)) not in s.decks})
        old = [Point(*(float(v) for v in s.fwd(b['at'][1], b['at'][0]))).buffer(b['r']) for b in s.spec.get('interchanges', []) if b.get('old')]; ends = collections.defaultdict(list); wide = lambda r: r[2] + (2.4 if r[1] in (2, 3, 4, 5) else 0); of, spans, under = {}, [], {}
        for k in got:
            c = shapely.get_coordinates(s.roads[k][0])
            for e, a, b in ((0, c[0], c[1]), (1, c[-1], c[-2])): ends[tuple(np.round(a, 1))].append((k, e, (b - a) / np.hypot(*(b - a))))
        def onward(k, e):  # the piece that carries the same bridge on beyond this end
            c = shapely.get_coordinates(s.roads[k][0]); a = tuple(np.round(c[-1 if e else 0], 1)); d = next(v for o, f, v in ends[a] if (o, f) == (k, e)); return next(((o, f) for o, f, v in ends[a] if o != k and o not in of and v @ d < -.9 and (s.roads[o][1] > 7) == (s.roads[k][1] > 7) and (o in on) == (k in on)), None)
        for k in got:  # the map cuts a bridge wherever anything about it changes; it is one span to the survey
            if k in of: continue
            of[k] = len(spans); line = shapely.get_coordinates(s.roads[k][0]); mine = [k]
            for back in (0, 1):
                at, e = k, 1 - back
                while (n := onward(at, e)):
                    at, e = n[0], 1 - n[1]; of[at] = len(spans); mine.append(at); c = shapely.get_coordinates(s.roads[at][0]); c = c if n[1] == 0 else c[::-1]; line = np.concatenate([line, c[1:]]) if back == 0 else np.concatenate([c[::-1][:-1], line])
            r = s.roads[max(mine, key=lambda v: s.roads[v][0].length)]; w = Way(('r', mine[0]), LineString(line), wide(r), True, max(s.roads[v][4] for v in mine), min(s.roads[v][1] for v in mine), 5.); w.of = mine; spans.append(w)
        for w in spans:
            w.ground = s.height(w.p[:, 0], w.p[:, 1]); q = w.p[:, None] + w.side[:, None] * (np.linspace(-.3, .3, 7) * w.w)[None, :, None]; top, low = s.laser.at(q[..., 0], q[..., 1]); w.over = []
            with np.errstate(all='ignore'): z, low = np.nanmedian(top, 1).astype(float), np.nanmedian(low, 1); say = np.where(z - low > 2.5, 1., np.where(z - low < 1, .4, 0.))  # clear of the earth, or, as near its ends, one with it
            for k in s.rd.query(w.g, predicate='intersects'):
                k, r = int(k), s.roads[int(k)]
                if k in of and spans[of[k]] is w: continue
                if r[3] and r[4] > w.layer: say[shapely.distance(r[0], shapely.points(w.p)) < r[2] / 2 + 5] = 0  # what passes over it in its turn
                if (r[4], bool(r[3])) < (w.layer, True) and r[1] <= 7 and k not in of:
                    if k not in under: o = under[k] = Way(('r', k), r[0], r[2], bool(r[3]), r[4], r[1]); d = s.decks.get(('r', k)); o.ground = s.height(o.p[:, 0], o.p[:, 1]); o.deck = np.fmax(o.ground + .05, np.nan if d is None else np.interp(o.s - s.split.get(('r', k), (0,))[0], d[0], d[2], left=np.nan, right=np.nan))
                    w.over += [(w.g.project(p), float(np.interp(r[0].project(p), under[k].s, under[k].deck)), r[1]) for p in shapely.get_parts(w.g.intersection(r[0])) if p.geom_type == 'Point']
            air = z - low; tip = np.where(air < 5, z, low); w.tip = z[0], z[-1]; w.clear = [bool(air[e] >= 5) for e in (0, -1)]; w.foot = [float(tip[e]) if np.isfinite(tip[e]) else float(w.ground[e]) + .05 for e in (0, -1)]
            if any(w.g.intersects(a) for a in old): say[:] = 0
            say[~np.isfinite(z)] = 0; w.z = np.where(say > 0, z, np.nan); w.deck = None; mid = w.s - w.g.length / 2; ok = np.flatnonzero(say); a, b = np.meshgrid(ok, ok); far = b - a >= max(1, len(w.s) // 5); a, b = a[far], b[far]; slope = (z[b] - z[a]) / (w.s[b] - w.s[a]); keep = np.abs(slope) < .07; a, slope = a[keep], slope[keep]
            if len(a):  # the straight line that most of it lies on, then a gentle curve through that much
                line = z[a][:, None] + slope[:, None] * (w.s[None] - w.s[a][:, None]); near = (np.abs(line - np.where(say > 0, z, 1e9)) < .9) * say; m = int(near.sum(1).argmax()); on = near[m] > 0; e = [i for i in (0, -1) if abs(w.foot[i] - line[m, i]) < 5]; deck = np.polyval(np.polyfit(np.r_[mid[on], mid[e]], np.r_[z[on], np.array(w.foot)[e]], 2 if on.sum() > 5 and np.ptp(w.s[on]) > .6 * w.g.length else 1, w=np.r_[say[on], np.full(len(e), 2.)]), mid)
                if near[m].sum() > .3 * len(w.s) and not ((say[on] < 1).mean() > .5 and any(c <= 5 and 3 < t < w.g.length - 3 and np.interp(t, w.s, deck) - h < 3.5 for t, h, c in w.over)): w.deck = deck  # or it is the road beneath that the survey has, being older than the bridge
            w.seen = w.deck is not None; w.plate = False
        s.plates([w for w in spans if not any(w.g.intersects(a) for a in old)])
        def there(p, but):  # how high whatever else is here stands: a ramp or a deck already settled, and the bridges the survey has
            firm, seen = [], []
            for k in s.rd.query(p.buffer(.2), predicate='intersects'):
                k = int(k); d = s.decks.get(('r', k)); o = spans[of[k]] if k in of else None
                if np.hypot(*(shapely.get_coordinates(s.roads[k][0]) - (p.x, p.y)).T).min() > .2: continue
                if d is not None: t = s.roads[k][0].project(p) - s.split.get(('r', k), (0,))[0]; firm += [float(np.interp(t, d[0], d[2]))] if -.1 <= t <= d[0][-1] + .1 else []
                elif o is not None and o is not but and o.seen: seen.append(float(np.interp(o.g.project(p), o.s, o.deck)))
            return firm, seen
        for w in spans:  # not in the survey: from end to end, and clear of what is beneath
            if w.seen: continue
            near = [there(Point(w.p[e]), w) for e in (0, -1)]; h = [float(np.mean(a or b)) if a or b else c for (a, b), c in zip(near, w.foot)]; u = w.s / w.g.length; w.deck = h[0] + (h[1] - h[0]) * u; need = [(b + (5.6 if c <= 5 else 4.6) - np.interp(t, w.s, w.deck), math.sin(math.pi * t / w.g.length)) for t, b, c in w.over if 3 < t < w.g.length - 3]; most = .04 * w.g.length / math.pi
            lift = max([0.] + [a - most * b for a, b in need]); w.deck = w.deck + lift + min(most, max([0.] + [(a - lift) / b for a, b in need])) * np.sin(u * math.pi)
        spans = [w for w in spans if w.cl <= 5 or w.cl == 8 or not any(abs(w.deck[e] - w.foot[e]) > 5 for e in (0, -1))]  # some yard or garage that these lines do not explain
        of = {k: i for i, w in enumerate(spans) for k in w.of}
        for w in spans:  # where two of them meet, or one meets a ramp, both are at one height; else it comes down to within a metre or so of the street before it
            w.off = []
            if w.plate: w.off = [0., 0.]; continue
            for e in (0, -1):
                firm, seen = there(Point(w.p[e]), w); mine = float(w.deck[e]); h = float(np.mean(firm)) if firm and np.mean(firm) > mine - 1.5 else float(np.mean(seen + [mine] * w.seen)) if seen else mine if not w.seen or abs(w.tip[e] - mine) < 1 or (w.cl > 7 and mine - w.foot[e] > 3) else max(w.foot[e] + min(max(mine - w.foot[e], -.2), 1.), mine - (1.5 if w.clear[e] else 99)); w.off.append(h - mine)
        for w in sorted(spans, key=lambda w: w.cl > 7):
            if w.plate: w.deck = np.maximum(w.deck, w.ground + .1); s.settled(w); continue
            for e, off in zip((0, -1), w.off): u = (np.abs(w.s - w.s[e]) / min(max(30., abs(off) * 32), w.g.length * (.5 if w.foot[e] < w.deck[e] - 1 else 1))).clip(0, 1); w.deck = w.deck + off * (1 - u * u * (3 - 2 * u))
            line = w.deck[0] + (w.deck[-1] - w.deck[0]) * w.s / w.g.length; rise = w.deck - line; most = float(np.abs(rise).max()); w.deck = line + rise * min(1, (.015 * w.g.length + .3) / max(most, 1e-6)) if w.seen else w.deck  # no street is humped more than this
            edge = []  # a path along the edge of a street's bridge is on that bridge, whatever the survey has there: its railing, a sign, a fence, a tree or the road beneath
            for v in [*spans, *(v for v in getattr(s, 'ways', []) if v.br)] if w.cl > 7 else ():
                if v.cl > 7 or v.layer != w.layer or not v.g.dwithin(w.g, v.w / 2 + 12): continue
                q = shapely.points(w.p); t = shapely.line_locate_point(v.g, q); d = shapely.distance(v.g, q) - v.w / 2; same = np.abs((v.d[np.abs(v.s[:, None] - t).argmin(0)] * w.d).sum(1)) > .8; edge.append((np.where((d < 12) & same, d, np.inf), np.interp(t, v.s, v.deck)))
            if edge:
                D, Z = (np.array(v) for v in zip(*edge)); m, d = D.argmin(0), D.min(0); on = np.isfinite(d)
                if on.mean() >= .7:
                    deck = np.interp(w.s, w.s[on], Z[m, np.arange(len(m))][on])
                    if abs(np.median(w.deck - deck)) < 2.4 or (d < 8).mean() >= .7: w.deck = deck; w.seen = True
            w.deck = np.maximum(w.deck, w.ground + .1); s.settled(w)
        s.over_ = spans; s.report5 = [(w.of, w.cl, round(w.g.length), round(float(np.nanmedian(np.abs(w.z - w.deck))), 1) if w.seen else None, round(float((w.deck - w.ground).max()), 1)) for w in spans]
        s.under_ = set(under); s.beneath = list(under.values())

    def settled(s, w):
        s.clear.append(w.g.buffer(w.w / 2 + 1, cap_style='flat'))
        s.store(w)

    def plates(s, spans, least=5.):
        """A whole crossing of streets on one deck above a freeway. The survey leaves the deck out and keeps what stands on it, so that its signals are taken for the road: these are instead one surface, stretched between the streets that come to its edges, which the survey does have, and any ramp whose height is settled."""
        name = lambda c: (round(float(c[0]), 1), round(float(c[1]), 1)); who = collections.defaultdict(set)
        for i, w in enumerate(spans):
            if w.cl > 7: continue
            for k in w.of:
                for c in shapely.get_coordinates(s.roads[k][0]): who[name(c)].add(i)
        on = s.on_deck; deck_ = shapely.STRtree([w.g for w in spans]) if on else None
        for i in [i for i, w in enumerate(spans) if on & set(w.of)]:  # where the map has no corner in common for a ramp and what crosses it on the same deck
            for j in map(int, deck_.query(spans[i].g, predicate='intersects')):
                if j == i or spans[j].cl > 7 or spans[j].layer != spans[i].layer: continue
                for p in shapely.get_parts(spans[i].g.intersection(spans[j].g)):
                    if p.geom_type == 'Point' and not any(math.hypot(c[0] - p.x, c[1] - p.y) < .3 and {i, j} <= q for c, q in who.items()): who[p.x, p.y] |= {i, j}
        head = list(range(len(spans)))
        def top(i):
            while head[i] != i: head[i] = head[head[i]]; i = head[i]
            return i
        for q in who.values():
            for i in q: head[top(i)] = top(min(q))
        sets = collections.defaultdict(list)
        for i, w in enumerate(spans): sets[top(i)].append(i)
        for own in sets.values():
            if len(own) < 3: continue
            mine = set(own); at = [c for c, q in who.items() if q & mine]; no = {c: i for i, c in enumerate(at)}; known = {}
            for c in at:
                p, got = Point(c), []
                for k in map(int, s.rd.query(p.buffer(.15), predicate='intersects')):
                    r = s.roads[k]; t = r[0].project(p); d = s.decks.get(('r', k))
                    if np.hypot(*(shapely.get_coordinates(r[0]) - c).T).min() > .15: continue  # it passes beneath, and does not join
                    if d is not None: t -= s.split.get(('r', k), (0,))[0]; got += [float(np.interp(t, d[0], d[2]))] if -.1 <= t <= d[0][-1] + .1 else []
                    elif not r[3] and r[1] <= 7 and r[0].length >= 4:
                        _, _, a, z = beds(s.roads, s.laser, s.rd, [k]); ok = np.isfinite(z); got += [float(np.interp(t, a[ok], z[ok]))] if ok.any() and np.abs(a[ok] - t).min() < 30 else []
                if got: known[no[c]] = float(np.median(got))
            ramp = {no[c] for c in at if all(spans[i].cl <= 1 for i in who[c] & mine)}; level = [z for i, z in known.items() if i not in ramp]
            if ramp and level: known = {i: z for i, z in known.items() if i not in ramp or abs(z - np.median(level)) < 2.5}  # where a ramp begins, right above the freeway, the survey may have that instead
            if len(known) < 3: continue
            A = np.zeros((len(at), len(at))); along = {}
            for i in own:
                w = spans[i]; t = sorted((w.g.project(Point(c)), no[c]) for c in at if i in who[c]); along[i] = t
                for (a, u), (b, v) in zip(t[:-1], t[1:]):
                    if u != v: g = 1 / max(b - a, 1.); A[u, u] += g; A[v, v] += g; A[u, v] -= g; A[v, u] -= g
            fix = np.array(sorted(known)); z = np.array([known[i] for i in fix]); free = np.setdiff1d(np.arange(len(at)), fix); h = np.zeros(len(at)); h[fix] = z
            if len(free): h[free] = np.linalg.lstsq(A[np.ix_(free, free)], -A[np.ix_(free, fix)] @ z, rcond=None)[0]
            deck = {i: np.interp(spans[i].s, [t for t, _ in along[i]], [h[u] for _, u in along[i]]) for i in own}
            lift = max([0.] + [b + least - float(np.interp(t, spans[i].s, deck[i])) for i in own for t, b, c in spans[i].over if c <= 1 and 3 < t < spans[i].g.length - 3])
            if lift > 2: continue  # it is not these streets that it stands between
            edge = [Point(at[i]) for i in fix]
            for i in own:  # what is wanting over the freeway is made up by a gentle rise from its edges
                w = spans[i]; far = np.min([shapely.distance(p, shapely.points(w.p)) for p in edge], axis=0); w.deck = deck[i] + lift * (far / 12).clip(0, 1); w.seen = w.plate = True
            flat = [spans[i] for i in own]; near, about = (shapely.union_all([w.g.buffer(w.w / 2 + e) for w in flat]) for e in (4, 14)); paths = []
            for w in spans:  # and the paths along its edges; one a little way off is on it too, also if it stands far above it, for then it is a sign or a signal that was taken for it
                if w.cl <= 7 or w.plate or w.g.intersection(about).length < .7 * w.g.length: continue
                d = np.array([shapely.distance(v.g, shapely.points(w.p)) for v in flat]); m = d.argmin(0); deck = np.array([float(np.interp(flat[j].g.project(Point(q)), flat[j].s, flat[j].deck)) for j, q in zip(m, w.p)])
                if w.g.intersection(near).length < .7 * w.g.length and not (w.deck is not None and np.median(w.deck - deck) > -1.5): continue
                w.deck = deck; w.seen = w.plate = True; paths.append(w)
            s.slabs.append((flat, paths, None))

    def store(s, w):
        """The heights of a deck, for each of the mapped roads that make it up."""
        for k in w.of: v = Way(('r', k), s.roads[k][0], 1., True, 0, 0, 5.); s.decks[('r', k)] = [v.s, v.p, np.interp(shapely.line_locate_point(w.g, shapely.points(v.p)), w.s, w.deck)]

    def joined(s, most=1.3):
        """A street's bridge over a freeway that ramps cross at one level, from one side to the other: that is a whole crossing too, though each of them has a height of its own from the survey."""
        streets = [w for w in s.over_ if w.cl <= 7 and not w.plate]; ramps = [w for w in getattr(s, 'ways', []) if w.br and w.raised and w.cl <= 1]; both = streets + ramps
        if not streets or not ramps: return
        lanes = [w.g.buffer(w.w / 2, cap_style='flat') for w in both]; tree = shapely.STRtree(lanes); n = len(streets); level = {}; seeds = []
        def turn(v, w, c):  # by how much two of them differ in direction there
            a, b = (o.d[np.abs(o.s - o.g.project(c)).argmin()] for o in (v, w)); return math.degrees(math.acos(min(1., abs(float(a @ b)))))
        for i, j in zip(*tree.query(lanes, predicate='intersects')):
            if i >= j or (c := lanes[i].intersection(lanes[j])).area < 12: continue
            c = c.representative_point(); v, w = both[i], both[j]
            if abs(np.interp(v.g.project(c), v.s, v.deck) - np.interp(w.g.project(c), w.s, w.deck)) > most: continue
            level[i, j] = c
            if j >= n and turn(v, w, c) > 25: seeds.append((c, i, j))
        while seeds:
            own = [seeds.pop(0)]
            while more := [q for q in seeds if any(q[0].distance(o[0]) < 45 for o in own)]: own += more; seeds = [q for q in seeds if q not in more]
            mine = {k for q in own for k in q[1:]}; reach = shapely.union_all([c for c, *_ in own]).convex_hull.buffer(12); mine |= {k for q, c in level.items() if c.within(reach) and mine & set(q) for k in q}; flat = [both[k] for k in sorted(mine)]
            if min(mine) >= n or sum(k >= n for k in mine) < 2: continue  # ramps that part or meet, and no street
            near = shapely.union_all([w.g.buffer(w.w / 2 + 12) for w in flat]); common = lambda P: high_of(flat, P, 2.)
            paths = [w for w in s.over_ if w.cl > 7 and w.br and w.g.intersection(near).length > .9 * w.g.length and w.g.distance(reach) < 16 and abs(np.median(w.deck - common(w.p))) < 3.5]  # along its edge; one that crosses it stands higher
            for _ in range(3):  # one surface for all of them
                Z = [common(w.p) for w in flat]
                for w, z in zip(flat, Z): w.deck = z
            for w in paths: w.deck = common(w.p)
            for w in flat + paths:
                if hasattr(w, 'of'): s.store(w)
                else: s.decks[w.key] = [w.s, w.p, w.deck]
            s.slabs.append((flat, paths, shapely.union_all([reach, *[w.g for w in paths]]).convex_hull.buffer(3)))

    def walks(s, far=12., most=.8):
        """A path along a street's bridge is on the same deck, also where the map draws it a little way off: what lies between the two is deck as well. Each street or set of streets with such paths, and what is between."""
        done = {id(w) for flat, paths, _ in s.slabs for w in flat + paths}; streets = [w for w in s.over_ if w.br and 1 < w.cl <= 7]; walks = [w for w in s.over_ if w.br and w.cl > 7 and id(w) not in done]; own = []
        if not streets or not walks: return []
        tree = shapely.STRtree([w.g for w in streets]); level = lambda w, q: np.interp(shapely.line_locate_point(w.g, q), w.s, w.deck)
        for v in walks:
            near = [int(k) for k in tree.query(v.g, predicate='dwithin', distance=far + 16)]
            if not near: continue
            a = np.linspace(0, v.g.length, max(3, int(v.g.length / 3) + 1)); q = shapely.line_interpolate_point(v.g, a); z = np.interp(a, v.s, v.deck); off = np.array([shapely.distance(streets[k].g, q) - streets[k].w / 2 - v.w / 2 for k in near]); m = off.argmin(0); off = off.min(0)
            foot = [streets[near[k]].g.interpolate(streets[near[k]].g.project(p)) for k, p in zip(m, q)]; ok = (off < far) & (np.abs(np.array([float(level(streets[near[k]], p)) for k, p in zip(m, q)]) - z) < most)
            if (ok & (off > .6)).sum() < 2: continue
            some = [shapely.MultiPoint([q[i], q[i + 1], foot[i], foot[i + 1]]).convex_hull for i in range(len(a) - 1) if ok[i] and ok[i + 1]]
            if some: own.append(({near[k] for k in m[ok]}, [v], [g.buffer(.05) for g in some]))
        sets = []
        for a, b, c in own:  # the paths of one street go together
            for t in [t for t in sets if t[0] & a]: sets.remove(t); a, b, c = a | t[0], b + t[1], c + t[2]
            sets.append((a, b, c))
        out = []; rest = [w for w in [*s.over_, *getattr(s, 'ways', [])] if w.br and w.cl <= 7]
        for a, b, c in sets:
            flat = [streets[k] for k in sorted(a)]; mine = {id(w) for w in flat}; area = shapely.union_all(c, grid_size=.01)
            for w in rest:  # but for the lanes of another road on that deck
                if id(w) in mine or not w.g.dwithin(area, w.w / 2): continue
                t = shapely.line_interpolate_point(w.g, w.s); t = t[shapely.distance(t, area) < 6]
                if not len(t) or np.abs(level(w, t) - high_of(flat + b, shapely.get_coordinates(t), .5)).min() < 1.6: area = area.difference(w.g.buffer(w.w / 2 + .3, cap_style='flat'))
            if not area.is_empty: out.append((flat, b, area))
        return out
    def fill(s, gap=7.):
        """Each whole crossing on one deck is one slab: what is left open between its streets and ramps is an island on it, with no wall of theirs along it, and where their lanes cross each other the asphalt is bare."""
        s.joined(); kept = {id(w) for w in [*s.over_, *getattr(s, 'ways', [])]}
        before = []
        for flat, paths, reach, beside_ in [(*v, False) for v in s.slabs] + [(*v, True) for v in s.walks()]:
            flat, paths = ([w for w in v if id(w) in kept] for v in (flat, paths)); on = flat + paths; edge = [w.g.buffer(w.w / 2 + (.45 if w.cl <= 7 else .2), cap_style='flat') for w in on]; lanes = [w.g.buffer(w.w / 2, cap_style='flat') for w in flat]; paved = shapely.union_all(edge, grid_size=.01)
            solid = reach if beside_ else paved.buffer(gap, join_style='mitre').buffer(-gap, join_style='mitre'); solid = (solid if reach is None or beside_ else shapely.union_all([solid.intersection(reach), shapely.union_all([e for e, w in zip(edge, on) if 1 < w.cl <= 7]).buffer(gap, join_style='mitre').buffer(-gap, join_style='mitre')])).union(paved); solid = shapely.union_all([p for p in shapely.get_parts(solid) if p.geom_type == 'Polygon'])
            tree = shapely.STRtree([w.g for w in on]); half = np.array([w.w / 2 for w in on])
            def high(x, n, on=on, tree=tree, half=half):  # the lanes that run there, the higher if there are two; between them, something between
                x, n = np.broadcast_arrays(np.asarray(x, float), np.asarray(n, float)); P = shapely.points(x.ravel(), n.ravel()); D = np.array([shapely.distance(w.g, P) for w in on]) - half[:, None]; Z = np.array([np.interp(shapely.line_locate_point(w.g, P), w.s, w.deck) for w in on]); top = np.where(D < .1, Z, -np.inf).max(0); k = 1 / (D.clip(0) + .5) ** 3; return np.where(np.isfinite(top), top, (Z * k).sum(0) / k.sum(0)).reshape(x.shape)
            both = [a.intersection(b) for i, a in enumerate(lanes) for b in lanes[:i] if a.intersects(b)]; bare = shapely.union_all(both, grid_size=.01) if both else Point(0, 0).buffer(0); bare = bare.buffer(-.9).buffer(4.2).buffer(-3.) if both else bare; bare = bare.intersection(shapely.union_all(lanes, grid_size=.01).buffer(.2))
            whole = bool(s.on_deck & {k for w in flat for k in getattr(w, 'of', ())})  # its ramps are on the deck too
            if whole: isle = [p for p in shapely.get_parts(solid.difference(paved)) if p.area < 80]; bare = bare.buffer(12).buffer(-12).intersection(shapely.union_all([g.buffer(.2) for g in lanes] + [p.buffer(.6) for p in isle], grid_size=.01))  # where the ramps cross as well it is one plain surface, with no island in the midst of it
            for w in on: w.slab = shapely.union_all([g for g in (w.slab, solid.buffer(-.7, join_style='mitre')) if g is not None])
            if not beside_: s.bare.append((bare, high, [k for w in flat if 2 <= w.cl <= 5 for k in w.of]))
            B = Build(); T = []
            for p in shapely.get_parts(solid.difference(paved.buffer(-.3, join_style='mitre'))):  # the islands, and what closes the corners
                if p.geom_type != 'Polygon' or p.area < .3 or p.buffer(-.2).difference(paved).area < .3: continue
                x0, n0, x1, n1 = p.bounds; cells = [q for i in range(int(x0 // 6), int(x1 // 6) + 1) for j in range(int(n0 // 6), int(n1 // 6) + 1) for q in shapely.get_parts(p.intersection(shapely.box(i * 6, j * 6, i * 6 + 6, j * 6 + 6))) if q.geom_type == 'Polygon' and q.area > .02]; T += [shapely.get_coordinates(t)[:3] for q in cells for t in shapely.get_parts(shapely.constrained_delaunay_triangles(q))]
            if T:
                T = np.array(T); a, b = T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]; T = np.where((a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0] < 0)[:, None, None], T[:, ::-1], T); z = high(T[..., 0], T[..., 1])[..., None]
                for P, col in ((np.concatenate([T, z + .1], -1), CAP), (np.concatenate([T, z - 1.3], -1)[:, ::-1], CONCRETE)): B.P.append(P); B.C.append(np.tile(col, (len(P), 1))); B.M.append(np.full(len(P), MATT))
            away = shapely.union_all([paved.buffer(.6), *[g for g in before if g.intersects(solid)]]); before.append(solid.buffer(.6))
            for ring in [r for p in shapely.get_parts(solid) for r in (p.exterior, *p.interiors)]:  # a wall along those of its edges that are new
                c = shapely.get_coordinates(ring.segmentize(3.)); m = (c[1:] + c[:-1]) / 2; d = c[1:] - c[:-1]; l = np.hypot(*d.T); d = d / np.maximum(l, 1e-6)[:, None]; u = np.column_stack([d[:, 1], -d[:, 0]]); u = np.where(shapely.contains_xy(solid, *(m + u * .05).T)[:, None], -u, u); free = (l > .05) & ~shapely.contains_xy(away, *m.T) & ~s.topped(())(m + u * .6, high(*m.T))
                if whole:  # a stub of wall by itself, at the tip of a median, would stand in the lanes
                    run = np.concatenate([[0], np.cumsum(np.diff(free.astype(int)) != 0)]); long = np.bincount(run, l * free); free &= long[run] > 5
                if not free.any(): continue
                a, b, u = c[:-1][free], c[1:][free], u[free]; za, zb = high(*a.T)[:, None], high(*b.T)[:, None]; f = lambda q, h: np.hstack([q, h]); I, J = a - u * .42, b - u * .42; B.quads(f(a, za - 1.3), f(b, zb - 1.3), f(b, zb + .9), f(a, za + .9), CONCRETE); B.quads(f(I, za), f(J, zb), f(J, zb + .9), f(I, za + .9), WALL); B.quads(f(I, za + .9), f(J, zb + .9), f(b, zb + .9), f(a, za + .9), CAP)
            s.add(B.piece('')); s.clear.append(solid.buffer(.6))
    def topped(s, but, most=1.6):
        """A test of points, each with a height: whether some road but these lies there, at about that height."""
        def there(p, z):
            hit = np.zeros(len(p), bool); a, b = s.rd.query(shapely.points(p), predicate='dwithin', distance=16)
            for k in np.unique(b):
                r = s.roads[k]
                if int(k) in but or r[1] > 9: continue
                i = a[b == k]; q = shapely.points(p[i]); i = i[shapely.distance(r[0], q) < r[2] / 2 + .3]
                if not len(i): continue
                t = shapely.line_locate_point(r[0], shapely.points(p[i])); c = shapely.get_coordinates(shapely.line_interpolate_point(r[0], t)); h = s.height(c[:, 0], c[:, 1]) + .05; d = s.decks.get(('r', int(k)))
                if d is not None: v = np.interp(t - s.split.get(('r', int(k)), (0,))[0], d[0], d[2], left=np.nan, right=np.nan); h = np.where(np.isfinite(v), v, h)
                hit[i] |= np.abs(h - z[i]) < most
            return hit
        return there
    def meet(s, fall=.05):
        """A street that joins a raised road above the ground goes down from it on a bank, and so do the streets that join that one."""
        go = []; ways = {}; whose = getattr(s, 'whose', {})
        def pass_on(g, br, a, h, path):  # every corner of this road that stands clear of the ground
            c = shapely.get_coordinates(g); c = c[[0, -1]] if br else c; t = shapely.line_locate_point(g, shapely.points(c)); u = np.interp(t, a, h, left=np.nan, right=np.nan)
            for q, v in zip(c, u):
                if np.isfinite(v) and v - s.height(q[0], q[1]) > .2: go.append((float(v), float(q[0]), float(q[1]), path))
        for (tag, k), (a, p, h) in list(s.decks.items()):
            if tag == 'r' and k < len(s.roads): pass_on(s.roads[k][0], s.roads[k][3], np.asarray(a) + s.split.get((tag, k), (0,))[0], h, s.roads[k][1] > 7)
        while go:
            go.sort(); h, x, n, path = go.pop(); p = Point(x, n)
            for k in s.rd.query(p.buffer(.1), predicate='intersects'):
                k, r = int(k), s.roads[int(k)]
                if r[3] or (('r', k) in s.decks and k not in whose) or r[1] > 9 or (path and r[1] <= 7) or r[0].length < 2 or np.hypot(*(shapely.get_coordinates(r[0]) - (x, n)).T).min() > .1: continue
                v = ways.get(k)
                if v is None: v = Way(('r', k), r[0], r[2], False, r[4], r[1], 4.); v.raised = True; v.ground = s.height(v.p[:, 0], v.p[:, 1]); d = s.decks.get(('r', k)); v.deck = np.fmax(v.ground + .05, np.nan if d is None else np.interp(v.s - s.split.get(('r', k), (0,))[0], d[0], d[2], left=np.nan, right=np.nan))
                t = v.g.project(p)
                if h - np.interp(t, v.s, v.deck) < .12: continue
                bank = h - (.03 if v.cl <= 1 else fall if v.cl <= 7 else .12) * np.abs(v.s - t)
                if v.cl <= 7:
                    _, _, a, z = beds(s.roads, s.laser, s.rd, [k]); z = np.interp(v.s, a, z); off = h - float(np.interp(t, v.s, z))
                    if abs(off) < 1: bank = np.where(np.isfinite(z), np.minimum(bank, z + off * (1 - np.abs(v.s - t) / 60).clip(0, 1)), bank)  # on a hillside the road is steeper than a bank of its own would be
                if 2 <= v.cl <= 7:  # it lies as the survey has it for a way, where the ground beneath, being drawn in larger steps, dips
                    v.deck = np.maximum(v.deck, np.where(np.isfinite(z), v.ground + (np.minimum(z, h + np.minimum(.5, fall * np.abs(v.s - t))) - v.ground) * ((90 - np.abs(v.s - t)) / 30).clip(0, 1), 0))
                v.deck = np.maximum(v.deck, bank)
                if v.g.length < 60: v.deck = np.maximum(v.deck, np.minimum(v.deck[0] + (v.deck[-1] - v.deck[0]) * v.s / v.g.length, v.deck + 1.5))  # a short piece between two high ends does not dip
                ways[k] = v; pass_on(v.g, False, v.s, v.deck, v.cl > 7)
        for k in ways: s.split.pop(('r', k), None)
        ways = {k: s.raised_part(v) for k, v in ways.items() if float(np.max(v.deck - v.ground)) > .2}; s.report4 = [(v.key, v.cl, round(v.g.length), round(float((v.deck - v.ground).max()), 1)) for v in ways.values()]
        for v in ways.values(): s.decks[v.key] = [v.s, v.p, v.deck]
        s.ways = [ways.get(w.key[1], w) for w in getattr(s, 'ways', [])]; s.met = [v for k, v in ways.items() if k not in whose]
        s.add(dress(s.met, '', s.height, s.met + s.over_ + s.ways, walls=False, streets=(s.rd, s.roads, s.decks, s.split)))
        s.add(dress([w for w in s.over_ if w.cl <= 7], '', s.height, s.over_ + s.beneath + s.met + [w for w in s.ways if w.key[1] not in s.under_], streets=(s.rd, s.roads, s.decks, s.split))); s.walled.update({('r', k): w.w for w in s.over_ if w.cl <= 7 and w.g.length >= 6 for k in w.of})

    def guideway(s, b, roofs):
        a, c = s.fwd(b['box'][1], b['box'][0]), s.fwd(b['box'][3], b['box'][2]); area = shapely.box(float(a[0]), float(a[1]), float(c[0]), float(c[1])); ways = [Way(('t', int(k)), r[0], 5.2, bool(r[1] or r[2]), 1, 0) for k in s.rl.query(area, predicate='intersects') for r in [s.rails[k]] if r[3] == b['rail'] and r[4] != 'yard' and r[0].length > 2]
        hide = [s.around(p) for p in s.spec.get('places', []) if p.get('instead') and Point(*(float(v) for v in s.fwd(p['at'][1], p['at'][0]))).intersects(area)] + (list(roofs.geometries[roofs.query(area, predicate='intersects')]) if roofs is not None else [])
        hide = shapely.union_all(hide).buffer(4) if hide else None; read(ways, s.laser, s.height, hide)
        for w in ways: w.raised = True
        settle(ways, .03, level=20.)
        for w in ways: w.raised = w.br or float(np.max(w.deck - w.ground)) > .9
        settle(ways, .03, level=20.)
        for w in ways:
            if not w.raised: w.deck = w.ground + .05
            else: s.decks[w.key] = [w.s, w.p, w.deck]
        s.track = ways; seen = [w for w in ways if hide is None or w.g.difference(hide).length > .15 * w.g.length]; s.add(dress(seen, b['name'], s.height, ways, rail=True)); s.walled.update({w.key: 0. for w in seen if w.raised and w.br}); s.clear += [w.g.buffer(4) for w in ways if w.raised]
        s.report2 = [(w.key, w.br, round(w.g.length), round(float((w.deck - w.ground).max()), 1), round(float(np.abs(np.diff(w.deck) / np.diff(w.s)).max() * 100), 1)) for w in ways if w.raised]

    def chosen(s, b):
        P, C, W, names = s.model(b['model']); k = np.ones(len(P), bool); mid = P.mean(1)
        if 'parts' in b: k &= np.array([bool(re.search(b['parts'], v)) for v in names])[W]
        if 'x' in b: k &= (mid[:, 0] > b['x'][0]) & (mid[:, 0] < b['x'][1])
        if 'n' in b: k &= (mid[:, 1] > b['n'][0]) & (mid[:, 1] < b['n'][1])
        for x, n, r in b.get('skip', []): k &= np.hypot(mid[:, 0] - x, mid[:, 1] - n) > r
        if 'over' in b: k &= P[..., 2].max(1) > b['over']
        P, C = P[k].copy(), C[k]; P[..., :2] -= b.get('origin', [0, 0])
        if 'flat' in b: P[..., 2] = b['flat']
        if b.get('sit'): P[..., 2] -= P[..., 2].min()
        return P, C
    def turned(s, b, P):
        t = math.radians(b.get('turn', 0)); c, d = math.cos(t), math.sin(t); k = np.array(b.get('scale', [1, 1, 1]), float); Q_ = P * k; return np.stack([Q_[..., 0] * c + Q_[..., 1] * d, -Q_[..., 0] * d + Q_[..., 1] * c, Q_[..., 2]], -1)
    def around(s, b):
        P = s.turned(b, s.chosen(b)[0]); x, n = (float(v) for v in s.fwd(b['at'][1], b['at'][0])); return shapely.affinity.translate(shapely.MultiPoint(P[..., :2].reshape(-1, 2)).minimum_rotated_rectangle, x, n)

    def place(s, b):
        P, C = s.chosen(b); made = np.full(len(P), PLAIN if b.get('plain') else MATT, 'u1'); lit = [tuple(int(v[i:i + 2], 16) for i in (0, 2, 4)) for v in b.get('lit', [])]
        for v in lit: made[(np.abs(C.astype(int) - v) <= 2).all(1)] = SIGN
        C = np.column_stack([C, made])
        if 'along' in b:  # laid end to end along a line, a little stretched to come out even
            L = s.line(b['along'])
            if 'beds' in b:  # what stood on them stands on the ground
                far = np.abs(P[..., 0]); flat = (far.max(1) > b['beds'] + .1) & (P[..., 2].max(1) < .25); s.beds.append((L, b['beds'], float(far[flat].max()) if flat.any() else b['beds'])); top = P[flat][..., 2].max() if flat.any() else 0.; P[far.min(1) > b['beds'], :, 2] -= top; P, C = P[~flat], C[~flat]
            P, C = finer(P, C, 9, (0, 1, 0)); long = float(np.ptp(P[..., 1])); n = max(1, round(L.length / long)); f = L.length / n / long; low = P[..., 1].min(); P = np.concatenate([np.stack([P[..., 0], (P[..., 1] - low + i * long) * f, P[..., 2]], -1) for i in range(n)]); C = np.tile(C, (n, 1)); q = P[..., 1].clip(0, L.length).ravel()
            a, d = (shapely.get_coordinates(shapely.line_interpolate_point(L, np.clip(q + e, 0, L.length))) for e in (0, 1)); e = shapely.get_coordinates(shapely.line_interpolate_point(L, np.clip(q - 1, 0, L.length))); d = d - e; d /= np.hypot(*d.T)[:, None]; xy = a + np.column_stack([d[:, 1], -d[:, 0]]) * P[..., 0].ravel()[:, None]; P = np.concatenate([xy.reshape(-1, 3, 2), P[..., 2:]], -1); x = n_ = 0.
        else: x, n_ = (float(v) for v in s.fwd(b['at'][1], b['at'][0]))
        if b.get('loose'):  # the stones go where the scale puts them and keep a size of their own
            k = stones(P); m = k.max() + 1; count = np.bincount(k, minlength=m)[:, None]; mid = np.stack([np.bincount(k, P[..., a].mean(1), m) for a in (0, 1)], -1) / count; low = np.full(m, 1e9); np.minimum.at(low, k, P[..., 2].min(1)); high = np.full(m, -1e9); np.maximum.at(high, k, P[..., 2].max(1)); t = s.turned({**b, 'scale': [1, 1, 1]}, np.concatenate([P[..., :2] - mid[k][:, None], (P[..., 2] - low[k][:, None])[..., None]], -1)) * b['loose']
            c = s.turned(b, np.column_stack([mid, np.zeros(m)])); c[:, 0] += x; c[:, 1] += n_; g = s.lies(c[:, 0], c[:, 1]); slope = np.max([np.abs(s.height(c[:, 0] + a, c[:, 1] + e) - g) for a, e in ((25, 0), (-25, 0), (0, 25), (0, -25))], axis=0) / 25; keep = slope > b.get('steep', 0); t[..., :2] += c[k][:, None, :2]; t[..., 2] += (g - .58 * (high - low) * b['loose'])[k][:, None]; P, C = t[keep[k]], C[keep[k]]
        elif b.get('lay'):
            if 'along' not in b: P = s.turned(b, P); P[..., 0] += x; P[..., 1] += n_
            P, C = finer(P, C, 6); P = np.concatenate([P[..., :2], (P[..., 2] + s.lies(P[..., 0], P[..., 1]) + b.get('lift', 0))[..., None]], -1)
        else:
            if 'rail' in b:  # its tracks at the height of the real ones
                h = [float(np.interp(w.g.project(c), w.s, w.deck)) for c in [Point(x, n_)] for w in s.track if w.raised and w.g.distance(c) < 14]; b = {**b, 'levels': [[0, 0], [b['rail'], max(2.5, float(np.mean(h)) - float(s.height(x, n_)))]]} if h else b
            if 'levels' in b: a = np.array(b['levels'], float); P[..., 2] = np.where(P[..., 2] > a[-1, 0], P[..., 2] - a[-1, 0] + a[-1, 1], np.interp(P[..., 2], a[:, 0], a[:, 1]))
            P = s.turned(b, P); foot = shapely.affinity.translate(shapely.MultiPoint(P[..., :2].reshape(-1, 2)).convex_hull, x, n_); e = shapely.get_coordinates(foot.segmentize(8)); z = b['z'] if 'z' in b else float(np.percentile(s.lies(e[:, 0], e[:, 1]), b.get('stand', 60))); P[..., 0] += x; P[..., 1] += n_; P[..., 2] += z + b.get('lift', 0)
            P[..., 2] = np.where(P[..., 2] < z + b.get('lift', 0) + .06, P[..., 2] - b.get('deep', .6), P[..., 2])
        if 'tint' in b: C = C.copy(); C[:, :3] = np.round(C[:, :3] * (1 - b['tint'][1]) + np.array(ink(b['tint'][0])) * b['tint'][1])
        if 'trees' in b: s.planted.append((s.line(b['along']).buffer(9), {'palm': 3, 'date palm': 11}[b['trees']]))
        piece = Piece(b['name'], P, C[:, :3], C[:, 3]); s.add(piece, None if b.get('quiet') else b['name'])
        if b.get('instead') or b.get('clear'): g = piece.foot().buffer(1).simplify(.5); s.clear.append(g); s.instead += [g] if b.get('instead') else []

    # -------------------------------------------------------------- for the bake
    def marks(s, tx, ty):
        """What stands in a tile, as landmarks.sections takes it."""
        got = s.tiles.get((tx, ty)) if s.on else None
        if not got: return []
        P, C = np.concatenate([p for _, p, _ in got]), np.concatenate([c for _, _, c in got]); nn = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]); l = np.linalg.norm(nn, axis=1); k = l > 1e-6; P, C, nn = P[k], C[k], nn[k] / l[k][:, None]; z = float(P[..., 2].min()); at = np.array([tx * 1000 + 500, ty * 1000 + 500, z])
        V = np.column_stack([np.round((P - at).reshape(-1, 3) * 64), np.round(np.repeat(nn, 3, 0) * 127), np.repeat(C, 3, 0)]).astype('i4'); V, i = np.unique(V, axis=0, return_inverse=True); m = type('Mark', (), {})(); m.name = ''; m.of = sorted({n for n, _, _ in got if n}); m.x, m.n, m.z = at; m.p = V[:, :3] / 64; m.nn = V[:, 3:6] / 127; m.c = np.column_stack([V[:, 6:], np.zeros(len(V), int)]).astype('u1'); m.i = i.reshape(-1, 3).astype('u4'); m.move = np.zeros((0, 3)); m.secs = 0.; m.top = float(m.p[:, 2].max())
        return [m]
    def named(s, tx, ty): return [b for b in s.boxes if math.floor((b[0] + b[2]) / 2000) == tx and math.floor((b[1] + b[3]) / 2000) == ty] if s.on else []
    def blocks(s):
        """The 4 km squares with anything of it in them."""
        t = {(x // 4, y // 4) for x, y in s.tiles} if s.on else set()
        for g, r in surveyed(s.spec, s.fwd) if s.on else []: a, b, c, d = g.bounds; t |= {(i, j) for i in range(math.floor((a - r) / 4000), math.floor((c + r) / 4000) + 1) for j in range(math.floor((b - r) / 4000), math.floor((d + r) / 4000) + 1) if g.distance(shapely.box(i * 4000, j * 4000, i * 4000 + 4000, j * 4000 + 4000)) < r}
        for c in s.crossings: a = np.floor(np.array(c.paved.bounds) / 4000).astype(int); t |= {(int(x), int(y)) for x in range(a[0], a[2] + 1) for y in range(a[1], a[3] + 1)}
        for _, p, _ in s.decks.values(): t |= {(int(a), int(b)) for a, b in np.unique(np.floor(p / 4000), axis=0)}
        return sorted(t)
    def keep(s, file):
        """The decks, for shapes.py."""
        near = shapely.STRtree([LineString(p) for k, (a, p, z) in s.decks.items() if k[0] == 'r']); low = [r[0] for k, r in enumerate(s.roads) if ('r', k) not in s.decks and not r[3] and r[1] <= 7 and len(near.query(r[0], predicate='dwithin', distance=25))]  # and the streets beside them, so that a bus there stays on the ground
        pickle.dump([(k[0], LineString(p), a, z) for k, (a, p, z) in s.decks.items()] + [('r', g, None, None) for g in low], open(file, 'wb'))

if __name__ == '__main__':
    from geo import CITY_DIR
    files = {f[:-4].lower(): os.path.join(d, f) for d, _, fs in os.walk(sys.argv[1]) for f in fs if f.lower().endswith('.glb')}; os.makedirs(f'{CITY_DIR}/infrastructure', exist_ok=True); spec = json.load(open(f'{CITY_DIR}/infrastructure.json', encoding='utf8')); total = 0
    for m in sorted({b['model'] for v in ('bridges', 'places') for b in spec.get(v, [])}):
        d = pack(files[m]); used = [b for b in spec.get('places', []) if b['model'] == m]; pick = None if any(b['model'] == m for b in spec.get('bridges', [])) or any('parts' not in b for b in used) else '|'.join(b['parts'] for b in used)
        if pick: k = np.array([bool(re.search(pick, v)) for v in d['names']])[d['part']]; v, i = np.unique(d['i'][k], return_inverse=True); d.update(p=d['p'][v], i=i.reshape(-1, 3).astype('u4'), c=d['c'][k], part=d['part'][k])  # only the parts in use
        out = f'{CITY_DIR}/infrastructure/{m}.npz'; np.savez_compressed(out, **d); total += os.path.getsize(out); print(f"{m}: {len(d['i'])} triangles, {os.path.getsize(out) // 1024} KB")
    print(f'{total / 1e6:.2f} MB in all')
