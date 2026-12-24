"""Heights measured from the air: a public USGS laser survey, kept as two small height maps for each 1 km tile. bake.json names
the survey: { "lidar": "https://s3-us-west-2.amazonaws.com/usgs-lidar-public/<name>/" } (github.com/hobuinc/usgs-lidar lists them).
  fetch_lidar.py <out folder> "x0,y0,x1,y1;..." [depth]     boxes of tile numbers, ends included; depth 10 is about 4 points a square metre
Each <x>_<y>.npz holds, as rows from the north, in centimetres above "base":
  ground  1000 x 1000   the bare earth, carried on under buildings
  top     2000 x 2000   the highest thing in each half metre
Tiles already there are kept. The survey is an Entwine Point Tile octree, so only the points of a tile are fetched."""
import sys, os, io, json, time, urllib.request, concurrent.futures as cf, numpy as np
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from geo import *
from fetch_aerial import boxes
R = 6378137.; TOP = 2000
def merc(lon, lat): return np.radians(lon) * R, np.log(np.tan(np.pi / 4 + np.radians(lat) / 2)) * R
def unmerc(x, y): return np.degrees(x / R), np.degrees(2 * np.arctan(np.exp(y / R)) - np.pi / 2)
class Survey:
    def __init__(s, url): s.url = url; s.kept = {}; b = json.loads(s.get('ept.json'))['bounds']; s.b, s.size = b, b[3] - b[0]
    def get(s, p):
        for k in range(5):
            try: return urllib.request.urlopen(urllib.request.Request(s.url + p, headers={'User-Agent': 'living-city-bake'}), timeout=60).read()
            except Exception:
                if k == 4: raise
                time.sleep(1.5 ** k)
    def pages(s, k):
        if k not in s.kept: s.kept[k] = json.loads(s.get(f'ept-hierarchy/{k}.json'))
        return s.kept[k]
    def nodes(s, x0, y0, x1, y1, deep):
        out = []; st = [(0, 0, 0, 0, s.pages('0-0-0-0'))]
        while st:
            d, x, y, z, H = st.pop(); k = f'{d}-{x}-{y}-{z}'; c = H.get(k)
            if c is None: continue
            q = s.size / 2 ** d; ax, ay = s.b[0] + x * q, s.b[1] + y * q
            if ax >= x1 or ax + q <= x0 or ay >= y1 or ay + q <= y0: continue
            if c == -1: H = s.pages(k); c = H[k]
            if c > 0: out.append(k)
            if d < deep: st += [(d + 1, 2 * x + (i & 1), 2 * y + (i >> 1 & 1), 2 * z + (i >> 2), H) for i in range(8)]
        return out
    def points(s, tx, ty, deep):
        """Every point of a tile down to a depth: x, n, z, class."""
        import laspy
        (w, e), (so, no) = inv(np.array([tx, tx + 1]) * TILE, np.array([ty, ty + 1]) * TILE); (x0, x1), (y0, y1) = merc(np.array([w, e]), np.array([so, no])); P = []
        with cf.ThreadPoolExecutor(6) as ex:
            for raw in ex.map(lambda k: s.get(f'ept-data/{k}.laz'), s.nodes(x0, y0, x1, y1, deep)):
                l = laspy.read(io.BytesIO(raw)); X, Y = np.asarray(l.x), np.asarray(l.y); m = (X >= x0) & (X < x1) & (Y >= y0) & (Y < y1)
                if m.any(): P.append(np.column_stack([*fwd(*unmerc(X[m], Y[m])), np.asarray(l.z)[m], np.asarray(l.classification)[m]]))
        return np.concatenate(P) if P else np.zeros((0, 4))
def highest(r, c, z, n):
    g = np.full((n, n), np.nan); o = np.argsort(z); g[r[o], c[o]] = z[o]; return g
def fill(g):
    from scipy import ndimage
    bad = ~np.isfinite(g)
    if not bad.any(): return g
    i = ndimage.distance_transform_edt(bad, return_distances=False, return_indices=True); return g[tuple(i)]
def maps(P, tx, ty):
    from scipy import ndimage
    P = P[~np.isin(P[:, 3], (7, 18))]; x, y, z = P[:, 0] - tx * TILE, (ty + 1) * TILE - P[:, 1], P[:, 2]
    at = lambda n: (np.clip((y * n / TILE).astype(int), 0, n - 1), np.clip((x * n / TILE).astype(int), 0, n - 1))
    g = P[:, 3] == 2; r, c = at(1000); cnt = np.bincount(r[g] * 1000 + c[g], minlength=10 ** 6); s = np.bincount(r[g] * 1000 + c[g], z[g], minlength=10 ** 6)
    with np.errstate(all='ignore'): G = (s / cnt).reshape(1000, 1000)
    hole = ~np.isfinite(G); G = fill(G); G = np.where(hole, ndimage.gaussian_filter(G, 6), G)
    up = ~np.isin(P[:, 3], (9, 17, 20)); r2, c2 = at(TOP); T = highest(r2[up], c2[up], z[up], TOP)
    w = np.where(np.isfinite(T), T, -1e9); w = ndimage.maximum_filter(w, 3); T = np.where(np.isfinite(T), T, np.where(w > -1e8, w, np.nan)); T = fill(T)
    base = float(np.floor(min(G.min(), T.min()))); cm = lambda a: np.clip(np.round((a - base) * 100), 0, 65535).astype('u2')
    return dict(ground=cm(G), top=cm(T), base=base, points=len(P))
def one(a):
    url, out, tx, ty, deep = a; f = f'{out}/{tx}_{ty}.npz'
    if os.path.exists(f): return 0
    global SV
    if 'SV' not in globals(): SV = Survey(url)
    try:
        P = SV.points(tx, ty, deep)
        if len(P) < 1000 or not (P[:, 3] == 2).any(): return -1
        np.savez_compressed(f + '.part.npz', **maps(P, tx, ty)); os.replace(f + '.part.npz', f); return len(P)
    except Exception as x: print('failed', tx, ty, repr(x)[:200], flush=True); return -1
if __name__ == '__main__':
    from multiprocessing import Pool
    out, tiles, deep = sys.argv[1], boxes(sys.argv[2] if len(sys.argv) > 2 else ''), int(sys.argv[3]) if len(sys.argv) > 3 else 10; os.makedirs(out, exist_ok=True)
    url = json.load(open(os.path.join(CITY_DIR, 'bake.json'), encoding='utf8'))['lidar'].rstrip('/') + '/'; t0 = time.time(); n = []
    with Pool(int(os.environ.get("JOBS", 8))) as p:
        for k, v in enumerate(p.imap_unordered(one, [(url, out, *t, deep) for t in tiles])):
            n.append(v)
            if k % 16 == 15: print(f'{k + 1}/{len(tiles)} tiles, {time.time() - t0:.0f} s', flush=True)
    print(f'lidar: {len(tiles)} tiles, {sum(v > 0 for v in n)} fetched, {sum(v < 0 for v in n)} without data, {sum(max(v, 0) for v in n) / 1e6:.0f} million points in {time.time() - t0:.0f} s')
