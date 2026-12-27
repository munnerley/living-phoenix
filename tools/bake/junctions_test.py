"""Streets that meet, made up to check junctions.py: run it with the Python of the bake (.geo/venv-world/bin/python tools/bake/junctions_test.py)."""
import os, pickle, sys, tempfile, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import shapely
from shapely.geometry import LineString, Point, box
import junctions
from crossings import BARE, BARS, CARS, PLAIN

NAMES = {0: 'street', 1: 'avenue'}
def road(*c, cl=3, w=14., one=False, n=4, name='', link=False): return (LineString(c), cl, 0 if cl == 5 else 1, w, 0, 0, one, n, name, link, '')
def made(roads, walk=(), signal=(), stop=(), rings=(), **k):
    with tempfile.NamedTemporaryFile(suffix='.pkl') as f:
        pickle.dump(dict(walk=list(walk), signal=list(signal), stop=list(stop), turns={}, rings=set(rings)), f); f.flush(); return junctions.Junctions(f.name, roads, NAMES, **k)
def cross(): return [road((-90, 0), (0, 0), (90, 0), name='A'), road((0, -90), (0, 0), (0, 90), name='B')]
def at(js, x, n): return [j for j in js if j.kind not in ('taper', 'merge') and j.paved.contains(Point(x, n))]
def paint(j, info=PLAIN): return [f[1].buffer(f[2] / 2, cap_style='flat') for f in j.flat if f[0] == 'line' and f[3] == 'paint' and f[4] == info]
def asphalt(j): return shapely.union_all([f[1] for f in j.flat if f[0] == 'area' and f[4] == BARE])

