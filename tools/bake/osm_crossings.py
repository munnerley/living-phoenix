"""What OpenStreetMap knows of a city's street crossings, for junctions.py: OSM PBF -> osm/crossings.pkl, in local metres, beside the layers of osm_extract.py.
  osm_crossings.py .geo/<city>/osm/region.osm.pbf .geo/<city>/osm/crossings.pkl
  walk    (line, paint)          each place to cross on foot: painted with 'lines' across the road, with 'bars' along it, or as a 'ladder', both; '' where there is no paint
  signal  (x, n)                 traffic lights, at the crossing or at the stop line of one arm
  stop    (x, n, way)            stop signs, and which way along the road they face: 1, -1 or 0 for unknown
  turns   {road: lanes}          turn:lanes of one-way roads, from the left, by the ends of the road (key below)
  rings   {road}                 roundabouts, by the same key"""
import sys, pickle, time, osmium, shapely
from shapely import wkb
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from geo import *

BARS = {'zebra', 'zebra:paired', 'zebra:double', 'zebra:bicolour', 'skewed'}
LADDER = {'ladder', 'ladder:skewed', 'ladder:paired', 'surface', 'rainbow'}
def key(g):
    """A road by its two ends and its number of points: osm_extract.py keeps no other name for it."""
    c = shapely.get_coordinates(g); return (*(round(float(v), 2) for v in (*c[0], *c[-1])), len(c))
def paint(t):
    """How a crosswalk is painted, or '' if it is not. Where the map says only that there is one, it is the plain kind."""
    m, c = t.get('crossing:markings', ''), t.get('crossing', '')
    if m == 'no' or c in ('no', 'informal') or (not m and c == 'unmarked'): return ''
    if m in BARS or c == 'zebra': return 'bars'
    if m in LADDER: return 'ladder'
    return 'lines' if m or any(v in ('marked', 'traffic_signals', 'uncontrolled', 'pedestrian_signals') for v in c.split(';')) else ''

if __name__ == '__main__':
    pbf, out = sys.argv[1:3]; t0 = time.time(); fab = osmium.geom.WKBFactory(); X = dict(walk=[], signal=[], stop=[], turns={}, rings=set()); PAD = .015
    inb = lambda lon, lat: W - PAD < lon < E + PAD and S - PAD < lat < N + PAD
    for o in osmium.FileProcessor(pbf).with_locations().with_filter(osmium.filter.KeyFilter('highway')):
        t = o.tags; hw = t.get('highway')
        if o.is_node():
            if hw not in ('traffic_signals', 'stop') or not inb(o.location.lon, o.location.lat): continue
            x, n = (float(v) for v in fwd(o.location.lon, o.location.lat))
            if hw == 'stop': X['stop'].append((x, n, {'forward': 1, 'backward': -1}.get(t.get('direction', ''), 0)))
            else: X['signal'].append((x, n))
        elif o.is_way():
            walk = 'crossing' in (t.get('footway'), t.get('cycleway'), t.get('path')); lanes = t.get('turn:lanes') if t.get('oneway') == 'yes' else None; ring = t.get('junction') in ('roundabout', 'circular')
            if not (walk or lanes or ring): continue
            try: g = to_local(wkb.loads(fab.create_linestring(o), hex=True))
            except Exception: continue
            if walk: X['walk'].append((g, paint(t)))
            else:
                if lanes: X['turns'][key(g)] = lanes
                if ring: X['rings'].add(key(g))
    print({k: len(v) for k, v in X.items()}, round(time.time() - t0)); pickle.dump(X, open(out, 'wb'), protocol=5)
