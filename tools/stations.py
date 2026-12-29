#!/usr/bin/env python3
"""Lists the rail stations (and the larger bus stations) of a transit agency from its GTFS timetable, for a city that shows
them on the map.

    python3 tools/stations.py googletransit.zip > cities/<city>/stations.json

Which lines call at a stop is told only by stop_times.txt, which can be far too large for the server to read each day. Stations
seldom change, so the list is made here, kept with the city, and made again when a line opens. Platforms of one station become
one entry: those with the same parent, or the same name but for a trailing Ave, Blvd or St, within 200 m of each other.
"""
import csv, io, json, math, re, sys, zipfile

RAIL = lambda t: t in ('0', '1', '2', '5', '12') or (t.isdigit() and (100 <= int(t) < 200 or 400 <= int(t) < 500 or 900 <= int(t) < 1000))
BUS_STATION = re.compile(r'\b(TC|CS)$|Transportation Center$')


def rows(z, name):
    with z.open(name) as f:
        yield from csv.DictReader(io.TextIOWrapper(f, 'utf-8-sig'))


def metres(a, b):
    return math.hypot((a[0] - b[0]) * 111000, (a[1] - b[1]) * 111000 * math.cos(math.radians(a[0])))


def stations(path):
    z = zipfile.ZipFile(path)
    routes = {r['route_id']: r for r in rows(z, 'routes.txt') if RAIL(r['route_type'])}
    trips = {t['trip_id']: t['route_id'] for t in rows(z, 'trips.txt') if t['route_id'] in routes}
    lines = {}
    for s in rows(z, 'stop_times.txt'):
        r = trips.get(s['trip_id'])
        if r:
            lines.setdefault(s['stop_id'], set()).add(r)
    stops = {s['stop_id']: s for s in rows(z, 'stops.txt')}
    at = lambda s: (float(s['stop_lat']), float(s['stop_lon']))
    groups = []
    for i in sorted(lines):
        s = stops[i]
        key = re.sub(r' (Ave|Blvd|St)$', '', s['stop_name'].strip())
        g = next((g for g in groups if (s['parent_station'] and s['parent_station'] in g['parents']) or (g['key'] == key and metres(g['pts'][0], at(s)) < 200)), None)
        if not g:
            groups.append(g := {'key': key, 'name': s['stop_name'].strip(), 'parents': set(), 'pts': [], 'lines': set()})
        g['pts'].append(at(s)); g['lines'] |= lines[i]
        if s['parent_station']:
            g['parents'].add(s['parent_station'])
        if len(s['stop_name'].strip()) > len(g['name']):
            g['name'] = s['stop_name'].strip()
    mean = lambda pts: [round(sum(p[k] for p in pts) / len(pts), 6) for k in (0, 1)]
    out = [{'name': g['name'], 'at': mean(g['pts']), 'lines': sorted(g['lines'])} for g in groups]
    for s in stops.values():
        if s.get('location_type') == '1' and BUS_STATION.search(s['stop_name'].strip()):
            out.append({'name': s['stop_name'].strip(), 'at': [round(v, 6) for v in at(s)], 'lines': []})
    out.sort(key=lambda s: (not s['lines'], s['lines'], s['name']))
    info = next(rows(z, 'feed_info.txt'), {}) if 'feed_info.txt' in z.namelist() else {}
    return {
        'timetable': info.get('feed_version') or info.get('feed_start_date') or '',
        'lines': {k: {'name': r['route_long_name'] or r['route_short_name'], 'color': '#' + r['route_color'].lower()} for k, r in sorted(routes.items())},
        'stations': out,
    }


if __name__ == '__main__':
    d = stations(sys.argv[1])
    body = ',\n    '.join(json.dumps(s, ensure_ascii=False) for s in d.pop('stations'))
    print(json.dumps(d, ensure_ascii=False, indent=2)[:-2] + ',\n  "stations": [\n    ' + body + '\n  ]\n}')
