"""Real trees for the bake, from what the city lists under "trees" in bake.json. All of it is optional.
"inventories": ArcGIS point layers of surveyed trees, [{"url": ".../FeatureServer/0", "species": field, "feet": field of heights such as "15-30", "inches": field of trunk widths}]
"vegetation":  an ArcGIS image service of plant communities (LANDFIRE's Existing Vegetation Type covers the United States)
"plants":      what grows in each of its classes, {"7109": {"saguaro": 0.2, "shrub": 0.8}}; read by bake.py
Writes trees.npy (x, n, height in metres, kind, look) and veg.tif to the folder given. find_trees.py then places them on the crowns a laser survey shows."""
import sys, json, re, os, time, urllib.request, urllib.parse, concurrent.futures as cf, numpy as np
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from geo import *
# the order is the renderer's: KINDS in web/src/engine/trees.ts
KINDS = ['any', 'shrub', 'saguaro', 'palm', 'paloverde', 'mesquite', 'broadleaf', 'conifer']
GENERA = [
    ('saguaro', r'carnegi|pachycereus|stenocereus|cereus|trichocereus'),
    ('palm', r'washingtonia|phoenix|syagrus|chamaerops|brahea|butia|sabal|trachycarpus|livistona|archontophoenix|cocos|roystonea|arecaceae'),
    ('paloverde', r'parkinsonia|cercidium'),
    ('mesquite', r'prosopis|neltuma|strombocarpa|acacia|vachellia|senegalia|mariosousa|olneya|lysiloma|chilopsis|ebenopsis|pithecellobium|havardia|leucaena|caesalpinia cacalaco|psorothamnus'),
    ('shrub', r'lantana|salvia|calliandra|agave|hesperaloe|fouquieria|nerium|tecoma|senna|dasylirion|yucca|opuntia|cylindropuntia|ferocactus|leucophyllum|dodonaea|caesalpinia|larrea|muhlenbergia|nolina|aloe|encelia|simmondsia|bougainvillea|rosmarinus|ruellia'),
    ('conifer', r'pinus|cupressus|hesperocyparis|juniperus|thuja|platycladus|cedrus|picea|abies|pseudotsuga|tsuga|taxodium|sequoia|metasequoia|araucaria|taxus|larix'),
]
# some that stand out within their kind; 0 is none of these. The order is the renderer's: LOOKS in web/src/engine/trees.ts
LOOKS = ['', 'date palm', 'eucalyptus', 'olive', 'citrus', 'cypress', 'ironwood']
LOOK = [('date palm', r'phoenix '), ('eucalyptus', r'eucalyptus|corymbia'), ('olive', r'olea'), ('citrus', r'citrus|x citrofortunella'), ('cypress', r'cupressus|hesperocyparis|juniperus|thuja|platycladus'), ('ironwood', r'olneya')]
def botanical(s):
    """The Latin name, also from "palm, California fan (Washingtonia filifera)"."""
    m = re.search(r'\(([^)]+)\)\s*$', s); return (m.group(1) if m else s).lower().strip()
def look(species): s = botanical(species); return next((LOOKS.index(k) for k, r in LOOK if re.match(r, s)), 0)
def kind(species):
    s = botanical(species)
    if not s or re.match(r'vacant|stump|dead|removed|unsuitable|none\b|n/a', s): return None
    return next((k for k, r in GENERA if re.match(rf'(x )?({r})', s)), 'broadleaf')
TALL = {'saguaro': (4, 9), 'palm': (8, 18), 'shrub': (1.4, 2.6), 'paloverde': (3.5, 8), 'mesquite': (3.5, 9), 'broadleaf': (4, 14), 'conifer': (6, 18)}
def height_m(k, feet, inches, r):
    lo, hi = TALL[k]; f = [float(v) for v in re.findall(r'\d+', str(feet or ''))]
    if f and k != 'shrub': a = f[0]; b = f[1] if len(f) > 1 else a * 1.2; return min(30., max(2., (a + (b - a) * (.35 + .5 * r)) * .3048))
    try: d = min(1., max(0., float(inches) / 24))
    except (TypeError, ValueError): d = r
    return lo + (hi - lo) * min(1., .7 * d + .3 * r)  # no height on record: estimated from the trunk
def get(u):
    for a in range(4):
        try: return urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'living-city-bake'}), timeout=90).read()
        except Exception:
            if a == 3: raise
            time.sleep(2 * a + 1)
def inventory(c):
    q = dict(where='1=1', geometry=f'{W},{S},{E},{N}', geometryType='esriGeometryEnvelope', inSR=4326, f='json')
    n = json.loads(get(c['url'] + '/query?' + urllib.parse.urlencode({**q, 'returnCountOnly': 'true'})))['count']
    oid = json.loads(get(c['url'] + '?f=json')); page = min(2000, oid.get('maxRecordCount') or 1000); oid = oid.get('objectIdField') or 'OBJECTID'
    f = [c[k] for k in ('species', 'feet', 'inches') if c.get(k)]
    def part(o): return json.loads(get(c['url'] + '/query?' + urllib.parse.urlencode({**q, 'outFields': ','.join(f), 'outSR': 4326, 'orderByFields': oid, 'resultOffset': o, 'resultRecordCount': page}))).get('features', [])
    with cf.ThreadPoolExecutor(4) as ex: rows = [r for p in ex.map(part, range(0, n, page)) for r in p]
    assert len(rows) == n, f"{c['url']}: {len(rows)} of {n} trees came back"
    out = []
    for i, r in enumerate(rows):
        a, g = r['attributes'], r.get('geometry') or {}; k = kind(str(a.get(c['species']) or ''))
        if k is None or not isinstance(g.get('x'), (int, float)): continue
        x, y = fwd(g['x'], g['y']); out.append((float(x), float(y), height_m(k, a.get(c.get('feet')), a.get(c.get('inches')), (i * .61803) % 1), KINDS.index(k), look(str(a[c['species']]))))
    print(f"{c['url'].split('/services/')[-1]}: {n} records, {len(out)} trees", flush=True); return out
if __name__ == '__main__':
    out = sys.argv[1]; os.makedirs(out, exist_ok=True); T = json.load(open(os.path.join(CITY_DIR, 'bake.json'), encoding='utf8')).get('trees') or {}
    if T.get('vegetation'):
        p = .005; w, h = round((X1 - X0) / 30), round((N1 - N0) / 30)
        q = dict(bbox=f'{W - p},{S - p},{E + p},{N + p}', bboxSR=4326, imageSR=4326, size=f'{w},{h}', format='tiff', pixelType='S16', interpolation='RSP_NearestNeighbor', f='image')
        b = get(T['vegetation'] + '/exportImage?' + urllib.parse.urlencode(q)); assert b[:2] in (b'II', b'MM'), b[:300]
        open(out + '/veg.tif', 'wb').write(b); print(f'vegetation {w} x {h}', flush=True)
    P = np.array([t for c in T.get('inventories', []) for t in inventory(c)], 'f8').reshape(-1, 5)
    np.save(out + '/trees.npy', P); print(len(P), 'surveyed trees', {k: int((P[:, 3] == i).sum()) for i, k in enumerate(KINDS) if i}, flush=True)
