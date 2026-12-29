#!/usr/bin/env python3
"""Parks, preserves, public gardens and golf courses with their outlines, and what is openly published about each: what a
visitor reads on the map after a click on one.

    .geo/venv-world/bin/python tools/grounds.py <map extract .osm.pbf> [<park list>=<file.json> ...] > cities/<city>/grounds.json

The outlines and names, and most of the facts, are OpenStreetMap's. A city that publishes a list of its own parks says more,
and says it first hand: LISTS tells how to read each such list, saved beforehand as the JSON its map service returns
(f=json, outSR=4326). A fact is told only where a source states it: a facility a list leaves blank is not told as missing.
No e-mail addresses and no names of people are kept.
"""
import collections, json, os, re, sys
import numpy as np, shapely
from shapely.geometry import Polygon, MultiPolygon, Point
from shapely.strtree import STRtree

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'bake'))
import geo

KINDS = {('leisure', 'park'): 'Park', ('leisure', 'nature_reserve'): 'Preserve', ('leisure', 'dog_park'): 'Dog park', ('leisure', 'garden'): 'Garden',
         ('leisure', 'golf_course'): 'Golf course', ('boundary', 'protected_area'): 'Preserve', ('boundary', 'national_park'): 'Preserve'}
SPORTS = {'baseball': 'ball field', 'softball': 'ball field', 'soccer': 'soccer field', 'basketball': 'basketball court', 'tennis': 'tennis court', 'pickleball': 'pickleball court',
          'volleyball': 'volleyball court', 'beachvolleyball': 'volleyball court', 'american_football': 'football field', 'multi': 'sports field', 'skateboard': 'skate park', 'horseshoes': 'horseshoe pit',
          'disc_golf': 'disc golf course', 'racquetball': 'racquetball court', 'handball': 'handball court', 'cricket': 'cricket field'}
#: what may be found within a ground: tag, what one is called; '' in front of the name: told without a count
THINGS = {('leisure', 'playground'): 'playground', ('leisure', 'swimming_pool'): 'swimming pool', ('leisure', 'splash_pad'): 'splash pad', ('leisure', 'dog_park'): 'dog park', ('leisure', 'fitness_station'): '=fitness stations',
          ('leisure', 'skatepark'): 'skate park', ('leisure', 'picnic_table'): '=picnic tables', ('tourism', 'picnic_site'): '=picnic tables', ('amenity', 'toilets'): '=restrooms', ('amenity', 'drinking_water'): '=drinking water',
          ('amenity', 'shelter'): '=shade shelters', ('amenity', 'bbq'): '=grills', ('amenity', 'parking'): '=parking', ('highway', 'trailhead'): 'trailhead', ('amenity', 'community_centre'): 'community center', ('amenity', 'library'): 'library'}
ACCESS = {'private': 'Private', 'members': 'Members only', 'customers': 'Customers', 'permit': 'With a permit', 'no': 'Closed to the public', 'residents': 'Residents only'}
YES = lambda v: str(v or '').strip().lower() == 'yes'
clean = lambda v: re.sub(r'\s+', ' ', str(v)).strip() if v not in (None, 'None') else ''


def web(v):
    v = clean(v)
    if v and not re.match(r'https?://', v): v = 'https://' + v
    return v if re.fullmatch(r"https?://[\w.-]+\.[a-z]{2,}(:\d+)?(/[^\s\"'<>\\]*)?", v, re.I) else ''


def phone(v):
    """The first number, written the usual way; '' for what is not one."""
    d = re.sub(r'\D', '', re.split(r'[;,/]', clean(v))[0])
    d = d[1:] if len(d) == 11 and d[0] == '1' else d
    return f'({d[:3]}) {d[3:6]}-{d[6:]}' if len(d) == 10 else ''


def clock(v):
    '''"05:30" as "5:30 AM"; a word such as sunset stays.'''
    m = re.fullmatch(r'(\d\d?):(\d\d)', v)
    return v if not m else f"{(int(m[1]) + 11) % 12 + 1}{'' if m[2] == '00' else ':' + m[2]} {'AM' if int(m[1]) % 24 < 12 else 'PM'}"


def hours(v):
    '''Opening hours of the map, in words where they are the same every day; anything longer as it is written, and what is no such thing not at all.'''
    v = clean(v); m = re.fullmatch(r'(?:Mo-Su )?(\d\d?:\d\d|sunrise|dawn)-(\d\d?:\d\d|sunset|dusk)', v)
    return 'Always open' if v == '24/7' else f'{clock(m[1])} to {clock(m[2])}, every day'.capitalize().replace('am', 'AM').replace('pm', 'PM') if m else v if re.fullmatch(r'[\w :;,+-]{4,60}', v) and re.search(r'\d', v) else ''


