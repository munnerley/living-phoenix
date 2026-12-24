"""What the laser survey and the aerial photo say of each tree beyond its place and its size: how green and how bright its crown is, how
full it stays toward the top, and whether it is a tree at all. A cable strung high over the ground comes back from the laser as a row of
tall thin "trees"; seen from above it is a straight line, which no crown is."""
import numpy as np

REACH = 10   # half metres around a trunk that are looked at
_y, _x = np.mgrid[-REACH:REACH + 1, -REACH:REACH + 1] * .5
_far = np.hypot(_x, _y)
# The ordinary crown of each model (web/src/engine/treemodels.ts, in its order): infrared greenness and brightness of its greenest half, and the
# height of its middle leaf over its top. What is told of a tree is how far it is from its own kind's: photos are taken at one hour of one season.
GREEN = np.array([.30, .19, .15, .25, .16, .23, .31, .23, .25, .28, .24, .26, .17]); LIGHT = np.array([.34, .37, .36, .37, .38, .36, .33, .38, .35, .35, .39, .38, .39]); FULL = np.array([.78, .80, .74, .87, .73, .76, .78, .83, .79, .76, .75, .82, .75])
SPREAD = (0.096, 0.056, 0.118)

def model(kind, look): return np.where(look > 0, 6 + look, np.where((kind == 0) | (kind == 6), 0, np.where(kind == 7, 6, kind))).astype(int)

# As tall as each model is let grow, in metres, and as wide from the trunk. Where a small plant on a city's list stands under a bigger tree, the laser
# gives it the height of what is above it; and a "shrub" of nine metres that is on no list was a tree all along.
TALL = np.array([24., 4.5, 12., 27., 10.5, 13., 26., 20., 32., 11., 7., 20., 10.]); WIDE = np.array([11., 2.4, 1.2, 3.2, 6.5, 8., 6., 4., 9., 6., 4., 2., 6.])

