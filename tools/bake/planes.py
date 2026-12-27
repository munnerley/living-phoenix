"""Calm a roof that was drawn straight from the laser survey: a net of heights read every two or three metres and rounded, which looks like crumpled paper.

settle(p, c) takes a building as triangles [n, 3, (x, north, up)] in metres and the colour each has, and gives it back with the roof as near to a few planes as the survey allows. It looks for the
heights that bend the least and leave what was measured the least, both by their amount and not its square: so a ridge and a raised part stay sharp where they are, the noise between them goes, and
so does what one reading alone says, such as a branch over the eaves. Walls, trims and what stands on the roof follow it."""
import math
import numpy as np, shapely
from scipy import sparse
from scipy.sparse.linalg import spsolve
from scipy.spatial import cKDTree

HOLD, ROUNDS = .6, 24  # how much a metre off the survey over a square metre weighs against a fold; and how often to go over it

def roof(p, c):
    """Which triangles are the measured roof: the colour that covers the most ground, if it has enough triangles to be a net (a steeple may have more of them)."""
    n = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]); up = n[:, 2] > .2 * np.linalg.norm(n, axis=1)
    if up.sum() < 24: return None
    ids, k = np.unique(c[up], return_inverse=True); m = (c == ids[np.bincount(k, n[up, 2]).argmax()]) & (n[:, 2] > 1e-9); return m if m.sum() >= 24 else None

def raised(V, F, z, own, hold):
    """The parts that stand well above or below what was fitted, and are too much to be a branch: a number for each corner, 0 for none. A bell tower is one; whether it is a tree shows once it has a top of its own."""
    off = V[:, 2] - z; side = np.where(off > 1.5, 1, np.where(off < -1.5, -1, 0)); e = np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]]); e = e[(side[e[:, 0]] == side[e[:, 1]]) & (side[e[:, 0]] != 0)]
    k = sparse.csgraph.connected_components(sparse.csr_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), (len(V),) * 2), directed=False)[1]; n, area, most = np.bincount(k), np.bincount(k, own), np.bincount(k, own * np.abs(off)); good = (n > 2) & (area > 6) & (hold * most > 8 * np.sqrt(area)); return np.where((side != 0) & good[k], k + 1, 0)

def flatten(V, F, hold=HOLD, rounds=ROUNDS):
    """New heights for the corners V of the net F: as one roof first, then with a top of its own for each part that stands out of it."""
    a, b = V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]; own = np.bincount(F.ravel(), np.repeat(np.maximum(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0], 1e-4) / 6, 3), len(V)); z = fit(V, F, hold, rounds); part = raised(V, F, z, own, hold)
    if not part.any(): return z
    y = fit(V, F, hold, rounds, part); rough = np.bincount(part, own * np.abs(y - V[:, 2])) / np.maximum(np.bincount(part, own), 1e-9); part = np.where(rough[part] < .5, part, 0)
    return fit(V, F, hold, rounds, part) if part.any() else z

def fit(V, F, hold, rounds, part=None):
    """The heights that bend the least, and leave the survey the least; not bent at all where one part ends and the next begins."""
    xy, z0 = V[:, :2], V[:, 2]; a, b, c = (xy[F[:, k]] for k in range(3)); two = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0]); area = np.maximum(two, 1e-4)
    grad = np.stack([np.stack([b[:, 1] - c[:, 1], c[:, 0] - b[:, 0]], 1), np.stack([c[:, 1] - a[:, 1], a[:, 0] - c[:, 0]], 1), np.stack([a[:, 1] - b[:, 1], b[:, 0] - a[:, 0]], 1)], 1) / area[:, None, None]  # of each corner's share of the slope
    e = np.sort(np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]]), 1); f = np.tile(np.arange(len(F)), 3); o = np.lexsort((e[:, 1], e[:, 0])); e, f = e[o], f[o]; t = np.flatnonzero((e[1:] == e[:-1]).all(1)); E, f1, f2 = e[t], f[t], f[t + 1]; mixed = np.zeros(len(F), bool) if part is None else np.ptp(part[F], axis=1) > 0; free = np.where(mixed[f1] | mixed[f2], .01, 1.)
    d = xy[E[:, 1]] - xy[E[:, 0]]; l = np.hypot(*d.T); nu = np.column_stack([-d[:, 1], d[:, 0]]) / np.maximum(l, 1e-6)[:, None]; r = np.arange(len(E))
    D = sparse.csr_matrix((np.concatenate([(grad[f1] * nu[:, None]).sum(2).ravel(), -(grad[f2] * nu[:, None]).sum(2).ravel()]), (np.concatenate([np.repeat(r, 3)] * 2), np.concatenate([F[f1].ravel(), F[f2].ravel()]))), (len(E), len(V)))
    own = np.bincount(F.ravel(), np.repeat(area / 6, 3), len(V)) + 1e-6; z = z0.copy()
    for k in range(rounds):
        soft = max(.02, .5 * .75 ** k); fold = free * l / np.sqrt((D @ z) ** 2 + soft ** 2); off = hold * own / np.sqrt((z - z0) ** 2 + soft ** 2)
        z = spsolve((D.T @ sparse.diags(fold) @ D + sparse.diags(off)).tocsc(), off * z0)
    return z