class Junctions(unittest.TestCase):
    def test_signals_make_one_bare_place(s):
        j, = at(made(cross(), signal=[(0, 0)]).near(box(-50, -50, 50, 50)), 0, 0)
        s.assertEqual((j.kind, j.legs), ('lit', 4)); a = asphalt(j); s.assertTrue(a.contains(box(-7, -7, 7, 7)))
        s.assertTrue(a.contains(Point(8, 8)), 'the kerb turns the corner'); s.assertFalse(a.contains(Point(14, 14)))
        s.assertEqual(len(paint(j)), 4, 'a stop line on each arm, and no crosswalk that the map does not have')
    def test_stop_lines_lie_on_the_right(s):
        j, = at(made(cross(), signal=[(0, 0)]).near(box(-50, -50, 50, 50)), 0, 0)
        for p in paint(j):
            x, n = p.centroid.x, p.centroid.y
            if abs(x) > abs(n): s.assertGreater(x * n, 0)
            else: s.assertLess(x * n, 0)
    def test_crosswalk_from_kerb_to_kerb(s):
        j, = at(made(cross(), walk=[(LineString([(12, -9), (12.6, 9)]), 'lines')], signal=[(0, 0)]).near(box(-50, -50, 50, 50)), 0, 0)
        w = [p for p in paint(j) if p.bounds[2] - p.bounds[0] < 1 and p.bounds[3] - p.bounds[1] > 10]; s.assertEqual(len(w), 2)
        for p in w: s.assertAlmostEqual(p.bounds[2] - p.bounds[0], .3, 1, 'square to the road'); s.assertTrue(asphalt(j).buffer(.05).contains(p)); s.assertGreater(p.bounds[3] - p.bounds[1], 13)
        stop = [p for p in paint(j) if p.centroid.x > 0 and abs(p.centroid.y) < 7 and p not in w]; s.assertEqual(len(stop), 1); s.assertGreater(stop[0].bounds[0], max(p.bounds[2] for p in w), 'cars stop before the crosswalk')
    def test_a_road_keeps_its_lines_past_a_side_street(s):
        j, = at(made([road((-90, 0), (0, 0), (90, 0)), road((0, 0), (0, 90), cl=5, w=9., n=2)]).near(box(-50, -50, 50, 50)), 0, 0)
        s.assertEqual(j.kind, 'past'); a = shapely.union_all([f[1] for f in j.flat if f[0] == 'area']); s.assertFalse(a.contains(Point(0, 3))); s.assertTrue(a.contains(Point(0, 6.8))); s.assertFalse(a.contains(Point(0, -6.8)), 'the far edge line runs on')
    def test_divided_roads_are_one_place(s):
        R = [road((-90, -10), (0, -10), one=True, n=3, name='A'), road((0, -10), (90, -10), one=True, n=3, name='A'), road((90, 10), (0, 10), one=True, n=3, name='A'), road((0, 10), (-90, 10), one=True, n=3, name='A'), road((0, -90), (0, -10), name='B'), road((0, -10), (0, 10), name='B'), road((0, 10), (0, 90), name='B')]
        js = at(made(R, signal=[(0, 10)]).near(box(-60, -60, 60, 60)), 0, 0); s.assertEqual(len(js), 1); s.assertEqual((js[0].kind, js[0].legs), ('lit', 4))
    def test_a_turning_lane_leaves_the_road_its_lines(s):
        js = made([road((-90, 0), (0, 0), (90, 0)), road((0, 0), (30, 9), (60, 40), one=True, n=1, w=5., link=True)]).near(box(-60, -60, 60, 60)); m, = [j for j in js if j.kind == 'merge']
        s.assertTrue(all(k == 0 for k, *_ in m.again)); s.assertLess(min(a for _, a, _ in m.again), 90); s.assertGreater(max(b for *_, b in m.again), 110)
    def test_crosswalk_between_junctions(s):
        j, = at(made([road((-90, 0), (90, 0))], walk=[(LineString([(5, -9), (5, 9)]), 'bars')]).near(box(-20, -20, 20, 20)), 5, 0); s.assertEqual(j.kind, 'walk'); s.assertEqual(len(paint(j, BARS)), 1); s.assertEqual(len(j.cars), 1)
    def test_signals_belong_to_the_nearest(s):
        R = cross() + [road((90, 0), (120, 0), name='A'), road((30, 0), (30, 90), cl=5, w=9., n=2)]; R[0] = road((-90, 0), (0, 0), (30, 0), (90, 0), name='A')
        J = made(R, signal=[(9, 0)]).near(box(-50, -50, 60, 50)); s.assertEqual(at(J, 0, 0)[0].kind, 'lit'); s.assertNotIn('lit', [j.kind for j in J if j.x > 25])
    def test_crosswalk_where_a_road_is_two_pieces(s):
        g = LineString([(0, -9), (0, 9)])
        for R in ([road((-90, 0), (0, 0)), road((0, 0), (90, 0))], [road((-90, 0), (0, 0)), road((90, 0), (0, 0))], [road((-90, 0), (.6, 0)), road((.6, 0), (90, 0))]):
            j, = at(made(R, walk=[(g, 'lines')]).near(box(-20, -20, 20, 20)), 0, 0); s.assertEqual(j.kind, 'walk'); s.assertEqual(len(paint(j)), 2, 'once, not once for each piece')
            s.assertTrue(asphalt(j).buffer(.05).contains(box(-2.5, -6.9, 2.5, 6.9)), 'to either side'); s.assertAlmostEqual(sum(b - a for _, a, b in j.cars), 5.4, 1)
        s.assertEqual(at(made([road((0, 0), (90, 0))], walk=[(g, 'lines')]).near(box(-20, -20, 20, 20)), 1, 0), [], 'a road that ends there')
    def test_crosswalk_where_a_road_divides_at_the_junction(s):
        R = [road((-90, 0), (0, 0), name='A'), road((0, -90), (0, 0), name='B'), road((0, 0), (0, 90), name='B'), road((0, 0), (25, 6), (90, 6), one=True, n=2, w=9., name='A'), road((90, -6), (25, -6), (0, 0), one=True, n=2, w=9., name='A')]
        w = LineString([(17, -13), (17, 13)]); js = made(R, walk=[(w, 'bars')], signal=[(0, 0)]).near(box(-50, -50, 60, 50)); b = [p for j in js for p in paint(j, BARS)]; s.assertEqual(len(b), 1, 'once'); s.assertLess(abs(b[0].centroid.x - 17), 6); s.assertGreater(b[0].bounds[3] - b[0].bounds[1], 14)
    def test_bars_from_kerb_to_kerb_where_a_road_bends(s):
        j, = at(made([road((-90, 0), (0, 0)), road((0, 0), (90, 5))], walk=[(LineString([(0, -9), (0, 9)]), 'bars')]).near(box(-20, -20, 20, 20)), 0, 0); b, = paint(j, BARS); s.assertGreater(b.bounds[3] - b.bounds[1], 13)
    def test_a_road_does_not_pinch_where_it_divides(s):
        R = [road((-90, 0), (0, 0), w=20., name='A'), road((0, 0), (20, 7.5), (90, 7.5), one=True, n=2, w=9., name='A'), road((90, -7.5), (20, -7.5), (0, 0), one=True, n=2, w=9., name='A')]
        j, = at(made(R).near(box(-50, -50, 60, 50)), 0, 0); a = asphalt(j); s.assertTrue(a.contains(Point(8, 8.8)) and a.contains(Point(8, -8.8))); s.assertFalse(a.contains(Point(45, 0)))
    def test_left_alone(s):
        R = cross(); s.assertEqual(at(made(R, air={0, 1}).near(box(-50, -50, 50, 50)), 0, 0), [], 'on a bridge'); s.assertEqual(at(made(R, hand=[Point(0, 0).buffer(20)]).near(box(-50, -50, 50, 50)), 0, 0), [], 'drawn by hand')
        s.assertEqual(at(made(R, rings=[junctions.key(R[0][0])]).near(box(-50, -50, 50, 50)), 0, 0), [], 'a roundabout')
    def test_tiles_agree(s):
        J = made(cross(), signal=[(0, 0)]); a, = at(J.near(box(-1000, -1000, 0, 0)), 0, 0); b, = at(J.near(box(0, 0, 1000, 1000)), 0, 0); s.assertIs(a, b)
if __name__ == '__main__': unittest.main()