#: how to read the lists cities publish: the credit, what a facility's column is called on the page, and the rest by function
LISTS = {
    'phoenix': {
        'by': 'City of Phoenix, Parks and Recreation', 'name': 'PROPERTY_NAME', 'skip': lambda a: a['PROPERTY_TYPE'] == 'Non-Park' or a['PARK_TYPE'] in ('Undeveloped Site', 'Cemetery'),
        'kind': lambda a: 'Golf course' if a['PARK_TYPE'] == 'Golf Course' and 'golf' in clean(a['PROPERTY_NAME']).lower() else {'Stadium': 'Stadium', 'Museum': 'Museum'}.get(a['PARK_TYPE'], 'Park'),
        'has': {'PLAYGROUND': 'playground', 'GRILL_PICNIC_AREA': 'picnic area with grills', 'SHADE_STRUCTURES': 'shade structures', 'RESTROOMS': 'restrooms', 'DRINKING_FOUNTAINS': 'drinking fountains', 'BALL_FIELD': 'ball field', 'SOCCER_FIELD': 'soccer field',
                'BASKETBALL_COURTS': 'basketball court', 'VOLLEYBALL_COURT': 'volleyball court', 'TENNIS_COURT': 'tennis court', 'PICKLEBALL_COURT': 'pickleball court', 'RACQUETBALL_COURT': 'racquetball court', 'SWIMMING_POOL': 'swimming pool', 'SPLASH_PADS': 'splash pad',
                'SKATE_PARKS': 'skate park', 'DOG_PARKS': 'dog park', 'URBAN_FISHING': 'fishing', 'RECREATION_COMMUNITY_CENTER': 'community center', 'SPORTS_COMPLEX': 'sports complex', 'TRAILHEADS': 'trailhead', 'ALLOWS_RC_AIRCRAFT': 'model aircraft allowed'},
        'facts': lambda a: {'Address': clean(a['ADDRESS']) if re.match(r'\d+ ', clean(a['ADDRESS'])) else '', 'Type': f"{clean(a['PARK_TYPE'])} park" if clean(a['PARK_TYPE']) in ('Neighborhood', 'Community', 'Pocket', 'Regional', 'Linear') else '' if clean(a['PARK_TYPE']) in ('Other', 'Golf Course', 'Stadium', 'Museum') else clean(a['PARK_TYPE']),
                            'Accessible': 'Yes, says the city' if YES(a['ADA_ACCESSIBLE']) else '', 'Park office': phone(a['PHONE_NUMBER']), 'url': web(a['WEBSITE_URL']), 'acres': a['PARK_ACRES']}},
    'tempe': {
        'by': 'City of Tempe', 'name': 'ParkName', 'skip': lambda a: clean(a['ParkName']) == 'Cemetery' or clean(a['ParkClass']) not in ('Neighborhood Park', 'Regional Park', 'Community Park', 'Natural Area', 'Special Use', 'Urban', 'Other'), 'kind': lambda a: 'Park',
        'has': {'Playground': 'playground', 'Picnic_Ramada_Facility': 'picnic ramadas', 'Restroom': 'restrooms', 'Path': 'paths', 'Baseball': 'baseball', 'Softball': 'softball', 'Soccer_Field': 'soccer field', 'Football': 'football field', 'Basketball': 'basketball court',
                'Volleyball': 'volleyball court', 'Tennis_Court': 'tennis court', 'Pickleball': 'pickleball court', 'Multi_use_Area': 'multi-use field', 'Pool': 'swimming pool', 'Splash_Play': 'splash pad', 'Skate_Park': 'skate park', 'BMX_Bike_Track': 'BMX track', 'Dog_Park': 'dog park',
                'Horseshoe': 'horseshoe pit', 'Bocce_Ball': 'bocce', 'Lake_Fishing': 'fishing', 'Lake_Boating_Boarding': 'boating', 'Amphitheater': 'amphitheater', 'Community_Center': 'community center', 'Senior_Center': 'senior center', 'Community_Garden': 'community garden',
                'Parcourse_Fitness_Station': 'fitness stations', 'Concession': 'concessions', 'Marked_Parking': 'parking'},
        'facts': lambda a: {'Address': re.sub(r',? Tempe,? AZ.*$', '', clean(a['ParkAddress'])), 'Type': clean(a['ParkClass']).capitalize() if clean(a['ParkClass']) not in ('Other', 'Urban', 'Special Use') else '', 'Hours': ', '.join(v for v in (clean(a['Hours']).replace(' - ', ' to ').replace('a.m.', 'AM').replace('p.m.', 'PM').replace('12 AM', 'midnight'), clean(a['Days']).replace('7 days a week', 'every day')) if v) if clean(a['Hours']) else '', 'url': web(a['Website'])}},
    'phoenix-golf': {
        'by': 'City of Phoenix, Parks and Recreation', 'name': 'PROPERTY_NAME', 'skip': lambda a: False, 'kind': lambda a: 'Golf course',
        'has': {'PRACTICE_AREA': 'practice area', 'PUTTING_GREEN': 'putting green', 'SHORT_GAME': 'short-game area', 'RENTAL_CLUBS': 'rental clubs', 'GOLF_CARTS_AVAILABLE': 'golf carts', 'PULL_CARTS_AVAILABLE': 'pull carts', 'MERCHANDISE': 'shop', 'RESTAURANT': 'restaurant', 'GOLF_LESSONS_AVAILABLE': 'lessons', 'FIRST_TEE_PROGRAM': 'First Tee program', 'TOURNAMENTS_WELCOME': 'tournaments'},
        'facts': lambda a: {'Address': clean(a['ADDRESS']), 'Par': clean(a['CHAMPIONSHIP_PAR']), 'Access': 'Open to the public', 'url': web(a['WEBSITE_URL'])}},
}