def settle(p, c, hold=HOLD):
    m = roof(p, c)
    if m is None: return p
    V, i = np.unique(np.round(p[m].reshape(-1, 3), 4), axis=0, return_inverse=True); F = i.reshape(-1, 3)
    if len(np.unique(V[:, :2], axis=0)) < len(V) or np.ptp(V[:, 2]) < .05: return p  # two roofs over one another, or flat as it is
    lo, hi = V[:, 2].copy(), V[:, 2].copy()
    for _ in range(2): a, b = lo[F].min(1), hi[F].max(1); [np.minimum.at(lo, F[:, k], a) for k in range(3)]; [np.maximum.at(hi, F[:, k], b) for k in range(3)]  # what was measured close by: no roof goes beyond that
    z = np.clip(flatten(V, F, hold), lo, hi); q = p.copy(); q[m] = np.column_stack([V[:, :2], z])[F]
    e = np.sort(np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]]), 1); u, k = np.unique(e, axis=0, return_counts=True); rim = u[k == 1]; rest = np.flatnonzero(~m)
    if not len(rest) or not len(rim): return q
    W, j = np.unique(p[rest].reshape(-1, 3), axis=0, return_inverse=True); lines = shapely.linestrings(V[rim][:, :, :2]); w, s = shapely.STRtree(lines).query_nearest(shapely.points(W[:, :2]), max_distance=.45, all_matches=False); new = W[:, 2].copy()
    t = shapely.line_locate_point(lines[s], shapely.points(W[w, :2]), normalized=True); old = V[rim[s, 0], 2] * (1 - t) + V[rim[s, 1], 2] * t; now = z[rim[s, 0]] * (1 - t) + z[rim[s, 1]] * t; near = np.abs(W[w, 2] - old) < .7; new[w[near]] += (now - old)[near]  # a wall's top and its trim go with the eaves
    lid = shapely.STRtree(shapely.polygons(V[F][:, :, :2])); T = j.reshape(-1, 3); g = sparse.csr_matrix((np.ones(len(T) * 2), (np.concatenate([T[:, 0], T[:, 1]]), np.concatenate([T[:, 1], T[:, 2]]))), (len(W),) * 2); parts = sparse.csgraph.connected_components(g, directed=False)[1]
    held = np.zeros(len(W), bool); held[w] = True
    for part in np.unique(parts[~held]):  # what stands on the roof, such as a steeple: down to it where it would hang in the air
        at = np.flatnonzero(parts == part); low = at[W[at, 2] < W[at, 2].min() + .3]; a, b = lid.query(shapely.points(W[low, :2]), predicate='intersects')
        if held[at].any() or not len(a): continue
        P = V[F[b]]; Z = z[F[b]]; A = np.concatenate([P[..., :2], np.ones((len(P), 3, 1))], 2); x = np.column_stack([W[low[a], :2], np.ones(len(a))])
        with np.errstate(all='ignore'):
            try: s_ = np.linalg.solve(A.transpose(0, 2, 1), x[..., None])[..., 0]
            except np.linalg.LinAlgError: continue
        was, is_ = (s_ * P[..., 2]).sum(1), (s_ * Z).sum(1)
        if W[at, 2].max() > was.max() and W[low, 2].min() > was.min() - 3: new[at] += min(0., float(is_.min() - W[low, 2].min()))
    q[rest] = np.column_stack([W[:, :2], new])[j].reshape(-1, 3, 3); return q
