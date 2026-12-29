"""python tools/grounds_test.py"""
import os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import grounds as G
from shapely.geometry import box, Point

osm = lambda n, g, kind='Park', **t: (kind, {'name': n, **{k.replace('__', ':'): v for k, v in t.items()}}, g)
city = lambda n, g, k='Park', **f: {'n': n, 'g': g, 'k': k, 'f': f, 'has': ['restrooms'], 'by': 'City'}
facts = lambda r: dict(r['f'])
class Grounds(unittest.TestCase):
    def test_a_city_list_adds_to_the_map(s):
        r, = G.build([osm('Oak Park', box(0, 0, 200, 200), addr__housenumber='1', addr__street='Oak St', phone='+1 602 555 0100')], [('playground', 50, 50), ('playground', 60, 60), ('=parking', 10, 10), ('playground', 500, 500)], [city('Oak', box(5, 5, 205, 205), Address='2 Oak St', acres=12)])
        s.assertEqual((r['n'], facts(r)['Address'], facts(r)['Phone'], r['has'], r['seen'], r['by']), ('Oak Park', '2 Oak St', '(602) 555-0100', ['restrooms'], ['2 playgrounds', 'parking'], ['City', 'osm'])); s.assertEqual(r['a'], round(12 * 4046.86))
    def test_one_name_in_two_places_stays_two(s): s.assertEqual(len(G.build([osm('Oak Park', box(0, 0, 200, 200)), osm('Oak Park', box(5000, 0, 5200, 200))], [], [])), 2)
    def test_what_only_the_city_knows_is_there_too(s): s.assertEqual([r['by'] for r in G.build([], [], [city('Elm', box(0, 0, 200, 200)), city('A point', Point(9, 9))])], [['City']])
    def test_a_course_that_has_closed_is_said_to_be(s):
        at = [float(v) for v in G.geo.inv(100, 100)[::-1]]; r, = G.build([osm('Fir Golf Club', box(0, 0, 900, 900), 'Golf course', access='private')], [], [], [{'name': 'Fir Golf Course', 'at': at, 'holes': 9, 'closed': True}]); s.assertEqual((r['shut'], facts(r)), (1, {'Access': 'Private', 'Holes': '9'}))
    def test_a_list_is_read_as_its_city_writes_it(s):
        lon, lat = (float(v) for v in G.geo.inv(0, 0)); ring = [[lon, lat], [lon, lat + .002], [lon + .002, lat + .002], [lon + .002, lat], [lon, lat]]
        a = {'ParkName': 'Ash Park - Lake', 'ParkClass': 'Community Park', 'ParkAddress': '5 Ash Ave Tempe, AZ 85281', 'Playground': 'Yes', 'Pool': 'No', 'Restroom': None, 'Website': 'https://x.gov/a\r\n', 'Hours': '6 a.m. - 12 a.m.\r\n', 'Days': '7 days a week'}
        rows = [{'attributes': a, 'geometry': {'rings': [ring]}}, {'attributes': a | {'ParkName': 'Ash Park - North', 'Pool': 'Yes'}, 'geometry': {'rings': [ring]}}, {'attributes': a | {'ParkName': 'A School', 'ParkClass': 'SURF'}, 'geometry': {'rings': [ring]}}, {'attributes': None}, {'attributes': a, 'geometry': None}]
        r, = G.listed('tempe', {'features': rows}); s.assertEqual((r['n'], r['has']), ('Ash Park', ['playground', 'swimming pool'])); s.assertEqual(r['f'], {'Address': '5 Ash Ave', 'Type': 'Community park', 'Hours': '6 AM to midnight, every day', 'url': 'https://x.gov/a'}); s.assertEqual(G.listed('tempe', {}), [])
    def test_hours(s): s.assertEqual([G.hours(v) for v in ('24/7', 'Mo-Su 05:30-22:00', 'sunrise-sunset', 'Mo-Fr 08:00-12:00', 'ask at the gate', '')], ['Always open', '5:30 AM to 10 PM, every day', 'Sunrise to sunset, every day', 'Mo-Fr 08:00-12:00', '', ''])
    def test_no_address_that_is_none(s): s.assertEqual([G.web(v) for v in ('x.gov/p', 'javascript:alert(1)', 'https://x.gov/"><b>', None)], ['https://x.gov/p', '', '', '']); s.assertEqual([G.phone(v) for v in ('1-602-555-0100; 5', 'someone@x.gov', None)], ['(602) 555-0100', '', ''])
    def test_an_outline_in_steps(s):
        d, = G.rings(box(0, 0, 100, 100)); s.assertEqual((sum(d[0::2]), sum(d[1::2])), (d[0], d[1])); s.assertTrue(all(isinstance(v, int) for v in d))
if __name__ == '__main__': unittest.main()
