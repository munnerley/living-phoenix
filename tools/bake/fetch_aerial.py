"""Aerial photographs of the city, one 1 km tile at a time, in the bake's own frame: 1000 x 1000 pixels of 1 m, four bands
(red, green, blue, near infrared). bake.json names the ArcGIS image service: { "aerial": "https://.../ImageServer" }.
  fetch_aerial.py <out folder> "x0,y0,x1,y1;..."     boxes of tile numbers, ends included; without them, the whole map
Tiles already there are kept. The local frame is a plain scaling of longitude and latitude, so asking the service for a
box of degrees gives pixels that line up with it."""
import sys, os, json, time, urllib.parse, urllib.request, concurrent.futures as cf
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from geo import *

def boxes(spec):
    if not spec: return [(x, y) for x in range(TX0, TX1 + 1) for y in range(TY0, TY1 + 1)]
    out = []
    for b in spec.split(';'):
        x0, y0, x1, y1 = (int(v) for v in b.split(',')); out += [(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]
    return out

if __name__ == '__main__':
    out, tiles = sys.argv[1], boxes(sys.argv[2] if len(sys.argv) > 2 else ''); os.makedirs(out, exist_ok=True)
    url = json.load(open(os.path.join(CITY_DIR, 'bake.json'), encoding='utf8'))['aerial']
    def get(t):
        f = f'{out}/{t[0]}_{t[1]}.tif'
        if os.path.exists(f): return 0
        (w, e), (s, n) = inv(np.array([t[0], t[0] + 1]) * TILE, np.array([t[1], t[1] + 1]) * TILE)
        q = urllib.parse.urlencode(dict(bbox=f'{w},{s},{e},{n}', bboxSR=4326, imageSR=4326, size=f'{TILE},{TILE}', format='tiff', pixelType='U8', interpolation='RSP_BilinearInterpolation', adjustAspectRatio='false', f='image'))
        for k in range(4):
            try:
                b = urllib.request.urlopen(urllib.request.Request(f'{url}/exportImage?{q}', headers={'User-Agent': 'living-city-bake'}), timeout=90).read()
                if b[:2] not in (b'II', b'MM'): raise ValueError(b[:200])
                open(f + '.part', 'wb').write(b); os.replace(f + '.part', f); return len(b)
            except Exception as x:
                if k == 3: print('failed', t, x, flush=True); return -1
                time.sleep(2 * 2 ** k)
    t0 = time.time()
    with cf.ThreadPoolExecutor(6) as ex: r = list(ex.map(get, tiles))
    print(f'aerial: {len(tiles)} tiles, {sum(v > 0 for v in r)} fetched, {sum(v < 0 for v in r)} failed, {sum(max(v, 0) for v in r) / 1e6:.0f} MB in {time.time() - t0:.0f} s')
    if any(v < 0 for v in r): sys.exit(1)