def sized(pts, seed, wild=None):
    """Trees as rows of x, n, height, kind + 8 * look, crown radius and how they are known (1 on a list, 2 kind estimated), with none bigger than its kind grows. Where no shade
    tree grows (wild, a flag for each) one that is too tall keeps its kind: the laser's height there is of a rock, a pole or a mast."""
    rng = np.random.default_rng(seed); pts = pts.copy(); told = pts[:, 4] > 0; m = model(pts[:, 3].astype(int) % 8, pts[:, 3].astype(int) // 8); high = pts[:, 2] > TALL[m]
    guess = told & high & (pts[:, 5] == 2) & np.isin(m, (1, 2, 4, 5, 9, 10, 12)) & (True if wild is None else ~wild); pts[guess, 3] = np.where(pts[guess, 2] > 17, 6 + 8 * 2, np.where((pts[guess, 2] < 9) & (m[guess] == 1), 5, 0))  # by its height a eucalyptus, a mesquite or a shade tree
    m = model(pts[:, 3].astype(int) % 8, pts[:, 3].astype(int) // 8); high = told & (pts[:, 2] > TALL[m]); pts[high, 2] = TALL[m[high]] * rng.uniform(.62, 1., high.sum())
    pts[told, 4] = np.minimum(pts[told, 4], WIDE[m[told]]); return pts

def _windows(grid, r, c, k):
    g = np.pad(grid, ((k, k), (k, k)) + ((0, 0),) * (grid.ndim - 2), mode='edge'); d = np.arange(2 * k + 1); return g[r[:, None, None] + d[None, :, None], c[:, None, None] + d[None, None, :]]

def measure(x, n, h, rad, over, photo):
    """x and n are metres within the tile, "over" is height above the ground in half metres and "photo" red, green, blue and infrared in metres, both
    with rows from the south. Returns greenness, brightness, fullness (nan where not known) and whether it is a cable."""
    N = len(x); green, light, full, cable = np.full(N, np.nan), np.full(N, np.nan), np.full(N, np.nan), np.full(N, np.nan)
    for a in range(0, N, 1024):
        s = slice(a, a + 1024); R = np.clip(rad[s], 1., 5.)[:, None, None]
        if over is not None:
            w = _windows(over, np.clip((n[s] * 2).astype(int), 0, 1999), np.clip((x[s] * 2).astype(int), 0, 1999), REACH); H = h[s][:, None, None]; w = np.nan_to_num(w)
            q = (w > H * .55) & (_far <= 5); m = q.sum((1, 2)).clip(1); mx, my = (q * _x).sum((1, 2)) / m, (q * _y).sum((1, 2)) / m
            xx, yy, xy = (q * _x ** 2).sum((1, 2)) / m - mx ** 2, (q * _y ** 2).sum((1, 2)) / m - my ** 2, (q * _x * _y).sum((1, 2)) / m - mx * my
            t, d = (xx + yy) / 2, np.sqrt(((xx - yy) / 2) ** 2 + xy ** 2); line = (h[s] > 8) & (t + d > 2.45 ** 2) & (t - d < .85 ** 2) & (m > 12); cable[s] = np.where(line, .5 * np.arctan2(2 * xy, xx - yy), np.nan)
            c = np.where((_far <= R) & (w > H * .3) & (w < H * 1.15), w / H, np.nan); ok = np.isfinite(c).sum((1, 2)) >= 5; full[s] = np.where(ok, np.nanmedian(np.where(ok[:, None, None], c, 0).reshape(len(ok), -1), 1), np.nan)
        if photo is not None:
            p = _windows(photo, np.clip(n[s].astype(int), 0, 999), np.clip(x[s].astype(int), 0, 999), 4).astype('f4') / 255; yy, xx = np.mgrid[-4:5, -4:5]; near = np.hypot(xx, yy) <= np.maximum(R * .85, 1.)
            v = np.where(near, (p[..., 3] - p[..., 0]) / (p[..., 3] + p[..., 0]).clip(.02), -9).reshape(len(p), -1); o = np.argsort(-v, 1); k = near.reshape(len(p), -1).sum(1); keep = np.arange(v.shape[1]) < np.maximum(1, k // 2)[:, None]
            l = p[..., :3].mean(-1).reshape(len(p), -1); green[s] = (np.take_along_axis(v, o, 1) * keep).sum(1) / keep.sum(1); light[s] = (np.take_along_axis(l, o, 1) * keep).sum(1) / keep.sum(1)
    if (i := np.flatnonzero(np.isfinite(cable))).size:  # a cable goes on: another piece of it lies further along the same line, running the same way
        from scipy.spatial import cKDTree
        P = np.stack([x[i], n[i]], 1); near = cKDTree(P).query_pairs(60, output_type='ndarray'); a, b = near[:, 0], near[:, 1]; go = P[b] - P[a]; dist = np.hypot(*go.T).clip(.1); w = np.arctan2(go[:, 1], go[:, 0])
        off = lambda q: np.abs(np.sin(w - cable[i[q]])) * dist; ok = (off(a) < 1.5 + dist * .06) & (off(b) < 1.5 + dist * .06) & (dist > 3); row = np.zeros(len(i), bool); row[a[ok]] = row[b[ok]] = True; cable[i[~row]] = np.nan
    return green, light, full, np.isfinite(cable)

def pack(m, green, light, full):
    """Two bytes a tree, as seenOf() in treemodels.ts reads them: 1 + greenness in 15 steps x 16 + brightness in 16, then fullness. 0 is not known."""
    at = lambda v, mid, s: np.clip(.5 + (np.nan_to_num(v, nan=0) - mid) / (4 * s), 0, 1); g, l = at(green, GREEN[m], SPREAD[0]), at(light, LIGHT[m], SPREAD[1]); f = np.where(np.isfinite(full), at(full, FULL[m], SPREAD[2]), .5)
    return np.stack([np.where(np.isfinite(green), 1 + np.round(g * 14) * 16 + np.round(l * 15), 0), np.round(f * 255)], 1).astype('u1')
