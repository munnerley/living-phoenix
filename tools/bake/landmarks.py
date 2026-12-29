"""Famous buildings as models of their own, in place of what the bake would make of their footprints.

  landmarks.py <folder of .glb files>    packs each model named in cities/<CITY>/landmarks.json into cities/<CITY>/landmarks/<model>.npz

landmarks.json lists them: {"name", "model" (the file's name, in small letters), "at" [lat, lon], "turn" (degrees clockwise), "scale" [east, north, up],
negative to mirror}, and, where wanted, "inside" (a pattern for the parts that a roof covers), "signs" (parts lit at night), "squeeze" [from, north, south]
(everything further than "from" metres from the middle drawn in by those shares), "bend" [[x, north, to x, to north], ...] (points of the model's plan and
where they really are, with all between them following), "words" [[x, north, up, half its width, depth and height], ...] (boxes around lettering that would
read backwards in a mirrored model), "cut" [pattern, metres] (parts that end that far north and south), "keep" [metres, up] (below that height only what is
within so many metres of the middle: a tower without its lawn or its hall, brought down to the ground), "all": true (all the ground within the model is its own, though parts
of it are open or lower than a wall: a swimming pool, a court), "leave" [[west, south, east, north], ...] (pieces of the model whose middle is in
one of these boxes are left out), "fit" [[west, south, east, north, and the same four of where it really is], ...] (all pieces wholly inside such a box go with it: a wing that is too wide or stands
beside its place; both in metres from "at", as the model stands), "level" (its floor in metres above the sea, where that is
not the ground beside it; the terrain is dug out to it "within" so many metres of the edge, 12 if not said), "state" {"open", "close"} (what the button says, for a model whose file has parts that move) and "dress" (see dress.py: the real building's shape in the model's clothes). A model is in metres, x east, y up, z south, its base at zero, with a colour on every corner; only what the file itself holds is read."""
import json, math, os, re, struct, sys
import numpy as np, shapely
from shapely.geometry import box

Q = 64.                                 # steps to a metre
MATT, GLASS, INSIDE, SIGN = range(4)    # what a surface is, as web/src/engine/landmarks.ts reads it

def glb(path):
    """The meshes of a GLB as (name, [(positions, normals, colours, corners)]), and how far each part travels when its animation has run."""
    b = open(path, 'rb').read(); n = struct.unpack_from('<I', b, 12)[0]; d = json.loads(b[20:20 + n]); B = b[28 + n:]
    kinds = {5126: ('f4', 4), 5123: ('u2', 2), 5125: ('u4', 4), 5121: ('u1', 1)}; wide = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}
    def read(i):
        a = d['accessors'][i]; v = d['bufferViews'][a['bufferView']]; t, w = kinds[a['componentType']]; c = wide[a['type']]
        if v.get('byteStride', w * c) != w * c: raise SystemExit(f'{path}: interleaved vertices are not read')
        return np.frombuffer(B, '<' + t, a['count'] * c, v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, c)
    goes, secs = {}, 0.
    for a in d.get('animations', []):
        for c in a['channels']:
            if c['target']['path'] == 'translation': s = a['samplers'][c['sampler']]; goes[c['target']['node']] = read(s['output'])[-1].astype(float); secs = max(secs, float(read(s['input'])[-1, 0]))
    out = []
    for k, node in enumerate(d['nodes']):
        if 'mesh' in node: out.append((node.get('name', ''), goes.get(k), [(read(p['attributes']['POSITION']), read(p['attributes']['NORMAL']), read(p['attributes']['COLOR_0']), read(p['indices']).ravel()) for p in d['meshes'][node['mesh']]['primitives']]))
    return out, secs

