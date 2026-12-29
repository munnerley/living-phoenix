"""Airfields as they are painted: runway numbers and stripes, the lines to a stand, and helicopter pads, on the ground or on a roof.

  airfields.py <folder of the pack>    writes cities/<CITY>/airfields.json from the pack's Data/Ground.geojson.gz
  airfields.py trees <folder of a map> <layers.pkl>    takes the trees off the airports of a map that is baked already (then run codec.py on it)

airfields.json holds "runways" {"line" [[lat, lon], ...], "ref" (its numbers, "07R/25L"), "width" in metres if it is known, "kind" (dirt, or closed: neither has lights or
paint)}, "lines" (taxilanes and the way in to a stand) and "pads" {"at", "r", "turn"}. Without the file the bake draws runways and taxiways as the maps have them.
The numbers and stripes are of the size and at the place that the standard gives (FAA AC 150/5340-1): what is painted on each real runway was not surveyed."""
import gzip, json, math, os, re, sys
import numpy as np, shapely
from shapely.geometry import LineString, Point, Polygon, shape

WHITE, YELLOW, CLEAR, RUNWAY, TAXIWAY, APRON, BIG = 0, 1, 2, 0, 4, 8, 16     # how web/src/engine/ground.ts reads paint: 64 and the ink, what it is on, and whether it is large enough to be seen from afar
BARE = {'dirt', 'gravel', 'unpaved', 'grass', 'sand', 'earth'}
GLYPH = {'0': [[(0, .15), (0, .85), (.2, 1), (.8, 1), (1, .85), (1, .15), (.8, 0), (.2, 0), (0, .15)]], '1': [[(.2, .8), (.55, 1), (.55, 0)]], '2': [[(0, .82), (.2, 1), (.8, 1), (1, .82), (1, .6), (0, .05), (1, .05)]],
         '3': [[(0, .85), (.2, 1), (.8, 1), (1, .85), (1, .66), (.75, .53), (.35, .53)], [(.75, .53), (1, .4), (1, .15), (.8, 0), (.2, 0), (0, .15)]], '4': [[(.75, 0), (.75, 1), (0, .3), (1.05, .3)]], '5': [[(1, 1), (0, 1), (0, .58), (.75, .58), (1, .42), (1, .16), (.8, 0), (.2, 0), (0, .15)]],
         '6': [[(.85, 1), (.25, .78), (0, .42), (0, .15), (.2, 0), (.8, 0), (1, .15), (1, .4), (.8, .53), (.1, .53)]], '7': [[(0, 1), (1, 1), (.35, 0)]], '8': [[(.2, .53), (0, .66), (0, .85), (.2, 1), (.8, 1), (1, .85), (1, .66), (.8, .53), (.2, .53), (0, .4), (0, .15), (.2, 0), (.8, 0), (1, .15), (1, .4), (.8, .53)]],
         '9': [[(.15, 0), (.75, .22), (1, .58), (1, .85), (.8, 1), (.2, 1), (0, .85), (0, .6), (.2, .47), (.9, .47)]], 'L': [[(0, 1), (0, .05), (1, .05)]], 'C': [[(1, .85), (.8, 1), (.2, 1), (0, .85), (0, .15), (.2, 0), (.8, 0), (1, .15)]], 'R': [[(0, 0), (0, 1), (.75, 1), (1, .86), (1, .63), (.75, .5), (0, .5)], [(.5, .5), (1, 0)]],
         'H': [[(0, 0), (0, 1)], [(1, 0), (1, 1)], [(0, .5), (1, .5)]]}

def metres(w):
    m = re.fullmatch(r"\s*([0-9.]+)\s*(m|ft|')?\s*", w or ''); return float(m[1]) * (.3048 if m[2] in ('ft', "'") else 1) if m else None

