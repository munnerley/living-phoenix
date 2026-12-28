"""What OpenStreetMap knows of a city's golf courses, for golf.py: OSM PBF -> osm/golf.pkl, in local metres, beside the layers of osm_extract.py.
  osm_golf.py .geo/<city>/osm/region.osm.pbf .geo/<city>/osm/golf.pkl
  area    (polygon, kind)        fairway, rough, green, tee, bunker, driving_range, and the ponds that are part of a hole
  path    (line, width)          cart paths that are not drawn as roads or paths already
  pin     (x, n)                 the holes in the greens
  hole    (line, number, par)    the way each hole is played, from the tee"""
import sys, pickle, time, collections, osmium, shapely
from shapely import wkb
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from geo import *

KINDS = {'fairway': 'fairway', 'rough': 'rough', 'green': 'green', 'putting_green': 'green', 'practice_green': 'green', 'tee': 'tee', 'bunker': 'bunker', 'driving_range': 'range', 'water_hazard': 'water', 'lateral_water_hazard': 'water'}

if __name__ == '__main__':
    pbf, out = sys.argv[1:3]; t0 = time.time(); fab = osmium.geom.WKBFactory(); X = dict(area=[], path=[], pin=[], hole=[]); PAD = .015; bad = 0
    inb = lambda lon, lat: W - PAD < lon < E + PAD and S - PAD < lat < N + PAD
    for o in osmium.FileProcessor(pbf).with_locations().with_areas(osmium.filter.KeyFilter('golf')).with_filter(osmium.filter.KeyFilter('golf')):
        t = o.tags; kind = t.get('golf')
        try:
            if o.is_node():
                if kind == 'pin' and inb(o.location.lon, o.location.lat): X['pin'].append(tuple(float(v) for v in fwd(o.location.lon, o.location.lat)))
            elif o.is_area():
                if kind in KINDS and (g := to_local(wkb.loads(fab.create_multipolygon(o), hex=True))).area > 4: X['area'].append((g if g.is_valid else g.buffer(0), KINDS[kind]))
            elif o.is_way() and kind in ('cartpath', 'hole', 'path'):
                g = to_local(wkb.loads(fab.create_linestring(o), hex=True))
                if kind == 'hole': X['hole'].append((g, t.get('ref', ''), t.get('par', '')))
                elif not t.get('highway'): X['path'].append((g, 2.4))
        except Exception: bad += 1
    m = shapely.box(X0, N0, X1, N1); X['area'] = [v for v in X['area'] if v[0].intersects(m)]; X['path'] = [v for v in X['path'] if v[0].intersects(m)]; X['hole'] = [v for v in X['hole'] if v[0].intersects(m)]
    pickle.dump(X, open(out, 'wb'), protocol=5); print({k: len(v) for k, v in X.items()}, dict(collections.Counter(k for _, k in X['area'])), bad, 'unreadable', f'{time.time() - t0:.0f} s')