def pack(path, inside=None, signs=None, cut=None, keep=None):
    """One model as corners that no two are alike: place (1/64 m), normal, colour and what it is made of, and which moving part it belongs to."""
    parts, secs = glb(path); V, I, moves, n = [], [], [], 0
    for name, goes, meshes in parts:
        part = 0
        if goes is not None: moves.append(goes); part = len(moves)
        for p, nn, c, i in meshes:
            if cut and re.search(cut[0], name): i = i.reshape(-1, 3); i = i[np.abs(p[:, 2])[i].max(1) <= cut[1]].ravel()
            if keep: i = i.reshape(-1, 3); i = i[(np.hypot(p[:, 0], p[:, 2])[i].max(1) <= keep[0]) | (p[:, 1][i].max(1) >= keep[1])].ravel()
            c = c[:, :3].astype(int); glass = (c[:, 2] >= c[:, 1]) & (c[:, 1] > c[:, 0]) & (c[:, 2] > 1.35 * c[:, 0]) & (c[:, 2] < 75)
            made = np.where(glass, GLASS, MATT) if not (inside and re.search(inside, name)) else np.full(len(c), INSIDE)
            if signs and re.search(signs, name): made = np.full(len(c), SIGN)
            V.append(np.column_stack([np.round(p[:, 0] * Q), np.round(-p[:, 2] * Q), np.round(p[:, 1] * Q), np.round(nn[:, 0] * 127), np.round(-nn[:, 2] * 127), np.round(nn[:, 1] * 127), c, made, np.full(len(c), part)]).astype('i4')); I.append(i.astype('i8') + n); n += len(p)
    V, I = np.concatenate(V), np.concatenate(I); _, first, back = np.unique(V, axis=0, return_index=True, return_inverse=True); o = np.argsort(first); rank = np.empty(len(o), 'i8'); rank[o] = np.arange(len(o))
    V = V[first[o]]; I = rank[back.ravel()][I].reshape(-1, 3); I = I[(I[:, 0] != I[:, 1]) & (I[:, 1] != I[:, 2]) & (I[:, 0] != I[:, 2])]
    if keep: V[V[:, 2] < V[np.unique(I), 2].min() + 16, 2] = 0
    if np.abs(V[:, :3]).max() > 32767: raise SystemExit(f'{path}: wider than a kilometre')
    return dict(p=V[:, :3].astype('i2'), n=V[:, 3:6].astype('i1'), c=V[:, 6:].astype('u1'), i=I.astype('u4'), move=np.array([[m[0], -m[2], m[1]] for m in moves]).reshape(-1, 3), secs=secs)

def bend(pairs):
    """A smooth way from one plan to another that takes each point of the first exactly to its place in the second (a thin plate spline)."""
    a, b = np.array(pairs, float)[:, :2], np.array(pairs, float)[:, 2:]; n = len(a); U = lambda p: (r := ((p[:, None] - a[None]) ** 2).sum(-1)) * np.log(np.maximum(r, 1e-12)); row = lambda p: np.column_stack([U(p), np.ones(len(p)), p])
    M = np.zeros((n + 3, n + 3)); M[:n] = row(a); M[n:, :n] = M[:n, n:].T; w = np.linalg.solve(M, np.vstack([b, np.zeros((3, 2))])); return lambda p: row(p) @ w

def pieces(P, I):
    """Which piece each triangle belongs to, and the box of each: corners that touch are one piece."""
    from scipy import sparse
    u, k = np.unique(np.round(P * 8).astype(int), axis=0, return_inverse=True); J = k.ravel()[I]; g = sparse.csr_matrix((np.ones(len(J) * 2), (np.r_[J[:, 0], J[:, 1]], np.r_[J[:, 1], J[:, 2]])), (len(u),) * 2)
    q = np.unique(sparse.csgraph.connected_components(g, directed=False)[1][J[:, 0]], return_inverse=True)[1].ravel(); lo, hi = np.full((q.max() + 1, 3), np.inf), np.full((q.max() + 1, 3), -np.inf)
    for j in range(3): np.minimum.at(lo, q, P[I[:, j]]); np.maximum.at(hi, q, P[I[:, j]])
    return q, lo, hi

def refit(P, I, leave=(), fit=(), slack=3.):
    """The corners and triangles of a model without some of its pieces, and with others moved to where they really are."""
    q, lo, hi = pieces(P, I); mid = (lo + hi) / 2; P = P.copy(); gone = np.zeros(len(lo), bool); old = P.copy()
    for a, b, c, d in leave: gone |= (mid[:, 0] > a) & (mid[:, 0] < c) & (mid[:, 1] > b) & (mid[:, 1] < d)
    for a, b, c, d, *to in fit:
        k = np.unique(I[((lo[:, 0] >= a - slack) & (hi[:, 0] <= c + slack) & (lo[:, 1] >= b - slack) & (hi[:, 1] <= d + slack) & ~gone)[q]]); P[k, 0] = to[0] + (old[k, 0] - a) * (to[2] - to[0]) / (c - a); P[k, 1] = to[1] + (old[k, 1] - b) * (to[3] - to[1]) / (d - b)
    return P, I[~gone[q]]

