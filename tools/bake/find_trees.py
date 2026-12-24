"""Every tree a laser survey (fetch_lidar.py) and an aerial photograph (fetch_aerial.py) show, where it stands, as tall and as
wide as it is. A tree the city has surveyed (fetch_trees.py) gives its crown a species; what the rest are is judged from
their height, width, shape and colour by a model that has learned from those that are known. That is an estimate, and marked as one.
  find_trees.py <geo folder> "x0,y0,x1,y1;..."     boxes of tile numbers; writes trees/found.npz
    trees   x, n, height, kind, look, crown radius, how it is known (1 seen and surveyed, 2 seen, kind estimated, 3 surveyed and green, too small for the laser)
    tiles   the tiles searched: nothing else is to be planted there but desert scrub"""
import sys, os, json, time, numpy as np, shapely
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from geo import *
from scipy import ndimage
from scipy.spatial import cKDTree
from skimage.segmentation import watershed
from rasterio.features import rasterize
from rasterio.transform import Affine
from aerial import Photos
from fetch_aerial import boxes
from fetch_trees import KINDS, LOOKS
M = 15  # metres borrowed from the tiles around, so that a crown on an edge is seen whole
FEATURES = ['height', 'radius', 'slender', 'peak', 'rough', 'full', 'ndvi', 'red', 'green', 'blue', 'infrared', 'warm', 'bright']
def patch(get, tx, ty, k):
    """A square of a tile and its margin at k cells a metre, from per-tile arrays; NaN where a neighbour is missing."""
    T, m = 1000 * k, M * k; a = get(tx, ty); out = np.full((T + 2 * m, T + 2 * m) + a.shape[2:], np.nan, 'f4')
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            b = a if not (dx or dy) else get(tx + dx, ty + dy)
            if b is None: continue
            c0, r0 = m + dx * T, m - dy * T; ra, rb, ca, cb = max(r0, 0), min(r0 + T, T + 2 * m), max(c0, 0), min(c0 + T, T + 2 * m); out[ra:rb, ca:cb] = b[ra - r0:rb - r0, ca - c0:cb - c0]
    return out
def tile(a):
    G, tx, ty, roofs, K = a; f = lambda x, y: f'{G}/lidar/{x}_{y}.npz'
    if not os.path.exists(f(tx, ty)): return None
    P = Photos(G + '/aerial')
    if P.get(tx, ty) is None: return None
    def tall(x, y):
        if not os.path.exists(f(x, y)): return None
        d = np.load(f(x, y)); return d['top'] / 100. - np.kron(d['ground'] / 100., np.ones((2, 2)))
    H = np.nan_to_num(patch(tall, tx, ty, 2)); C = patch(P.get, tx, ty, 1) / 255.; C = np.nan_to_num(C)
    nd = (C[..., 3] - C[..., 0]) / np.maximum(C[..., 3] + C[..., 0], .05); up = lambda z: np.kron(z, np.ones((2, 2), 'f4')); green = up(ndimage.maximum_filter(ndimage.uniform_filter(nd, 3), 3))
    at = Affine(.5, 0, tx * 1000 - M, 0, -.5, (ty + 1) * 1000 + M); R = rasterize([(shapely.from_wkb(w), 1) for w in roofs], out_shape=H.shape, transform=at, dtype='u1').astype(bool) if roofs else np.zeros(H.shape, bool)
    # how green it is where the surveys put a tree
    kr, kc = np.clip(((ty + 1) * 1000 + M - K[:, 1]).astype(int), 1, len(nd) - 2), np.clip((K[:, 0] - tx * 1000 + M).astype(int), 1, len(nd) - 2); live = ndimage.maximum_filter(nd, 3)[kr, kc] if len(K) else np.zeros(0, 'f4')
    R = ndimage.binary_dilation(R, iterations=1); on = up(ndimage.uniform_filter(nd, 3))
    leaf = (H > 1.8) & (H < 40) & np.where(R, on > .24, green > .07); leaf = ndimage.binary_opening(ndimage.binary_closing(leaf, np.ones((3, 3))), np.ones((3, 3)))
    S = ndimage.gaussian_filter(ndimage.grey_closing(np.where(leaf, H, 0), 5), 1.8)  # pulses fall through leaves: close the crown over them
    # the tops: higher than all within reach, and a tall broad tree reaches further than a short one
    top = np.zeros(H.shape, bool)
    for lo, hi, r in ((1.2, 4, 4), (4, 7, 6), (7, 50, 7)):
        y, x = np.ogrid[-r:r + 1, -r:r + 1]; mx = ndimage.maximum_filter(S, footprint=x * x + y * y <= r * r + 1); top |= (S == mx) & (S > lo) & (S <= hi)
    lab, n = ndimage.label(top)
    if not n: return tx, ty, np.zeros((0, 2 + len(FEATURES)), 'f4'), live
    W = watershed(-S, lab, mask=leaf)  # each crown runs down from its top to where the next begins
    ids = np.arange(1, n + 1); area = np.bincount(W.ravel(), minlength=n + 1)[1:] / 4.; ok = area >= 3.2
    yx = np.array(ndimage.center_of_mass(np.ones(H.shape, 'u1'), W, ids)); pk = np.array(ndimage.center_of_mass(top, lab, ids)); yx = np.where(np.isfinite(yx), .5 * yx + .5 * pk, pk)
    hi = ndimage.maximum(np.where(leaf, H, 0), W, ids); mean = ndimage.mean(H, W, ids); sd = ndimage.standard_deviation(H, W, ids); rad = np.sqrt(area / np.pi)
    far = np.hypot(*(np.indices(H.shape) - np.array([np.r_[0, pk[:, 0]][W], np.r_[0, pk[:, 1]][W]]))) / 2; reach = np.maximum(ndimage.maximum(far, W, ids), .5)
    by = ndimage.mean(ndimage.binary_dilation(R, iterations=5), W, ids) > .15; hi = np.where(by & (hi > 18), 8., np.minimum(hi, 32.))  # against a tall wall its height cannot be told from the wall's: a common one, then
    col = [ndimage.mean(up(C[..., b]), W, ids) for b in range(4)]; g = ndimage.mean(up(nd), W, ids); br = sum(col[:3]) / 3; ok &= g > .06
    x, nn = tx * 1000 - M + yx[:, 1] / 2, (ty + 1) * 1000 + M - yx[:, 0] / 2
    F = np.column_stack([x, nn, hi, rad, hi / np.maximum(rad, .6), mean / np.maximum(hi, 1), sd, rad / reach, g, *col, col[0] - col[2], br])
    return tx, ty, F[ok & (x >= tx * 1000) & (x < tx * 1000 + 1000) & (nn >= ty * 1000) & (nn < ty * 1000 + 1000)].astype('f4'), live