def key(name):
    """A name to compare by: without the words that one source adds and another leaves out."""
    return ' '.join(w for w in re.sub(r'[^a-z0-9 ]', '', re.sub(r'[-/&]', ' ', name.lower().replace('’', "'"))).split() if w not in ('park', 'the', 'golf', 'course', 'club', 'and', 'preserve', 'mini', 'city', 'of'))


def rings(g):
    """An outline as whole numbers: 1/100000 degree, east and north, the first point and then the steps. Holes are left out."""
    out = []
    for p in (g.geoms if isinstance(g, MultiPolygon) else [g]):
        c = np.round(np.column_stack(geo.inv(*np.asarray(p.exterior.coords)[:, :2].T)) * 1e5).astype(int); d = np.vstack([c[:1], np.diff(c, axis=0)]); d = d[[True, *(np.any(d[1:], axis=1))]]
        if len(d) > 3: out.append(d.ravel().tolist())
    return out


def polygons(g):
    g = shapely.make_valid(g); parts = [p for p in shapely.get_parts(g) if p.geom_type in ('Polygon', 'MultiPolygon')]
    return shapely.union_all(parts) if parts else Polygon()


def esri(g):
    """The outline of a map service's answer, in metres; None for a point."""
    if not g or 'rings' not in g: return None
    return polygons(shapely.symmetric_difference_all([polygons(Polygon(np.column_stack(geo.fwd(*np.asarray(r, float).T[:2])))) for r in g['rings'] if len(r) > 3])) if g['rings'] else None


def osm(path):
    """The named grounds of a map extract, and the things that may lie within one: (tags, outline), (what, x, n)."""
    import osmium
    wkb, grounds, things = osmium.geom.WKBFactory(), [], []
    want = {k for k, _ in THINGS} | {'leisure', 'boundary', 'sport'}
    def what(t):
        if t.get('leisure') == 'pitch' or t.get('leisure') == 'track':
            s = re.split(r'[;,]', t.get('sport', ''))[0].strip(); return SPORTS.get(s)
        return next((n for (k, v), n in THINGS.items() if t.get(k) == v), None)
    for o in osmium.FileProcessor(path).with_locations().with_areas().with_filter(osmium.filter.KeyFilter(*want)):
        t = o.tags
        if o.is_node():
            w = what(t)
            if w and o.location.valid(): things.append((w, *map(float, geo.fwd(o.location.lon, o.location.lat))))
            continue
        if not o.is_area(): continue
        kind = next((n for (k, v), n in KINDS.items() if t.get(k) == v), None); w = what(t)
        if not w and not (kind and t.get('name')): continue
        try: g = geo.to_local(shapely.from_wkb(wkb.create_multipolygon(o)))
        except Exception: continue
        if w: c = g.representative_point(); things.append((w, c.x, c.y))
        if kind and t.get('name'): grounds.append((kind, {x.k: x.v for x in t}, polygons(g)))
    return grounds, things


