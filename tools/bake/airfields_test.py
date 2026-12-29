"""python tools/bake/airfields_test.py"""
import json, os, pickle, sys, tempfile, unittest, numpy as np, shapely
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import codec
from airfields import clear_trees, treeless

box, line = shapely.box, shapely.LineString([(100, 100), (900, 100)])
class Trees(unittest.TestCase):
    def test_none_stands_on_an_airport(s):
        g = treeless([(box(0, 0, 1000, 800), 'aerodrome', 'City', ''), (box(2000, 0, 3000, 800), 'park', '', '')], [(line, 45)])
        s.assertTrue(shapely.contains_xy(g, 500, 700)); s.assertFalse(shapely.contains_xy(g, 2500, 400)); s.assertFalse(shapely.contains_xy(g, 1001, 400))
    def test_nor_between_its_terminals(s): s.assertTrue(shapely.contains_xy(treeless([(box(0, 0, 1000, 800).difference(box(400, 300, 600, 500)), 'aerodrome', '', '')], []), 500, 400))
    def test_a_private_field_keeps_those_of_its_homes(s):
        g = treeless([(box(0, 0, 1000, 800), 'aerodrome', 'Airpark', 'private'), (box(100, 300, 200, 400), 'apron', '', '')], [(line, 20)])
        s.assertTrue(shapely.contains_xy(g, 500, 130)); s.assertTrue(shapely.contains_xy(g, 150, 410)); s.assertFalse(shapely.contains_xy(g, 500, 700))
    def test_a_city_without_airports(s): s.assertFalse(shapely.contains_xy(treeless([(box(0, 0, 9, 9), 'park', '', '')], []), 5, 5))
    def test_a_baked_map(s):
        with tempfile.TemporaryDirectory() as d:
            os.mkdir(d + '/t')
            with open(d + '/meta.json', 'w') as m, open(d + '/l.pkl', 'wb') as f: json.dump({'tile': 1000}, m); pickle.dump({'area': [(box(0, 0, 500, 1000), 'aerodrome', '', '')], 'runway': []}, f)
            t = np.array([[-4000, 0, 0, 60], [4000, 0, 0, 70]], 'i2'); w = np.array([[16], [32]], 'u1'); l = np.array([[-4000, 80, 0, 0]], 'i2'); codec.write(d + '/t/0_0.bin', {'a': 1}, {'t': t, 'w': w, 'l': l})
            s.assertEqual(clear_trees(d, d + '/l.pkl'), {(0, 0): 1}); h, q = codec.read(d + '/t/0_0.bin.gz'); s.assertEqual(h, {'a': 1}); s.assertEqual(q['t'].tolist(), [[4000, 0, 0, 70]]); s.assertEqual(q['w'].ravel().tolist(), [32]); s.assertEqual(q['l'].tolist(), l.tolist()); s.assertEqual(clear_trees(d, d + '/l.pkl'), {})
if __name__ == '__main__': unittest.main()
