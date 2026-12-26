"""The line and width of the rivers a city follows, for the River conditions layer.
  river.py <ways.json or region.osm.pbf> <aerial folder>
reads cities/<CITY>/river.json and writes cities/<CITY>/static/river.json, which the page draws over its own terrain.

The line is OpenStreetMap's. Where an aerial photograph from fetch_aerial.py covers it, the width is the run of water nearest
the line, seen in green against near infrared, and the line is moved to the middle of that water. Elsewhere the width is the
median of what was measured, so it is approximate there. A ways.json is a list of {"id": way, "g": [[lon, lat], ...]}.

A reach with a "branch" is a side channel: it leaves the reach of that id, which must come first, and joins it again, so its
ends are set on that reach's line. Water of the main channel is not counted as its own, and its "width" is used where too
little of it was measured."""
import sys, os, json
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from geo import *
STEP, REACH, SMOOTH = 25., 40., 9          # metres between points; how far from the line its water may lie; points to smooth over

def ways(src, ids):
    if src.endswith('.json'): return {w['id']: np.array(w['g'], float) for w in json.load(open(src)) if w.get('id') in ids and len(w['g']) > 1}
    import osmium
    out = {}
    class H(osmium.SimpleHandler):
        def way(s, w):
            if w.id in ids: out[w.id] = np.array([[n.lon, n.lat] for n in w.nodes])
    H().apply_file(src, locations=True, idx='flex_mem'); return out

def cut(p, a, b):
    """The part of a line between the points nearest two places, resampled evenly."""
    L = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]; s = np.arange(0, L[-1], 1.); q = np.c_[np.interp(s, L, p[:, 0]), np.interp(s, L, p[:, 1])]
    i, j = (int(np.argmin(np.hypot(*(q - np.array(v, float)).T))) for v in (a, b)); q = q[i:j + 1] if i < j else q[j:i + 1][::-1]
    n = max(2, round(len(q) / STEP) + 1); k = np.linspace(0, len(q) - 1, n); return np.c_[np.interp(k, np.arange(len(q)), q[:, 0]), np.interp(k, np.arange(len(q)), q[:, 1])]

def across(q):
    t = np.gradient(q, axis=0); t /= np.linalg.norm(t, axis=1)[:, None]; return np.c_[-t[:, 1], t[:, 0]]

def measure(q, folder):
    """Width of the water at each point and how far its middle is from the line; nan where no photograph shows it."""
    import rasterio
    kept, off, nr = {}, np.arange(-120, 121, 1.), across(q); W, C = np.full(len(q), np.nan), np.full(len(q), np.nan)
    def tile(x, y):
        if (x, y) not in kept: f = f'{folder}/{x}_{y}.tif'; kept[x, y] = rasterio.open(f).read().astype(float) if os.path.exists(f) else None
        return kept[x, y]
    for k in range(len(q)):
        c = q[k] + nr[k] * off[:, None]; T = np.floor(c / TILE).astype(int); v = np.full(len(off), np.nan)
        for tx, ty in {tuple(t) for t in T}:
            a = tile(tx, ty); m = (T == (tx, ty)).all(1)
            if a is None: continue
            x, y = (c[m, 0] - tx * TILE).astype(int), TILE - 1 - (c[m, 1] - ty * TILE).astype(int); g, n = a[1][y, x], a[3][y, x]; v[m] = (g - n) / (g + n + 1)
        if np.isnan(v).any(): continue
        wet = np.r_[False, np.convolve(v > 0, np.ones(5) / 5, 'same') > .5, False]; d = np.diff(wet.astype(int)); runs = [(off[i], off[j - 1]) for i, j in zip(np.where(d == 1)[0], np.where(d == -1)[0])]
        runs = [r for r in runs if r[1] - r[0] >= 8 and r[0] < REACH and r[1] > -REACH and r[0] > off[0] and r[1] < off[-1]]
        if runs: r = max(runs, key=lambda r: r[1] - r[0]); W[k], C[k] = r[1] - r[0] + 1, (r[0] + r[1]) / 2
    return W, C

def smooth(v, fill):
    """Running median, then mean; gaps eased into the fill value over 300 m."""
    n, h, out = len(v), SMOOTH // 2, np.full(len(v), np.nan)
    for i in range(n):
        w = v[max(0, i - h):i + h + 1]; w = w[~np.isnan(w)]
        if len(w) >= 3: out[i] = np.median(w)
    ok = np.where(~np.isnan(out))[0]
    if not len(ok): return np.full(n, fill)
    d = np.abs(np.arange(n)[:, None] - ok[None]).min(1) * STEP; out = np.interp(np.arange(n), ok, out[ok]); k = np.clip(d / 300, 0, 1); out = out * (1 - k) + fill * k
    p = np.pad(out, h, mode='edge'); return np.convolve(p, np.ones(2 * h + 1) / (2 * h + 1), 'valid')

def onto(p, L):
    """The point of a line nearest to p, how far it is, and the line's width there."""
    a, b = L[:-1, :2], L[1:, :2]; ab = b - a; t = np.clip(((p - a) * ab).sum(1) / np.maximum((ab ** 2).sum(1), 1e-9), 0, 1); q = a + ab * t[:, None]; d = np.hypot(*(q - p).T); i = int(d.argmin()); return q[i], d[i], L[i, 2] * (1 - t[i]) + L[i + 1, 2] * t[i]

if __name__ == '__main__':
    src, folder = sys.argv[1:3]; conf = json.load(open(os.path.join(CITY_DIR, 'river.json'), encoding='utf8')); R = conf['reaches']; G = ways(src, {r['way'] for r in R}); M = []
    for r in R: q = cut(np.column_stack(fwd(*G[r['way']].T)), r['from'], r['to']); M.append((q, *measure(q, folder)))
    mid = float(np.median(np.concatenate([w[~np.isnan(w)] for r, (_, w, _) in zip(R, M) if 'branch' not in r]))); out, done = [], {}
    for r, (q, W, C) in zip(R, M):
        fill = mid
        if 'branch' in r:
            main = done[r['branch']]; near = np.array([(lambda d, w: d < w / 2 + 25)(*onto(p, main)[1:]) for p in q]); W[near] = C[near] = np.nan; own = W[~np.isnan(W)]; fill = float(np.median(own)) if len(own) > 2 else r['width']
        w, c = smooth(W, fill), smooth(C, 0.); c[0] = c[-1] = 0; q = q + across(q) * c[:, None]
        q[1:-1] = [q[max(0, i - 2):i + 3].mean(0) for i in range(1, len(q) - 1)]          # a river has no corners
        if 'branch' in r: q[0], q[-1] = onto(q[0], main)[0], onto(q[-1], main)[0]
        done[r['id']] = np.c_[q, w]
        out.append({**{k: r[k] for k in ('id', 'name', 'gauge', 'color', 'pool', 'branch') if k in r}, 'line': [v for p, h in zip(q, w) for v in (round(float(p[0]), 1), round(float(p[1]), 1), round(float(h)))]})
        print(f"{r['id']}: {len(q)} points, {np.hypot(*np.diff(q, axis=0).T).sum() / 1000:.1f} km, width {w.min():.0f} to {w.max():.0f} m, measured along {100 * (~np.isnan(W)).mean():.0f}%")
    f = os.path.join(CITY_DIR, 'static/river.json'); json.dump({'about': conf['about'], 'reaches': out}, open(f, 'w', encoding='utf8'), separators=(',', ':'), ensure_ascii=False); print(f'median width {mid:.0f} m; {os.path.getsize(f) / 1000:.0f} kB')