def of_osm(kind, t):
    """What the map itself says of a ground."""
    g = lambda k: clean(t.get(k, ''))
    addr = ' '.join(v for v in (g('addr:housenumber'), g('addr:street')) if v) if g('addr:housenumber') else ''
    f = {'Address': addr, 'Hours': hours(t.get('opening_hours', '')), 'Access': ACCESS.get(g('access'), ''), 'Run by': re.sub(r'^(City|Town) Of', lambda m: m[1] + ' of', g('operator')) if re.search(r'city|county|park|state|town|district|bureau|service|recreation|golf|resort|association|forest|department|u\.?s\.?', g('operator'), re.I) else '',
         'Fee': {'yes': 'Yes', 'no': 'None'}.get(g('fee'), ''), 'Dogs': {'yes': 'Allowed', 'no': 'Not allowed', 'leashed': 'On a leash'}.get(g('dog'), ''), 'phone': phone(t.get('phone') or t.get('contact:phone') or ''), 'url': web(t.get('website') or t.get('contact:website') or '')}
    if kind == 'Golf course':
        h = re.match(r'(\d+)', g('golf:course') or g('holes')); f |= {'Holes': h[1] if h and 1 <= int(h[1]) <= 72 else '', 'Par': g('golf:par') if re.fullmatch(r'\d{2,3}', g('golf:par')) else '', 'Designer': g('golf:designer') or g('architect'), 'Opened': (re.match(r'\d{4}', g('start_date')) or [''])[0]}
    m = re.match(r'([a-z]{2,3}):(.+)', t.get('wikipedia', ''))
    if m: f['wiki'] = f"https://{m[1]}.wikipedia.org/wiki/{m[2].strip().replace(' ', '_')}"
    return f


def counted(names):
    """'2 playgrounds, 1 swimming pool, restrooms': the counted things first, most of them first."""
    c = collections.Counter(n for n in names if n[0] != '='); more = lambda n: n[:-1] + 'ies' if n.endswith('ry') else n + 's'
    return [f'{k} {more(n) if k > 1 else n}' for n, k in sorted(c.items(), key=lambda q: (-q[1], q[0]))] + sorted({n[1:] for n in names if n[0] == '='})


def listed(name, d):
    """One city's list: its entries of one name and place put together."""
    how, out = LISTS[name], []; rows = [x for x in d.get('features') or [] if x.get('attributes')]
    # 'Kiwanis Park - Lake', 'Kiwanis Park - North': the parts of one park, each with the facilities of the whole
    parts = collections.Counter(clean(x['attributes'].get(how['name'])).split(' - ')[0] for x in rows)
    for x in rows:
        a = x['attributes']
        if how['skip'](a) or not clean(a.get(how['name'])): continue
        g = esri(x.get('geometry')); p = x.get('geometry') or {}; at = g if g is not None else Point(*map(float, geo.fwd(p['x'], p['y']))) if 'x' in p else None
        if at is None or at.is_empty or not at.intersects(shapely.box(geo.X0, geo.N0, geo.X1, geo.N1)): continue
        n = clean(a[how['name']]); n = n.split(' - ')[0] if parts[n.split(' - ')[0]] > 1 else n; f = {k: v for k, v in how['facts'](a).items() if v}; has = [v for k, v in how['has'].items() if YES(a.get(k))]
        same = next((o for o in out if o['k'] == how['kind'](a) and key(o['n']) == key(n) and o['g'].distance(at) < 1500), None)
        if same: same['g'] = shapely.union_all([same['g'], at]); same['f'] = f | same['f']; same['has'] += [h for h in has if h not in same['has']]
        else: out.append({'n': n, 'g': at, 'f': f, 'has': has, 'by': how['by'], 'k': how['kind'](a)})
    return out