def used(P, N, C, I):
    """A model without the corners that no triangle has any more."""
    k, i = np.unique(I, return_inverse=True); return P[k], N[k], C[k], i.reshape(I.shape).astype('u4')

class Landmark:
    """A model set down in the city: x east, n north and up, in metres of the city's frame."""
    def __init__(s, spec, data, fwd, height):
        s.name = spec['name']; s.state = spec.get('state'); s.x, s.n = (float(v) for v in fwd(spec['at'][1], spec['at'][0])); P = data['p'] / Q; nn = data['n'].astype(float); k = np.array(spec.get('scale', [1, 1, 1]), float)
        for w in spec.get('words', []): c, h = np.array(w[:3]), np.array(w[3:]); m = (np.abs(P - c) <= h).all(1); a = int(h[1] > h[0]); P[m, a] = 2 * c[a] - P[m, a]; nn[m, a] *= -1
        if 'squeeze' in spec: a, up, down = spec['squeeze']; P[:, 1] = np.where(np.abs(P[:, 1]) > a, np.sign(P[:, 1]) * (a + (np.abs(P[:, 1]) - a) * np.where(P[:, 1] > 0, up, down)), P[:, 1])
        if 'bend' in spec:
            to = bend(spec['bend']); xy = P[:, :2].copy(); P[:, :2] = to(xy); ex, en = ((to(xy + d) - to(xy - d)) / .1 for d in np.eye(2) * .05); det = ex[:, 0] * en[:, 1] - ex[:, 1] * en[:, 0]
            if det.min() <= .05: raise SystemExit(f"{s.name}: its bend folds it over")
            nn[:, :2] = np.column_stack([nn[:, 0] * en[:, 1] - nn[:, 1] * ex[:, 1], nn[:, 1] * ex[:, 0] - nn[:, 0] * en[:, 0]]) / det[:, None]
        t = math.radians(spec.get('turn', 0)); R = np.array([[math.cos(t), -math.sin(t), 0], [math.sin(t), math.cos(t), 0], [0, 0, 1]])  # a row vector times R turns it clockwise
        s.p = (P * k) @ R; nn = (nn / np.abs(k)[None] * np.sign(k)[None]) @ R; s.nn = nn / np.linalg.norm(nn, axis=1, keepdims=True).clip(1e-6); s.c = data['c']; s.i = data['i']; s.move = (data['move'] * k) @ R; s.secs = float(data['secs'])
        if 'leave' in spec or 'fit' in spec: s.p, s.i = refit(s.p, s.i.astype('i8'), spec.get('leave', ()), spec.get('fit', ())); s.p, s.nn, s.c, s.i = used(s.p, s.nn, s.c, s.i)
        s.solid = s.shadow_on_ground(); s.whole = shapely.union_all([shapely.Polygon(p.exterior) for p in shapely.get_parts(s.solid)]) if not spec.get('all') else shapely.affinity.translate(shapely.convex_hull(shapely.MultiPoint(s.p[:, :2])), s.x, s.n); g = shapely.segmentize(s.solid, 12); xy = np.concatenate([shapely.get_coordinates(g), shapely.get_coordinates(s.solid.representative_point())]); z = height(xy[:, 0], xy[:, 1])
        s.z = float(spec.get('level', np.percentile(z, 85))); s.within = float(spec.get('within', 12)); foot = s.p[:, 2] < .06; s.p[foot, 2] -= s.z - float(z.min()) + 1.5  # it stands on the higher of its ground, with its walls carried down to the lower
        s.top = float(s.p[:, 2].max()); s.tile = math.floor(s.x / 1000), math.floor(s.n / 1000)
    def shadow_on_ground(s, step=.5, over=1.8):
        """The ground it covers, seen from above, leaving out what is lower than a wall."""
        from rasterio.features import rasterize, shapes
        from rasterio.transform import Affine
        T = s.p[s.i]; T = T[T[..., 2].max(1) > over]; lo, hi = T[..., :2].min((0, 1)) - 2, T[..., :2].max((0, 1)) + 2; w, h = (int(math.ceil(v / step)) for v in hi - lo); A = Affine(step, 0, lo[0], 0, -step, lo[1] + h * step)
        flat = shapely.polygons(shapely.linearrings(T[..., :2])); flat = flat[shapely.area(flat) > .02]; m = rasterize([(g, 1) for g in flat], out_shape=(h, w), transform=A, dtype='u1', all_touched=True)
        g = shapely.union_all([shapely.geometry.shape(g) for g, v in shapes(m, m > 0, transform=A)]).buffer(1).buffer(-1).simplify(.4); return shapely.affinity.translate(g, s.x, s.n)
    def box(s): return (*s.solid.bounds, s.z, s.z + s.top, s.name)