def glyph(ch, h, w, t):
    """A letter as an outline, its foot at the middle of (0, 0), h high, w wide and drawn with a line t wide."""
    return shapely.union_all([LineString([((x - .5) * (w - t), t / 2 + y * (h - t)) for x, y in l]).buffer(t / 2, cap_style='square', join_style='mitre', mitre_limit=2) for l in GLYPH[ch]])

def prepare(folder, out, fwd):
    """What the map does not draw yet, out of the pack's own list of what is on the ground."""
    F = json.load(gzip.open(folder + '/Data/Ground.geojson.gz'))['features']; ll = lambda g: [[round(y, 6), round(x, 6)] for x, y in shapely.get_coordinates(g).tolist()]; local = lambda g: shapely.transform(g, lambda c: np.column_stack(fwd(c[:, 0], c[:, 1]))); R, N, P, seen = [], [], [], set()
    for f in F:
        p, g = f['properties'], shape(f['geometry']); k = p['feature']
        if p['record'] in seen: continue
        if k == 'runway':
            if p['basis'].startswith('Illustrative'): continue  # placed by hand in the pack: nobody has mapped one there
            r = {'line': ll(g)}; ref = (p.get('ref') or '').replace(' ', ''); w = metres(p.get('width')); dirt = p.get('surface') in BARE
            if re.fullmatch(r'\d\d?[LCR]?/\d\d?[LCR]?', ref): r['ref'] = ref
            if w and w < 65: r['width'] = round(w, 1)  # none is wider: more is a slip in the maps
            if dirt or p['id'][:2] in ('HF', 'RC'): r['kind'] = 'dirt' if dirt else 'closed'
            R.append(r)
        elif k in ('taxilane', 'parking_position') and g.geom_type == 'LineString': N.append(ll(g))
        elif k == 'helipad' and g.geom_type != 'Point' and (a := local(g)).area > 60:
            q = shapely.get_coordinates(shapely.minimum_rotated_rectangle(a))[:3]; e = q[1] - q[0] if np.hypot(*(q[1] - q[0])) > np.hypot(*(q[2] - q[1])) else q[2] - q[1]
            c = shapely.centroid(g); P.append({'at': [round(c.y, 6), round(c.x, 6)], 'r': round(min(12., .44 * math.sqrt(a.area)), 1), 'turn': round(math.degrees(math.atan2(e[0], e[1])) % 180)})
        else: continue
        seen.add(p['record'])
    j = lambda v: json.dumps(v, ensure_ascii=False); note = 'Runways, taxilanes, stands and helicopter pads: (c) OpenStreetMap contributors (ODbL), by way of the airfields and malls pack; tools/bake/airfields.py says what each entry means'
    open(out + '/airfields.json', 'w', encoding='utf8').write('{\n "note": ' + j(note) + ',\n' + ',\n'.join(f' "{k}": [\n  ' + ',\n  '.join(map(j, v)) + '\n ]' for k, v in (('runways', R), ('lines', N), ('pads', P))) + '\n}\n'); print(len(R), 'runways,', len(N), 'lines,', len(P), 'pads')

def treeless(areas, runs):
    """Where no tree stands: all the ground of an airport. A private or a military field has homes and streets on it too, whose trees stay: there it is only what lies along a runway, a taxiway or an apron.
    areas are [(outline, class, name, 'private' or '')], runs [(line, width)]."""
    ports = [(shapely.union_all([Polygon(p.exterior) for p in shapely.get_parts(shapely.make_valid(g)) if p.geom_type == 'Polygon']), s) for g, c, _, s in areas if c == 'aerodrome'];  # its terminals are in a hole of some
    own = [g for g, s in ports if s == 'private']; out = [g for g, s in ports if s != 'private']
    if own: way = shapely.union_all([g.buffer(w / 2 + 25) for g, w in runs] + [g.buffer(15) for g, c, *_ in areas if c == 'apron']); out += [shapely.intersection(g, way) for g in own]
    g = shapely.union_all(out) if out else Polygon(); shapely.prepare(g); return g