def build(grounds, things, lists, golf=()):
    """The grounds of a city. `lists` are entries of listed(), `golf` the courses of golf.json, which knows how many holes are mapped and which have closed."""
    box = shapely.box(geo.X0, geo.N0, geo.X1, geo.N1); all_ = []
    for kind, t, g in grounds:
        if g.is_empty or not g.intersects(box) or g.area < 150: continue
        n = clean(t['name']); f = {k: v for k, v in of_osm(kind, t).items() if v}; o = next((o for o in all_ if o['key'] == key(n) and (o['k'] == 'Golf course') == (kind == 'Golf course') and o['g'].distance(g) < 60), None) if key(n) else None
        if o: o['g'] = polygons(shapely.union_all([o['g'], g])); o['f'] = o['f'] | {k: v for k, v in f.items() if k not in o['f']}
        else: all_.append({'k': kind, 'n': n, 'key': key(n), 'g': g, 'f': f, 'has': None, 'by': ['osm']})
    for l in lists:
        near = [o for o in all_ if (o['k'] == 'Golf course') == (l['k'] == 'Golf course') and o['g'].distance(l['g']) < 250]; area = l['g'].area
        lap = lambda o: o['g'].intersection(l['g']).area / max(1, min(o['g'].area, area)) if area else 0
        o = next((o for o in near if o['key'] == key(l['n']) and o['key']), None) or next((o for o in near if area and lap(o) > .7 and .5 < o['g'].area / area < 2), None) or (near[0] if not area and len(near) == 1 else None)
        if not o:
            if not area: continue
            all_.append(o := {'k': l['k'], 'n': l['n'], 'key': key(l['n']), 'g': l['g'], 'f': {}, 'has': None, 'by': []})
        if o['has'] is None: o['has'] = []
        o['has'] += [h for h in l['has'] if h not in o['has']]; o['f'] = o['f'] | l['f']; o['by'].append(l['by'])
        if l['f'].get('Park office') : o['f'].pop('phone', None)
    for c in golf:   # one that has closed is no golf course to the map any more, but it is still there to be seen
        if not c.get('closed') or any(o['k'] == 'Golf course' and o['key'] == key(c['name']) for o in all_): continue
        g = polygons(MultiPolygon([Polygon(np.column_stack(geo.fwd(*np.asarray(p[0], float)[:, ::-1].T))) for p in c['outline']]))
        if not g.is_empty: all_.append({'k': 'Golf course', 'n': c['name'], 'key': key(c['name']), 'g': g, 'f': {}, 'has': None, 'by': ['osm']})
    tree = STRtree([Point(x, n) for _, x, n in things]) if things else None; out = []
    for o in all_:
        g, f = o['g'], dict(o['f']); inside = [things[i][0] for i in tree.query(g, 'contains')] if tree is not None and g.area < 60e6 else []
        if o['k'] == 'Dog park': inside = [i for i in inside if i != 'dog park']
        acres, url, wiki, tel = f.pop('acres', None), f.pop('url', ''), f.pop('wiki', ''), f.pop('phone', '')
        if o['k'] == 'Golf course':
            inside = []
            c = next((c for c in golf if key(c['name']) == o['key'] and g.distance(Point(*map(float, geo.fwd(c['at'][1], c['at'][0])))) < 500), None)
            if c and c.get('closed'): o['closed'] = True
            if c and c.get('holes') and 'Holes' not in f: f['Holes'] = str(c['holes'])
        r = {'k': o['k'], 'n': o['n'], 'a': round(float(acres) * 4046.86) if acres else round(g.area), 'f': [[k, f[k]] for k in ('Type', 'Address', 'Hours', 'Access', 'Fee', 'Dogs', 'Accessible', 'Holes', 'Par', 'Designer', 'Opened', 'Run by', 'Park office') if f.get(k)] + ([['Phone', tel]] if tel else [])}
        if o['has']: r['has'] = o['has']
        seen = counted(inside)
        if seen: r['seen'] = seen
        if url: r['u'] = url
        if wiki: r['w'] = wiki
        if o.get('closed'): r['shut'] = 1
        r['by'] = sorted(set(o['by']), key=lambda b: (b == 'osm', b)); r['r'] = rings(g.simplify(2.5 if g.area < 1e6 else 8))
        if r['r']: out.append(r)
    return sorted(out, key=lambda r: (r['k'], r['n'], r['a']))


if __name__ == '__main__':
    if len(sys.argv) < 2: sys.exit(__doc__)
    L = [e for a in sys.argv[2:] for n, _, p in [a.partition('=')] for e in listed(n, json.load(open(p, encoding='utf8')))]
    G = os.path.join(geo.CITY_DIR, 'golf.json'); golf = json.load(open(G, encoding='utf8')) if os.path.exists(G) else []
    out = build(*osm(sys.argv[1]), L, golf)
    print('{"grounds":[\n' + ',\n'.join(json.dumps(r, ensure_ascii=False, separators=(',', ':')) for r in out) + '\n]}')
    print(len(out), collections.Counter(r['k'] for r in out), file=sys.stderr)
