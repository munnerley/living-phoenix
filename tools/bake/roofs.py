"""Buildings as a laser survey (fetch_lidar.py) found them: how high each roof is, whether it is flat or pitched and which way, how
a large one steps up, and, for the few that bake.json calls "measured", the whole surface as it stands."""
import os, numpy as np, shapely
from scipy import ndimage
from scipy.spatial import Delaunay
from rasterio.features import shapes
from rasterio.transform import Affine
from skimage.segmentation import watershed

class Heights:
    def __init__(s, *folders, tile=1000): s.dirs, s.tile, s.kept = [f for f in folders if os.path.isdir(f)], tile, {}
    def get(s, tx, ty):
        if (tx, ty) not in s.kept:
            if len(s.kept) > 12: s.kept.pop(next(iter(s.kept)))
            f = next((f for d in s.dirs if os.path.exists(f := f'{d}/{tx}_{ty}.npz')), None); s.kept[(tx, ty)] = None
            if f: d = np.load(f); s.kept[(tx, ty)] = (d['top'].astype('f4') / 100 + float(d['base']), d['ground'].astype('f4') / 100 + float(d['base']))
        return s.kept[(tx, ty)]
    def at(s, x, n):
        """The top and the bare earth at each point, NaN off the survey."""
        x, n = np.asarray(x, 'f8'), np.asarray(n, 'f8'); T = s.tile; tx, ty = np.floor(x / T).astype(int), np.floor(n / T).astype(int); top, low = np.full(x.shape, np.nan, 'f4'), np.full(x.shape, np.nan, 'f4')
        for a, b in set(zip(tx.ravel().tolist(), ty.ravel().tolist())):
            g = s.get(a, b)
            if g is None: continue
            m = (tx == a) & (ty == b); u, v = x[m] - a * T, (b + 1) * T - n[m]
            for out, G in ((top, g[0]), (low, g[1])): k = len(G); out[m] = G[np.clip((v * k / T).astype(int), 0, k - 1), np.clip((u * k / T).astype(int), 0, k - 1)]
        return top, low

def frame(c):
    """A building's own axes, from the corners of its box: the centre, along, across."""
    a = c[1] - c[0]; a = a / max(np.hypot(*a), 1e-6); return c.mean(0), a, np.array([-a[1], a[0]])
def steps(h, cell, area):
    """The heights at which a roof steps up, lowest first."""
    cuts = []; least = max(30., .035 * area) / cell / cell
    def cut(v, deep):
        if deep > 2 or len(v) < 2 * least: return
        q, e = np.histogram(v, 64); m = (e[1:] + e[:-1]) / 2; w = np.cumsum(q); s = np.cumsum(q * m); W, S = w[-1], s[-1]
        with np.errstate(all='ignore'): b = np.nan_to_num((S * w - s * W) ** 2 / (w * (W - w)))
        b[(w < least) | (W - w < least)] = 0; i = int(b.argmax())
        if b[i] <= 0: return
        t = e[i + 1]; lo, hi = v[v <= t], v[v > t]
        if len(lo) < least or len(hi) < least or np.median(hi) - np.median(lo) < max(2.2, .07 * v.max()): return
        cuts.append(t); cut(lo, deep + 1); cut(hi, deep + 1)
    cut(h, 0); return sorted(cuts)