def clear_trees(city, layers):
    """Takes them out of the tiles of a map, and says how many went from which tile."""
    import codec, pickle
    with open(layers, 'rb') as f, open(city + '/meta.json') as m: L, size = pickle.load(f), json.load(m)['tile']
    num = lambda w, d: float(w) if w.replace('.', '').isdigit() else d; none = treeless(L['area'], [(g, num(w, 45 if k == 'runway' else 22)) for g, k, _, w in L['runway']]); gone = {}
    for x, y in sorted({(x, y) for p in shapely.get_parts(none) for b in [[math.floor(v / size) for v in p.bounds]] for x in range(b[0], b[2] + 1) for y in range(b[1], b[3] + 1)}):
        f = f'{city}/t/{x}_{y}.bin'
        if not os.path.exists(f + '.gz'): continue
        head, s = codec.read(f + '.gz')
        if 't' not in s: continue
        t = s['t']; stay = ~shapely.contains_xy(none, t[:, 0] / 16 + (x + .5) * size, (y + .5) * size - t[:, 2] / 16)
        if stay.all(): continue
        gone[x, y] = int((~stay).sum()); codec.write(f, head, {k: (v[stay] if stay.any() else None) if k in ('t', 'w', 'x') else v for k, v in s.items()})
    return gone