def ground(H, marks, laser, gx0, gn0, cell):
    """The heights of the terrain (rows from the south), with the ground about each of these landmarks as the survey has it, and below their floors inside them: a grid this coarse knows nothing of a stadium sunk in a hillside."""
    H = H.copy(); near = np.stack(np.meshgrid(np.arange(-8, 9, 4.), np.arange(-8, 9, 4.)), -1).reshape(-1, 2)
    for m in marks if laser is not None else []:
        whole = m.whole; a, b, c, d = whole.buffer(95).bounds; i, j = np.meshgrid(np.arange(math.ceil((a - gx0) / cell), int((c - gx0) / cell) + 1), np.arange(math.ceil((b - gn0) / cell), int((d - gn0) / cell) + 1)); x, n = gx0 + i * cell, gn0 + j * cell
        low = laser.at(x[..., None] + near[:, 0], n[..., None] + near[:, 1])[1]; known = np.isfinite(low).sum(-1) > 12; low = np.where(known, np.nanmedian(np.where(known[..., None], low, 0), -1), H[j, i]); far = shapely.distance(whole, shapely.points(x, n))
        h = H[j, i] + (low - H[j, i]) * np.clip((90 - far) / 65, 0, 1); H[j, i] = np.where(shapely.contains_xy(whole.buffer(-m.within), x, n), np.minimum(h, m.z - .5), h)
    return H

def load(folder, fwd, height, only=lambda spec: True):
    f = os.path.join(folder, 'landmarks.json')
    return [Landmark(spec, np.load(os.path.join(folder, 'landmarks', spec['model'] + '.npz')), fwd, height) for spec in json.load(open(f, encoding='utf8')) if only(spec)] if os.path.exists(f) else []

def without(g, marks):
    """What is left of a building's footprint beside the landmarks: all of it, a part, or None where a model stands in its place."""
    near = [m for m in marks if m.solid.intersects(g)]; whole = [getattr(m, 'whole', m.solid) for m in near]  # a field or a court inside is the model's too
    lost = shapely.union_all([w.intersection(g) for w in whole]).area if near else 0.
    if lost < max(4., .02 * g.area): return g
    if lost > .7 * g.area: return None
    rest = g.difference(shapely.union_all([w.buffer(.6) for w in whole])); keep = [p for p in shapely.get_parts(rest) if p.geom_type == 'Polygon' and p.area > 60 and not p.buffer(-3).is_empty]  # not the slivers where the model is a little narrower
    return shapely.union_all([p.buffer(-1.5).buffer(1.5, join_style='mitre') for p in keep]) if keep else None