def measure(H, p, box):
    """How a footprint is roofed, in metres above its lowest ground: ('pitched', corners, eave, ridge, hip) or
    ('flat', [(polygon, from, to), ...]) from the bottom up, or None where the survey shows no building."""
    c, a, b, _ = box; area = p.area; o, U, V = frame(c); cell = float(np.clip(np.sqrt(area) / 60, .5, 2.)); nu, nv = int(np.ceil(a / cell)) + 2, int(np.ceil(b / cell)) + 2
    u, v = (np.arange(nu) - (nu - 1) / 2) * cell, (np.arange(nv) - (nv - 1) / 2) * cell; uu, vv = np.meshgrid(u, v); X, N = o[0] + uu * U[0] + vv * V[0], o[1] + uu * U[1] + vv * V[1]
    inside = shapely.contains_xy(p, X.ravel(), N.ravel()).reshape(X.shape); core = shapely.contains_xy(p.buffer(-min(1.2, b / 6)), X.ravel(), N.ravel()).reshape(X.shape)
    if core.sum() < 8: core = inside
    top, low = H.at(X, N); ok = core & np.isfinite(top)
    if ok.sum() < 8 or ok.sum() < .8 * core.sum(): return None
    h = top - low[ok].min(); up = top - low > 1.9
    if up[ok].mean() < .5: return None
    if area < 900 and area / max(a * b, 1) > .55 and b > 4:
        m = ok & up; y = h[m]; au, av = np.abs(uu[m]), np.abs(vv[m]); best = (y.std() if len(y) else 9, None); flat = np.abs(y - np.median(y)); k0 = flat < max(1.5, 3 * np.median(flat)); s0 = y[k0].std()
        for kind, d in (('long', av / (b / 2)), ('short', au / (a / 2)), ('hip', np.maximum(av, au - (a - b) / 2) / (b / 2))):
            if k0.sum() < 12: break  # too few readings to tell a slope
            k = k0.copy()
            for _ in range(2):
                if k.sum() < 12: break
                A = np.column_stack([np.ones(k.sum()), -d[k]]); f = np.linalg.lstsq(A, y[k], rcond=None)[0]; e = y - f[0] + f[1] * d; k = np.abs(e) < max(.6, 2.5 * np.median(np.abs(e)))
            if k.sum() < .6 * len(y): continue
            r = float(e[k].std()); run = a / 2 if kind == 'short' else b / 2
            if f[1] > .8 and .1 < f[1] / run < 1.3 and r < .72 * max(s0, .3) and r < best[0]: best = (r, kind, float(f[0]), float(f[1]))
        if best[1]:
            _, kind, ridge, fall = best; eave = max(2.2, ridge - fall)
            if ridge - eave > .7: return 'pitched', np.roll(c, -1, axis=0) if kind == 'short' else c, eave, ridge, min(.49, b / 2 / a) if kind == 'hip' else 0.
    hs = ndimage.median_filter(np.where(np.isfinite(h) & inside, h, np.median(h[ok])), 5 if min(nu, nv) > 14 else 3); whole = float(np.median(h[ok & up]))
    cuts = steps(hs[ok], cell, area) if area > 140 else []
    if not cuts: return 'flat', [(p, 0., max(2.4, whole))]
    out, z = [], 0.; cls = np.digitize(hs, cuts); L = [float(np.median(hs[ok & (cls == k)])) if (ok & (cls == k)).any() else None for k in range(len(cuts) + 1)]
    start = 1 if L[0] is None or L[0] < 2.2 else 0
    for k in range(start, len(L)):
        if L[k] is None or L[k] - z < 1.: continue
        if k == 0: out.append((p, 0., L[0])); z = L[0]; continue
        g = ndimage.binary_opening(np.pad(inside & (cls >= k), 1), np.ones((3, 3)))[1:-1, 1:-1]; got = False
        for sh, val in shapes(g.astype('u1'), mask=g, connectivity=4):
            q = shapely.geometry.shape(sh)
            if q.area * cell * cell < max(25., .015 * area): continue
            q = shapely.box(*q.bounds) if q.area > .84 * shapely.box(*q.bounds).area else q.simplify(2.2); q = shapely.transform(q, lambda w: o + ((w[:, :1] - .5) - (nu - 1) / 2) * cell * U + ((w[:, 1:] - .5) - (nv - 1) / 2) * cell * V); q = shapely.intersection(q if q.is_valid else q.buffer(0), p)
            for r in shapely.get_parts(q):
                if r.geom_type == 'Polygon' and r.area > 20: out.append((r, z, L[k])); got = True
        if got: z = L[k]
    return ('flat', out) if out else ('flat', [(p, 0., max(2.4, whole))])

