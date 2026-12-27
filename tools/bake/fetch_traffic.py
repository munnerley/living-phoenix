"""How many vehicles a day the roads of the city carry, as counted. bake.json names the ArcGIS service that holds the counts:
{ "traffic": { "counts": "https://.../FeatureServer/0", "field": "AADT", "route": "RouteId" } }.
  fetch_traffic.py <out folder>
Writes counts.json there: [[route, vehicles a day, how it was counted, [[[lon, lat], ...], ...]], ...] for every stretch within the map."""
import sys, os, json, time, urllib.parse, urllib.request, concurrent.futures as cf
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from geo import *

def ask(url, **q):
    for k in range(4):
        try:
            r = json.load(urllib.request.urlopen(urllib.request.Request(f'{url}/query', data=urllib.parse.urlencode({'f': 'json', **q}).encode(), headers={'User-Agent': 'living-city-bake'}), timeout=90))
            if 'error' in r: raise ValueError(r['error'])
            return r
        except Exception:
            if k == 3: raise
            time.sleep(2 * 2 ** k)

if __name__ == '__main__':
    out, T = sys.argv[1], json.load(open(os.path.join(CITY_DIR, 'bake.json'), encoding='utf8'))['traffic']; os.makedirs(out, exist_ok=True)
    (w, e), (s, n) = inv(np.array([TX0, TX1 + 1]) * TILE, np.array([TY0, TY1 + 1]) * TILE); f, r = T.get('field', 'AADT'), T.get('route', 'RouteId')
    box = dict(where=f'{f}>0', geometry=f'{w},{s},{e},{n}', geometryType='esriGeometryEnvelope', inSR=4326, spatialRel='esriSpatialRelIntersects')
    ids = ask(T['counts'], returnIdsOnly='true', **box); key, ids = ids['objectIdFieldName'], sorted(ids['objectIds'])
    part = lambda q: ask(T['counts'], where=f'{key} in ({",".join(map(str, q))})', outFields=','.join([f, r, *([T['how']] if T.get('how') else [])]), outSR=4326, geometryPrecision=6, returnGeometry='true')['features']
    with cf.ThreadPoolExecutor(6) as ex: got = [x for p in ex.map(part, [ids[i:i + 400] for i in range(0, len(ids), 400)]) for x in p]
    rows = [[(x['attributes'][r] or '').rstrip(), round(x['attributes'][f]), x['attributes'].get(T.get('how')) or '', x['geometry']['paths']] for x in got if x.get('geometry')]
    json.dump(rows, open(f'{out}/counts.json', 'w'), separators=(',', ':')); print(f'traffic: {len(ids)} stretches counted, {len(rows)} with a line')