if __name__ == '__main__':
    from multiprocessing import Pool
    import duckdb, collections
    G, T = sys.argv[1], boxes(sys.argv[2] if len(sys.argv) > 2 else ''); t0 = time.time(); say = lambda *a: print(f'[{time.time() - t0:5.1f}]', *a, flush=True)
    b = shapely.from_wkb([bytes(r[0]) for r in duckdb.connect().execute(f"select wkb from '{G}/overture/building.parquet'").fetchall()]); c = shapely.get_coordinates(shapely.centroid(b)); cx, cn = fwd(c[:, 0], c[:, 1]); want = set(T); near = collections.defaultdict(list)
    for k, t in enumerate(zip((cx // 1000).astype(int), (cn // 1000).astype(int))):
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                u = (t[0] + dx, t[1] + dy)
                if u in want and (not (dx or dy) or abs(cx[k] - (u[0] + .5) * 1000) < 600 and abs(cn[k] - (u[1] + .5) * 1000) < 600): near[u].append(k)
    known_ = np.load(G + '/trees/trees.npy'); at = collections.defaultdict(list)
    for k, t in enumerate(zip((known_[:, 0] // 1000).astype(int).tolist(), (known_[:, 1] // 1000).astype(int).tolist())): at[t].append(k)
    jobs = [(G, *t, [shapely.to_wkb(to_local(b[k])) for k in near[t]], known_[at[t]] if t in at else known_[:0]) for t in T]; say(len(T), 'tiles')
    with Pool(8) as p: res = [r for r in p.imap_unordered(tile, jobs) if r]
    F = np.concatenate([r[2] for r in res]); green = {r[:2] for r in res}; K = np.concatenate([known_[at[r[:2]]] for r in res if r[:2] in at] or [known_[:0]]); lush = np.concatenate([r[3] for r in res if r[:2] in at] or [np.zeros(0)]); say(len(F), 'crowns in', len(res), 'tiles')
    # the city's own surveys, each tree to the nearest crown it can belong to, tallest claim first
    # Surveys often place a tree by its address, some metres off: take pairs up to 8 m apart, nearest first, a palm preferring a crown shaped like one. Only the close pairs teach.
    X = F[:, 2:]; d, i = cKDTree(F[:, :2]).query(K[:, :2], k=8, distance_upper_bound=8.)
    a = np.repeat(np.arange(len(K)), 8); d, i = d.ravel(), i.ravel(); ok = np.isfinite(d); a, d, i = a[ok], d[ok], i[ok]; palm = K[a, 3] == KINDS.index('palm'); like = X[i, 2] > 3.6; cost = d + 3 * (palm != like) + .15 * np.abs(K[a, 2] - X[i, 0])
    who = np.full(len(F), -1); has = np.zeros(len(K), bool)
    for q in np.argsort(cost):
        if who[i[q]] < 0 and not has[a[q]]: who[i[q]] = a[q]; has[a[q]] = True
    known = who >= 0; teach = np.zeros(len(F), bool); d1, i1 = cKDTree(F[:, :2]).query(K[:, :2]); d2, k2 = cKDTree(K[:, :2]).query(F[:, :2]); own = np.full(len(F), -1); near1 = (i1[k2] == np.arange(len(F))) & (d2 < 2.5); teach[near1] = True; own[near1] = k2[near1]
    code = K[:, 3].astype(int) * 10 + K[:, 4].astype(int); say(len(K), 'surveyed there,', int(known.sum()), 'matched to a crown,', int(teach.sum()), 'closely')
    from sklearn.ensemble import RandomForestClassifier
    y = code[own[teach]]; block = (F[teach, 0] // 500).astype(int) * 7919 + (F[teach, 1] // 500).astype(int) * 104729; test = block % 5 == 0; mk = lambda: RandomForestClassifier(400, min_samples_leaf=4, max_features=5, n_jobs=8, random_state=1)
    Z = X[teach]; m = mk().fit(Z[~test], y[~test]); g = m.predict(Z[test]); t = y[test]; nm = lambda c: LOOKS[c % 10] or KINDS[c // 10]
    say(f'on {test.sum()} surveyed trees in blocks kept apart, the kind is right for {100 * (g // 10 == t // 10).mean():.0f}% (always guessing the commonest: {100 * (t // 10 == np.bincount(y // 10).argmax()).mean():.0f}%)')
    for c in np.unique(t // 10): say(f'   {KINDS[c]:10s} {(t // 10 == c).sum():5d} trees, found {100 * (g[t // 10 == c] // 10 == c).mean():3.0f}%, right when said {100 * (t[g // 10 == c] // 10 == c).mean() if (g // 10 == c).any() else 0:3.0f}%')
    m = mk().fit(Z, y); cls = m.classes_; rng = np.random.default_rng(7)
    # a sure call stands; an unsure one is drawn by its odds, so that the mix of a street stays true
    pick = np.zeros(len(F), int)
    for a in range(0, len(F), 500000):
        pr = m.predict_proba(X[a:a + 500000]); pr = np.where(pr.max(1, keepdims=True) > .6, pr == pr.max(1, keepdims=True), pr); cum = np.cumsum(pr, 1); pick[a:a + 500000] = cls[np.minimum((rng.uniform(0, 1, (len(pr), 1)) * cum[:, -1:] > cum).sum(1), len(cls) - 1)]
    pick[known] = code[who[known]]; out = [np.column_stack([F[:, :3], pick // 10, pick % 10, F[:, 3], np.where(known, 1, 2)])]
    left = np.setdiff1d(np.arange(len(K)), who[known]); q = K[left]; dd = cKDTree(F[:, :2]).query(q[:, :2])[0]
    live = ((lush[left] > .1) | (q[:, 3] == KINDS.index('saguaro'))) & (dd > 2.5)
    s = q[live]; out.append(np.column_stack([s[:, 0], s[:, 1], np.where(s[:, 3] == KINDS.index('saguaro'), s[:, 2], np.minimum(s[:, 2], 4.5)), s[:, 3], s[:, 4], np.zeros(len(s)), np.full(len(s), 3)])) if len(s) else None
    A = np.concatenate(out); say(len(A), 'trees:', {f'{v}': int((A[:, 6] == k).sum()) for k, v in ((1, 'seen and surveyed'), (2, 'seen, kind estimated'), (3, 'surveyed, small'))}, 'surveyed but gone', int(len(q) - live.sum()))
    say({nm(int(c)): int(n) for c, n in zip(*np.unique(A[:, 3] * 10 + A[:, 4], return_counts=True))})
    np.savez_compressed(G + '/trees/found.npz', trees=A.astype('f4'), tiles=np.array(sorted(green), 'i4'), features=np.array(FEATURES))