def layered(F, N, hue, I, most=6):
    """The corners in whole steps, with every thin layer kept clear of what it lies on. Paint on a field or bricks on a path stand a centimetre or two above
    their ground in a model, or not at all, and once rounded both can be in one plane, where they flicker. The one that was above stays above, and if
    neither was, the colour there is less of. F and N are corners and normals, hue what tells one surface from another."""
    P = np.round(F).astype(float); T = F[I]; n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); area = np.linalg.norm(n, axis=1) / 2; axis = np.abs(n).argmax(1); out = np.sign(N[I[:, 0], axis]); h = np.unique(hue, axis=0, return_inverse=True)[1].ravel()[I[:, 0]]; size = np.bincount(h, area)
    def plane(t, a, e): u, v = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]; d = u[:, e[0]] * v[:, e[1]] - u[:, e[1]] * v[:, e[0]]; x = (u[:, a] * v[:, e[1]] - v[:, a] * u[:, e[1]]) / d; y = (v[:, a] * u[:, e[0]] - u[:, a] * v[:, e[0]]) / d; return np.column_stack([x, y, t[:, 0, a] - x * t[:, 0, e[0]] - y * t[:, 0, e[1]]])
    for a in range(3):
        e = [b for b in range(3) if b != a]
        for side in (-1, 1):
            k = np.flatnonzero((axis == a) & (out == side) & (np.abs(n[:, a]) > 200))
            if len(k) < 2: continue
            g = shapely.polygons(T[k][:, :, e]); i, j = shapely.STRtree(g).query(g, predicate='intersects'); hi, hj = h[k[i]], h[k[j]]; lo, up = T[k][:, :, a].min(1), T[k][:, :, a].max(1)
            m = ((size[hi] > size[hj]) | ((size[hi] == size[hj]) & (hi < hj))) & (hi != hj) & (lo[i] < up[j] + 3) & (lo[j] < up[i] + 3); i, j = i[m], j[m]; both = shapely.intersection(g[i], g[j]); m = shapely.area(both) > 200; i, j, both = i[m], j[m], both[m]
            if not len(i): continue
            xy, w = shapely.get_coordinates(both, return_index=True)
            def gap(P):
                c = plane(P[I[k]], a, e); c = (c[j] - c[i])[w]; d = side * (c[:, 0] * xy[:, 0] + c[:, 1] * xy[:, 1] + c[:, 2]); low, high = np.full(len(i), 1e9), np.full(len(i), -1e9); np.minimum.at(low, w, d); np.maximum.at(high, w, d); return low, high
            low, high = gap(F); under = low + high < -1.5; layer = (high - low < 4) & (np.abs(low + high) < 8); gone = np.zeros(len(P))
            for _ in range(12):
                low, high = gap(P); clash = layer & (low < .9) & (high > -.9)
                if not clash.any(): break
                lift = np.zeros(len(P)); t = np.where(under, i, j)[clash]; need = np.ceil(np.where(under, 1 + high, 1 - low)[clash] - .1); np.maximum.at(lift, I[k[t]], need[:, None]); lift = np.minimum(lift, most - gone); gone += lift; P[:, a] += side * lift
    return P

def sections(marks, tx, ty):
    """The landmarks of a tile: what goes in its head, and its arrays. Each has its own origin, given in metres from the middle of the tile."""
    head, L = [], {'lp': [], 'ln': [], 'lc': [], 'li': []}; v = t = 0
    for m in marks:
        P = layered(np.column_stack([m.p[:, 0], m.p[:, 2], -m.p[:, 1]]) * Q, m.nn[:, [0, 2, 1]] * [1, 1, -1], m.c[:, :4], m.i.astype(int)); N = np.round(m.nn[:, [0, 2, 1]] * [1, 1, -1] * 127 + 128)
        head.append({'n': m.name, **({'of': m.of} if hasattr(m, 'of') else {}), **({'site': 1} if getattr(m, 'site', False) else {}), 'at': [round(m.x - tx * 1000 - 500, 2), round(m.z, 2), round(-(m.n - ty * 1000 - 500), 2)], 'v': [v, len(P)], 'i': [t, m.i.size], 'top': round(m.top, 1), **({'move': [[round(float(a), 2) for a in (q[0], q[2], -q[1])] for q in m.move], 'secs': m.secs} if len(m.move) else {})})
        L['lp'].append(np.clip(P, -32767, 32767).astype('i2')); L['ln'].append(np.column_stack([N, m.c[:, 4]]).astype('u1')); L['lc'].append(m.c[:, :4]); L['li'].append(m.i.ravel().astype('u4')); v += len(P); t += m.i.size
    return head, {k: np.concatenate(a) for k, a in L.items()}

if __name__ == '__main__':
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from geo import CITY_DIR
    files = {f[:-4].lower(): os.path.join(sys.argv[1], f) for f in os.listdir(sys.argv[1]) if f.lower().endswith('.glb')}; os.makedirs(f'{CITY_DIR}/landmarks', exist_ok=True); total = 0
    for spec in json.load(open(f'{CITY_DIR}/landmarks.json', encoding='utf8')):
        if 'dress' in spec or spec['model'] not in files: continue  # dress.py makes the first; the rest are packed already
        d = pack(files[spec['model']], spec.get('inside'), spec.get('signs'), spec.get('cut'), spec.get('keep')); out = f"{CITY_DIR}/landmarks/{spec['model']}.npz"; np.savez_compressed(out, **d); total += os.path.getsize(out)
        print(f"{spec['name']}: {len(d['i'])} triangles, {len(d['p'])} corners, {len(d['move'])} moving parts, {os.path.getsize(out) // 1024} KB")
    print(f'{total / 1e6:.1f} MB in all')