class Airfields:
    """What is painted on the airfields of a city."""
    def __init__(s, folder, fwd):
        f = folder + '/airfields.json'; s.on = os.path.exists(f); s.flat, s.runs, s.pads = [], [], []
        if not s.on: return
        d = json.load(open(f, encoding='utf8')); at = lambda l: np.column_stack(fwd(np.array(l, float)[:, 1], np.array(l, float)[:, 0]))
        s.runs = [(LineString(at(r['line'])), r) for r in d['runways']]; s.pads = [(*at([p['at']])[0], p['r'], p['turn']) for p in d['pads']]; s.lines = [LineString(at(l)) for l in d['lines']]
        for g in s.lines: s.flat += [(g.buffer(4.5, cap_style='flat'), 'apron', 0), (g.buffer(.16, cap_style='flat'), 'paint', 64 + YELLOW + APRON)]
        best = {}
        for g, r in s.runs:  # a runway in several pieces has ends that are not for landing on: the numbers are on the longest
            if 'ref' in r and 'kind' not in r and g.length > 600 and (k := next((k for k, (h, _) in best.items() if k[0] == r['ref'] and h.distance(g) < 60), (r['ref'], id(r)))) and (k not in best or g.length > best[k][0].length): best[k] = g, r
        for g, r in best.values(): s.flat += s.numbers(g, r['ref'], s.wide(g, r))
        s.tree = shapely.STRtree([f[0] for f in s.flat])
    def wide(s, g, r): return r.get('width') or (46. if g.length >= 2300 else 30. if g.length >= 1200 else 18.)
    def runway(s, g, w):
        """How a runway of the maps is drawn: its width and what it is made of."""
        m = g.interpolate(.5, normalized=True)
        for h, r in s.runs:
            if h.distance(m) < 3 and abs(h.length - g.length) < .1 * g.length: return s.wide(h, r), {'dirt': 'construction', 'closed': 'service'}.get(r.get('kind'), 'runway')
        return w, 'runway'
    def numbers(s, g, ref, w):
        """The marks at both ends of a runway w wide, from the end inward: stripes, letter, number, and where to put the wheels down."""
        c, out = shapely.get_coordinates(g), []; names = ref.split('/'); h = c[-1] - c[0]; far = np.hypot(*h); way = math.degrees(math.atan2(*h)) % 360
        if abs((way - 10 * int(re.match(r'\d+', names[0])[0]) + 180) % 360 - 180) > 90: names.reverse()
        k = min(1., w / 23); put = lambda q, o, u: shapely.transform(q, lambda p: o + p[:, :1] * [u[1], -u[0]] + p[:, 1:] * u); row = lambda x, y, a, b: Polygon([(x, y), (x + a, y), (x + a, y + b), (x, y + b)])
        for end, o, u, name in ((0, c[0], h / far, names[0]), (1, c[-1], -h / far, names[1])):
            y, marks = 6.1, []
            if far > 1200:
                n = 12 if w >= 40 else 8 if w >= 28 else 6; marks += [row(e * (1.75 + 3.5 * i) - .875 + e * .9, y, 1.75, 45.7) for i in range(n // 2) for e in (-1, 1) if 1.75 + 3.5 * i + 1.8 < w / 2]; y += 57.9
            L, D = name.lstrip('0123456789'), str(int(re.match(r'\d+', name)[0])); size, wide = 18.3 * k, 6.1 * k; top = y
            for word in filter(None, (L, D)):
                for i, ch in enumerate(word): marks.append(shapely.affinity.translate(glyph(ch, size, wide, 1.5 * k), (i - (len(word) - 1) / 2) * (wide + 4 * k), y))
                y += size + 6.1 * k
            y += 6; left = (g.length - y) % 60 - 27 if end else 60 - y % 60; y += left + .5 if 0 < left < 12 else 0  # nor is an end of one of its dashes left over (web/src/engine/ground.ts: 33 m of paint after every 27 without)
            out.append((put(row(-2.4, 0, 4.8, y), o, u), 'paint', 64 + CLEAR + RUNWAY + BIG))  # no middle line runs through the numbers
            if far > 1280 and w >= 28: a = 9.1 if w >= 40 else 6.1; q = 11. if w >= 40 else 5.5; marks += [row(q if e > 0 else -q - a, 311, a, 45.7) for e in (-1, 1)]
            if far > 2100 and w >= 40: marks += [row(e * (11 + 3.3 * i) - (1.8 if e < 0 else 0), 152, 1.8, 22.9) for i in range(3) for e in (-1, 1)]
            out += [(put(m, o, u), 'paint', 64 + WHITE + RUNWAY + BIG) for m in marks]
        return out
    def pad(s, r, turn):
        """A helicopter pad about (0, 0): [(outline, what)], from below."""
        t = max(.4, .06 * r); q = shapely.affinity.translate(glyph('H', .95 * r, .62 * r, .13 * r), 0, -.475 * r); return [(Point(0, 0).buffer(r, 12), 'floor'), (Point(0, 0).buffer(.88 * r, 12).difference(Point(0, 0).buffer(.88 * r - t, 12)), 'ink'), (shapely.affinity.rotate(q, -turn, origin=(0, 0)), 'ink')]
    def under(s, bx):
        """What lies on this ground, from below: [(outline, material, info)]."""
        if not s.on: return []
        out = [s.flat[k] for k in sorted(s.tree.query(bx, predicate='intersects'))]
        for x, n, r, turn in s.pads:
            if bx.intersects(Point(x, n).buffer(r)): out += [(shapely.affinity.translate(g, x, n), 'apron' if w == 'floor' else 'paint', 0 if w == 'floor' else 64 + WHITE + APRON) for g, w in s.pad(r, turn)]
        return out
    def roofs(s, sites):
        """Pads that are on the roof of a building with a model go up there with it."""
        s.pads = [p for p in s.pads if not sites.lift(*p[:2], [(g, (128, 122, 110) if w == 'floor' else (215, 210, 195), .5 if w == 'floor' else .62) for g, w in s.pad(*p[2:])])]

if __name__ == '__main__':
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from geo import CITY_DIR, fwd
    if sys.argv[1] == 'trees': g = clear_trees(sys.argv[2], sys.argv[3]); print(sum(g.values()), 'trees gone from', len(g), 'tiles')
    else: prepare(sys.argv[1], CITY_DIR, fwd)
