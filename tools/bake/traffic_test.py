"""python tools/bake/traffic_test.py"""
import json, os, sys, tempfile, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from shapely.geometry import LineString
import traffic
from geo import inv

def road(line, cl, lanes, one=False, name='', link=False): return (LineString(line), cl, {0: 32, 1: 32, 2: 31, 3: 31}.get(cl, 30), lanes * 3.5, False, 0, one, lanes, name, link, None)
def counts(roads, rows):
    f = tempfile.NamedTemporaryFile('w', suffix='.json', delete=False)
    out = []
    for route, v, line in rows: c = np.array(line, float); lon, lat = inv(c[:, 0], c[:, 1]); out.append([route, v, '', [np.column_stack([lon, lat]).tolist()]])
    json.dump(out, f); f.close(); c = traffic.Counts(f.name, roads); os.unlink(f.name); return c

class Test(unittest.TestCase):
    def test_steps(s):
        for v in (8, 200, 1188, 5000, 16000, 32000): s.assertLess(abs(traffic.volume(traffic.level(v)) / v - 1), .15, v)
        s.assertEqual(traffic.level(0), 1); s.assertEqual(traffic.level(1e6), 64)
        got = {traffic.coded(m, l) for m in (30, 31, 32) for l in range(1, 65)}; s.assertEqual(len(got), 192); s.assertEqual((min(got), max(got)), (64, 255)); s.assertEqual(traffic.coded(31, 0), 31)
    def test_street(s):
        c = counts([road([(0, 0), (800, 0)], 3, 4, name='Main')], [('07  MAIN  ST', 20000, [(-50, 4), (900, 4)])]); s.assertEqual(c.total[0], 20000); s.assertEqual(c.lane[0], 5000); s.assertEqual(c.basis[0], traffic.COUNTED)
    def test_a_count_is_of_both_directions(s):
        R = [road([(0, 12), (800, 12)], 0, 4, True, 'I 10'), road([(800, -12), (0, -12)], 0, 4, True, 'I 10')]; c = counts(R, [('  I 010', 200000, [(-50, 0), (900, 0)])]); s.assertEqual(c.lane.tolist(), [25000, 25000])
        R = [road([(0, 0), (800, 0)], 2, 3, True, 'Washington')]; s.assertEqual(counts(R, [('07  WASHINGTON', 9000, [(0, 3), (800, 3)])]).lane[0], 3000, 'a street that goes one way has all of it')
        R = [road([(0, 9), (800, 9)], 2, 3, True, 'Main'), road([(800, -30), (0, -30)], 2, 3, True, 'Main')]; s.assertEqual(counts(R, [('07  MAIN', 9000, [(0, 9), (800, 9)])]).lane[0], 1500, 'the other half may lie out of reach')
    def test_beside_a_freeway(s):
        R = [road([(0, 0), (800, 0)], 0, 5, True, 'I 10'), road([(0, 18), (800, 18)], 4, 2, True, 'Frontage'), road([(0, 14), (500, 14)], 0, 1, True, '', True)]; c = counts(R, [('  I 010', 200000, [(-50, 0), (900, 0)])]); s.assertEqual(c.total[0], 100000); s.assertNotEqual(c.basis[1], traffic.COUNTED); s.assertNotEqual(c.basis[2], traffic.COUNTED)
    def test_across(s): c = counts([road([(0, 0), (0, 300)], 5, 2, name='First')], [('07  MAIN', 20000, [(-500, 150), (500, 150)])]); s.assertEqual(c.total[0], traffic.LOCAL)
    def test_not_counted(s):
        R = [road([(0, 0), (800, 0)], 3, 4, name='Main'), road([(800, 0), (1500, 0)], 3, 4, name='Main'), road([(0, 5000), (800, 5000)], 3, 2, name='Oak'), road([(0, 300), (400, 300)], 5, 2, name='Main')]
        c = counts(R, [('07  MAIN', 20000, [(0, 0), (800, 0)])]); s.assertEqual(c.total[1], 20000); s.assertEqual(c.basis.tolist(), [1, 2, 3, 3]); s.assertEqual(c.lane[2], 5000); s.assertEqual(c.total[3], traffic.LOCAL, 'a neighbourhood street is not the main road of its name')
    def test_a_measure_of_its_own(s):
        R = [road([(0, i * 60), (700, i * 60)], 5, 2) for i in range(40)]; c = counts(R, [('07  MAIN', 20000, [(0, -500), (800, -500)])]); a = [c.along(k) for k in range(40)]; s.assertGreater(len({round(v / 32) for v in a}), 35); s.assertTrue(all(0 <= v and v + 700 < 8000 for v in a))
if __name__ == '__main__': unittest.main()