def mesh(P, G, most, tol):
    """Triangles over points P (x, y, z), with more taken from G where the surface is worst served, until it is close or there are enough."""
    while True:
        o = P[0, :2]; t = Delaunay(P[:, :2] - o); s = t.find_simplex(G[:, :2] - o); T = t.transform[s]; b = np.einsum('ijk,ik->ij', T[:, :2], G[:, :2] - o - T[:, 2]); b = np.column_stack([b, 1 - b.sum(1)])
        e = np.where(s >= 0, np.abs((b * P[t.simplices[s], 2]).sum(1) - G[:, 2]), 0); e[~np.isfinite(e)] = 0
        if len(P) >= most: break
        w = np.argsort(-e); w = w[e[w] > tol]; _, one = np.unique(s[w], return_index=True); pick = w[np.sort(one)][:max(8, min(most - len(P), len(P) // 2))]
        if not len(pick): break
        P = np.concatenate([P, G[pick]])
    return P, t.simplices, s
VENUE = 9000.  # square metres: an arena or a stadium, all flat ledges and tall walls, where a smaller landmark is spires and domes
def straighten(polys, most):
    """Pieces that fit together, with every edge that runs nearly along the building or across it made to, and none moved by more than "most"."""
    C = [shapely.get_coordinates(g) for g in polys]; P, at = np.unique(np.round(np.concatenate(C), 6), axis=0, return_inverse=True); at = at.ravel(); new = P.copy(); E = []; i = 0
    for g in polys:
        for r in shapely.get_rings(g): k = shapely.get_num_coordinates(r); E.append(np.column_stack([at[i:i + k - 1], at[i + 1:i + k]])); i += k
    E = np.unique(np.sort(np.concatenate(E), axis=1), axis=0); d = P[E[:, 1]] - P[E[:, 0]]; size = np.hypot(*d.T)
    for x in (0, 1):
        up = np.arange(len(P)); lo, hi = P[:, x].copy(), P[:, x].copy(); w, m = np.zeros(len(P)), np.zeros(len(P))
        def top(v):
            while up[v] != v: up[v] = up[up[v]]; v = up[v]
            return v
        for e in np.argsort(-size):
            if abs(d[e, x]) > .25 * size[e]: continue
            a, b = top(E[e, 0]), top(E[e, 1])
            if max(hi[a], hi[b]) - min(lo[a], lo[b]) > most: continue
            if a != b: up[b] = a; lo[a], hi[a] = min(lo[a], lo[b]), max(hi[a], hi[b]); w[a] += w[b]; m[a] += m[b]
            w[a] += size[e]; m[a] += size[e] * P[E[e], x].mean()
        for v in range(len(P)):
            if w[r := top(v)] > 0: new[v, x] = m[r] / w[r]
    out, i = [], 0
    for g, c in zip(polys, C): out.append(shapely.set_coordinates(shapely.force_2d(g), new[at[i:i + len(c)]])); i += len(c)
    return out if all(g.is_valid and g.area > 0 for g in out) else None
def surface(H, p, box, most, tol=.5, colour=None, ground=None):
    """The roof as it stands. It is cut wherever it drops sharply, and each piece gets a smooth top and upright walls: a list of
    (points, triangles, colours, wall points, wall triangles, whether each wall faces the street), heights above "zero", and zero itself."""
    c, a, b_, _ = box; o, U, V = frame(c); R = np.column_stack([U, V]); to = lambda w: (w - o) @ R; back = lambda w: o + w @ R.T; q = shapely.transform(p, to); shapely.prepare(q)
    venue = p.area > VENUE; cell = .5 if venue else float(np.clip(np.sqrt(p.area) / 220, .5, 1.)); m = 6; nu, nv = int(np.ceil(a / cell)) + 2 * m, int(np.ceil(b_ / cell)) + 2 * m; uu, vv = np.meshgrid((np.arange(nu) + .5 - nu / 2) * cell, (np.arange(nv) + .5 - nv / 2) * cell)
    W = back(np.column_stack([uu.ravel(), vv.ravel()])); top, low = (g.reshape(uu.shape) for g in H.at(W[:, 0], W[:, 1])); ins = shapely.contains_xy(q, uu.ravel(), vv.ravel()).reshape(uu.shape)
    if not np.isfinite(top[ins]).all() or (top - low)[ins].max(initial=0) < 4: return None
    # the survey's ground and the map's differ a little, and a sunken bowl lies under the map's: level the two along the outline, and keep above it
    zero = 0.; h = top
    if ground is not None: e = shapely.get_coordinates(shapely.segmentize(p.exterior, 5.)); _, l = H.at(e[:, 0], e[:, 1]); d = ground(e[:, 0], e[:, 1]) - l; h = top + np.nanmedian(d); h = np.maximum(h, ground(W[:, 0], W[:, 1]).reshape(h.shape) + .6); zero = float(np.nanmin(ground(e[:, 0], e[:, 1])))
    h = ndimage.median_filter(np.where(ins, h, zero), 5 if min(nu, nv) > 40 else 3); f = np.where(ins, h, np.nan); near = ndimage.distance_transform_edt(~ins, return_distances=False, return_indices=True); f = h[tuple(near)]
    drop = ndimage.maximum_filter(f, 3) - ndimage.minimum_filter(f, 3); whole = drop < 1.3 + .7 * cell
    if venue: whole &= drop - ndimage.median_filter(drop, 21) < .6  # a low step in a great roof: small, but plainly more than the slope around it
    lab, n = ndimage.label(ins & whole); size = np.bincount(lab.ravel(), minlength=n + 1) * cell * cell; good = np.flatnonzero(size >= (40. if venue else max(9., .003 * p.area))); good = good[good > 0]; good = good[np.argsort(-size[good])][:150 if venue else 60]
    if not len(good): lab = ins.astype('i4'); good = np.array([1])
    lut = np.zeros(max(n, 1) + 1, 'i4'); lut[good] = np.arange(1, len(good) + 1); sure = lut[lab]; lab = watershed(drop, sure); K = len(good)
    lab = np.stack([ndimage.gaussian_filter((lab == k + 1).astype('f4'), 1.6) for k in range(K)]).argmax(0) + 1
    at = Affine(cell, 0, -nu / 2 * cell, 0, cell, -nv / 2 * cell); S = [(shapely.geometry.shape(s), int(k)) for s, k in shapes(lab.astype('i4'), connectivity=4, transform=at)]; cut = shapely.coverage_simplify([s for s, _ in S], float(np.clip(np.sqrt(p.area) / 90, 1., 2.5)) if venue else 2.2 * cell); cut = next((c for t in (1.6, .8) if (c := straighten(cut, t))), cut) if venue else cut; out = []; gi = lambda w: np.stack([w[:, 1] / cell + nv / 2 - .5, w[:, 0] / cell + nu / 2 - .5])
    floor = ndimage.minimum_filter(f, int(3 / cell) | 1); col = colour(W[:, 0], W[:, 1]).reshape(*uu.shape, 3) if colour is not None else None; edge = q.boundary; every = max(4., q.length / 60 if most < 1000 else 4.)
    for g, (_, k) in zip(cut, S):
        if venue:
            # along an edge a reading is half roof, half wall, and a ledge too small to be a piece is neither: go by the piece's own unbroken surface, where it has one
            mine = (lab == k) & ins; flat = mine & (sure == k); mine = flat if flat.sum() > .25 * mine.sum() else mine if mine.any() else lab == k
            mine = next((c for i in (2, 1) if (c := ndimage.binary_erosion(mine, iterations=i)).sum() > .4 * mine.sum()), mine); w = ndimage.gaussian_filter(mine.astype('f4'), 1.2 / cell)
            y = (ndimage.gaussian_filter(np.where(mine, f, 0), 1.2 / cell) / np.maximum(w, 1e-6))[tuple(ndimage.distance_transform_edt(~mine, return_distances=False, return_indices=True))]
        else:
            mine = lab == k; mine = next((c for i in (3, 2, 1) if (c := ndimage.binary_erosion(mine & ins, iterations=i)).sum() > .45 * mine.sum()), mine)
            y = f[tuple(ndimage.distance_transform_edt(~mine, return_distances=False, return_indices=True))]; y = ndimage.gaussian_filter(y, 1.2 / cell)
        for r in shapely.get_parts(shapely.intersection(g if g.is_valid else g.buffer(0), q)):
            if r.geom_type != 'Polygon' or r.area < 6: continue
            z = lambda w: ndimage.map_coordinates(y, gi(w), order=1, mode='nearest'); r = shapely.geometry.polygon.orient(r); rings = [shapely.get_coordinates(shapely.segmentize(e, every))[:-1, :2] for e in [r.exterior, *r.interiors]]; B = np.concatenate(rings); B = np.unique(B, axis=0)
            if len(B) < 3: continue
            u0, v0, u1, v1 = r.bounds; j0, j1, i0, i1 = (int(np.clip(x, 0, l)) for x, l in ((u0 / cell + nu / 2, nu), (u1 / cell + nu / 2 + 1, nu), (v0 / cell + nv / 2, nv), (v1 / cell + nv / 2 + 1, nv))); gu, gv = uu[i0:i1, j0:j1].ravel(), vv[i0:i1, j0:j1].ravel(); w = shapely.contains_xy(r.buffer(-min(every / 2, 2.) if venue else -.7 * cell), gu, gv)
            G = np.column_stack([gu[w], gv[w], y[i0:i1, j0:j1].ravel()[w]]); P, T, s = mesh(np.column_stack([B, z(B)]), G if len(G) else np.column_stack([B[:1], z(B[:1])]), len(B) + int(12 + most * r.area / q.area), tol)
            for _ in range(8 if venue else 0):  # the triangles must keep to the piece's edge, or it comes out as a saw: halve every stretch they cut across
                n = len(P); E = np.sort(np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]), axis=1); E = np.unique(E[:, 0] * n + E[:, 1]); at_ = {tuple(x): i for i, x in enumerate(B)}; short = False
                for i, e in enumerate(rings):
                    ix = np.array([at_[tuple(x)] for x in e]); jx = np.roll(ix, -1); miss = ~np.isin(np.minimum(ix, jx) * n + np.maximum(ix, jx), E) & (np.hypot(*(np.roll(e, -1, 0) - e).T) > .5)
                    if miss.any(): short = True; rings[i] = np.insert(e, np.flatnonzero(miss) + 1, ((e + np.roll(e, -1, 0)) / 2)[miss], axis=0)
                if not short: break
                B = np.unique(np.concatenate(rings), axis=0); P, T, s = mesh(np.column_stack([B, z(B)]), G if len(G) else np.column_stack([B[:1], z(B[:1])]), len(B) + int(12 + most * r.area / q.area), tol)
            A = P[T]; turn = (A[:, 1, 0] - A[:, 0, 0]) * (A[:, 2, 1] - A[:, 0, 1]) - (A[:, 1, 1] - A[:, 0, 1]) * (A[:, 2, 0] - A[:, 0, 0]); keep = shapely.contains_xy(r, *A[:, :, :2].mean(1).T) & (np.abs(turn) > 1e-6); T = np.where((turn < 0)[:, None], T[:, ::-1], T); C = None
            if col is not None:
                # a piece is one colour, but for what plainly differs from it, and shade is not a colour
                cc = col[i0:i1, j0:j1].reshape(-1, 3)[w] if len(G) else np.zeros((0, 3)); fin = np.isfinite(cc).all(1) if len(cc) else np.zeros(0, bool); lum = cc[fin].mean(1) if fin.any() else np.zeros(0); main = np.median(cc[fin][lum >= np.median(lum)], 0) if fin.any() else np.full(3, .6); C = np.tile(main, (len(T), 1))
                if fin.any() and not venue:  # a venue's piece is one material: what differs there is a shadow, or the street seen past a leaning wall
                    si = np.where(s[fin] >= 0, s[fin], len(T)); num = np.bincount(si, minlength=len(T) + 1)[:len(T)]; mean = np.column_stack([np.bincount(si, cc[fin][:, x], len(T) + 1)[:len(T)] for x in range(3)]) / np.maximum(num, 1)[:, None]
                    far = (num * cell * cell > 4) & (np.abs(mean - main).max(1) > .13) & ~((mean.mean(1) < .75 * main.mean()) & (mean[:, 0] - mean[:, 2] < .03)); C[far] = mean[far]
                C = C[keep]
            WP, WT, street, nw = [], [], [], 0
            for e in rings:
                l = len(e); j = (np.arange(l) + 1) % l; mid = (e + e[j]) / 2; out_ = shapely.distance(shapely.points(mid), edge) < .4; hi = z(e); lo = np.minimum(ndimage.map_coordinates(floor, gi(e), order=0, mode='nearest') - (5. if venue else 1.5), hi - .2)
                for x in range(l):
                    A0, A1 = (zero - 4, zero - 4) if out_[x] else (lo[x], lo[j[x]])
                    if not out_[x] and max(hi[x] - lo[x], hi[j[x]] - lo[j[x]]) < (5.1 if venue else 2.): continue  # it runs on into the next piece
                    WP += [(*e[x], A0), (*e[j[x]], A1), (*e[x], hi[x]), (*e[j[x]], hi[j[x]])]; WT += [(nw, nw + 1, nw + 2), (nw + 1, nw + 3, nw + 2)]; street += [out_[x]] * 2; nw += 4
            w3 = lambda P: np.column_stack([back(P[:, :2]), P[:, 2]]); out.append((w3(P), T[keep], C, w3(np.array(WP)) if WP else np.zeros((0, 3)), np.array(WT, int).reshape(-1, 3), np.array(street, bool)))
    return (out, zero) if out else None
