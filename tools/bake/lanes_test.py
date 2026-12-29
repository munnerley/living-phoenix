"""Roads that divide and roads that change their lanes, made up to check lanes.py: python tools/bake/lanes_test.py"""
import os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, shapely
from shapely.geometry import LineString, Point
from lanes import Lanes, level, unlined

NAMES = {0: 'street', 1: 'avenue', 2: 'highway'}
def road(*c, cl=3, w=None, one=False, n=4, name='A', link=False): return (LineString(c), cl, 0 if cl == 5 else 1, w or n * 3.4 + 1.4, 0, 0, one, n, name, link, '')
def divides(n=2, **k):  # along x, traffic on the right: eastbound to the south
    return [road((-200, 0), (0, 0), n=4), road((0, 0), (20, -9), (300, -9), one=True, n=n, **k), road((300, 9), (20, 9), (0, 0), one=True, n=n, **k)]
class Test(unittest.TestCase):
    def test_halves_lie_side_by_side(s):
        L = Lanes(divides(), NAMES); a, b = L.band(1, 0, 60), L.band(2, L.roads[2][0].length - 60, L.roads[2][0].length)
        s.assertLess(a.intersection(b).area, 1.5, 'they lay across one another'); s.assertGreater(LineString([(1, -7), (1, 7)]).intersection(shapely.union_all([a, b])).length, 13.4, 'and there is no gap between them')
        y = [L.roads[1][0].intersection(LineString([(x, -40), (x, 40)])).y for x in (.5, 5, 10, 40, 150)]; s.assertAlmostEqual(y[0], -4.1, 0); s.assertTrue(all(v < -3.9 for v in y)); s.assertAlmostEqual(y[3], -9, 1); s.assertAlmostEqual(y[4], -9, 1)
    def test_the_whole_road_goes_on(s):
        L = Lanes(divides(), NAMES); all_ = shapely.union_all([L.band(k, 0, L.roads[k][0].length) for k in range(3)])
        for x in range(-60, 60, 3): got = LineString([(x, -30), (x, 30)]).intersection(all_); s.assertGreater(got.bounds[3] - got.bounds[1], 14.5, x)
    def test_no_more_than_needed(s):
        R = divides(); L = Lanes(R, NAMES); s.assertTrue(L.roads[0][0].equals(R[0][0])); s.assertEqual(set(L.moved), {1, 2}); s.assertLess(np.hypot(*L.aside(1, [60.]).T)[0], .01)
        R = [road((-90, 0), (0, 0)), road((0, 0), (90, 0))]; L = Lanes(R, NAMES); s.assertFalse(L.moved or L.wide or L.zones or L.flush)
    def test_left_hand_traffic(s):
        R = divides(); R = [R[0], *[(LineString(list(r[0].coords)[::-1]), *r[1:]) for r in R[1:]]]; s.assertEqual(len(Lanes(R, NAMES, right=False).pairs), 1); s.assertEqual(Lanes(R, NAMES).count['crossed over'], 1, 'traffic that changes sides, as in a diverging diamond, is left alone')
    def test_divided_on_both_sides(s):
        R = [road((-300, -9), (-25, -9), (0, 0), one=True, n=2), road((0, 0), (-25, 9), (-300, 9), one=True, n=2), road((0, 0), (25, -9), (300, -9), one=True, n=2), road((300, 9), (25, 9), (0, 0), one=True, n=2)]; L = Lanes(R, NAMES); s.assertEqual(len(L.pairs), 2)
        e, w = shapely.union_all([L.band(k, 0, L.roads[k][0].length) for k in (0, 2)]), shapely.union_all([L.band(k, 0, L.roads[k][0].length) for k in (1, 3)]); s.assertLess(e.intersection(w).area, 3, 'no X'); s.assertLess(e.bounds[3], 1); s.assertGreater(w.bounds[1], -1)
        s.assertLess(L.roads[0][0].distance(L.roads[2][0]), .5, 'each half goes on into the next')
    def test_an_island(s):
        R = [road((-200, 0), (0, 0), n=2), road((0, 0), (15, -3), (30, 0), one=True, n=1), road((30, 0), (15, 3), (0, 0), one=True, n=1), road((30, 0), (200, 0), n=2)]; L = Lanes(R, NAMES); a, b = (L.band(k, 0, L.roads[k][0].length) for k in (1, 2)); s.assertLess(a.intersection(b).area, 5, 'of the 80 they had')
        s.assertLess(a.centroid.y, 0); s.assertGreater(b.centroid.y, 0)
    def test_halves_of_different_width(s):
        R = divides(); R[1] = road((0, 0), (20, -13), (300, -13), one=True, n=4); L = Lanes(R, NAMES); a, b = L.band(1, 0, 60), L.band(2, L.roads[2][0].length - 60, L.roads[2][0].length); s.assertLess(a.intersection(b).area, 2)
        for x in (-1, 1): got = LineString([(x, -30), (x, 30)]).intersection(shapely.union_all([L.band(k, 0, L.roads[k][0].length) for k in range(3)])); s.assertAlmostEqual(got.centroid.y, 0, delta=.8); s.assertAlmostEqual(got.length, 18.4, delta=1.5)
    def test_a_lane_is_added_over_some_way(s):
        L = Lanes([road((0, 0), (100, 0), one=True, n=2), road((100, 0), (300, 0), one=True, n=3)], NAMES); s.assertAlmostEqual(L.width(0, 100.), 9.9); s.assertAlmostEqual(L.width(1, 0.), 9.9); s.assertAlmostEqual(L.width(0, 75.), 8.2); s.assertAlmostEqual(L.width(1, 25.), 11.6); s.assertAlmostEqual(L.width(1, 150.), 11.6)
        (a, b, None_), (c, d, rows) = L.cuts(0); s.assertEqual((a, b, None_, c, d), (0, 75, None, 75, 100)); s.assertEqual(sorted(k for k, *_ in rows), ['edge', 'edge', 'lane'], 'the new lane has no line yet'); s.assertEqual(sorted(k for k, *_ in L.cuts(1)[0][2]), ['edge', 'edge', 'lane', 'lane'])
        s.assertEqual({(0, True), (1, False)}, L.flush); lane = lambda k, m: sorted(round(float(np.interp(m, x, y)), 1) for t, x, y in [q for z in L.zones[k] for q in z[2]] if t == 'lane' and x[0] <= m <= x[-1]); s.assertEqual(lane(0, 100), lane(1, 0), 'its lines go on'); s.assertEqual(lane(0, 75), [0]); s.assertEqual(lane(1, 25), [-1.7, 1.7])
    def test_roads_drawn_against_one_another(s):
        L = Lanes([road((0, 0), (100, 0), n=4), road((300, 0), (100, 0), n=5)], NAMES); s.assertAlmostEqual(L.width(0, 100.), L.width(1, 200.)); m = [float(y[np.argmin(abs(x - e))]) for k, e in ((0, 100), (1, 200)) for *_, rows in L.zones[k] for t, x, y in rows if t == 'middle']; s.assertEqual(len(m), 2); s.assertAlmostEqual(m[0], -m[1], 3)
    def test_short_pieces(s):
        L = Lanes([road((0, 0), (100, 0), n=2), road((100, 0), (106, 0), n=4), road((106, 0), (300, 0), n=2)], NAMES); s.assertAlmostEqual(L.width(0, 100.), L.width(1, 0.)); s.assertLess(L.width(1, 3.), 10); s.assertAlmostEqual(L.width(1, 6.), L.width(2, 0.))
    def test_a_stub_between_two_pieces_is_as_wide_as_they_are(s):
        side = [road((0, 0), (0, 90), cl=3, n=2, name='B'), road((3, 0), (3, -90), cl=3, n=2, name='B')]; R = [road((-100, 0), (0, 0), one=True, n=2), road((0, 0), (3, 0), one=True, n=5), road((3, 0), (100, 0), one=True, n=3), *side]
        to, n = level(R); s.assertEqual((to[1][3], to[1][7], n), (R[2][3], 3, 1)); s.assertEqual([r for i, r in enumerate(to) if i != 1], [r for i, r in enumerate(R) if i != 1]); s.assertEqual(level(to), (to, 0))
        R[1] = road((0, 0), (3, 0), one=True, n=1); s.assertEqual(level(R)[0][1][7], 2, 'nor is it a notch'); R[1] = road((0, 0), (3, 0), one=True, n=5); s.assertEqual(level(R[:2] + side)[0][1][7], 5, 'it leads nowhere')
        R = [road((-100, 0), (0, 0), one=True, n=2), road((0, 0), (40, 0), one=True, n=5), road((40, 0), (100, 0), one=True, n=3), side[0]]; s.assertEqual(level(R)[0][1][7], 5, 'a real one keeps its lanes')
    def test_a_junction_may_have_two_widths(s):
        R = [road((-100, 0), (0, 0), n=5), road((0, 0), (100, 0), n=3)]; s.assertTrue(Lanes(R + [road((0, 0), (0, 90), cl=5, n=2, name='B')], NAMES).wide, 'past a side street'); s.assertFalse(Lanes(R + [road((0, 0), (0, 90), cl=4, n=2, name='B')], NAMES).wide)
        s.assertFalse(Lanes(R + [road((0, 0), (0, 90), cl=5, n=2, name='B')], NAMES, signals=[(9, 5)]).wide)
    def test_ramps_that_turn_left_cross(s):
        R = [road((-60, -9), (0, 0), one=True, n=1, link=True, name=''), road((0, 0), (-60, 9), one=True, n=1, link=True, name=''), road((0, 0), (60, -9), one=True, n=1, link=True, name=''), road((60, 9), (0, 0), one=True, n=1, link=True, name='')]; L = Lanes(R, NAMES); s.assertFalse(L.pairs); s.assertEqual(L.count['ramps that turn'], 1)
    def test_measures(s):
        L = Lanes(divides(), NAMES); g = L.roads[1][0]; s.assertAlmostEqual(L.measure(1, 0.), 0); s.assertAlmostEqual(float(L.measure(1, L.was[1].length)), g.length, 2); p = L.was[1].interpolate(150); q = g.interpolate(float(L.measure(1, 150.))); s.assertLess(p.distance(q), .1)
    def test_trees_stand_beside_the_road(s):
        L = Lanes([road((-200, 0), (0, 0), n=2), road((0, 0), (200, 0), n=6)], NAMES); T = shapely.STRtree([r[0] for r in L.roads]); q = np.array([(-150, 3.5), (150, -9), (0, 30), (150, 1), (-150, 6)]); to = L.beside(q, T)
        s.assertAlmostEqual(to[0][1], L.widths([0], [50])[0] / 2 + .6, 2); s.assertAlmostEqual(to[1][1], -L.widths([1], [150])[0] / 2 - .6, 2); s.assertTrue((to[[2, 4]] == q[[2, 4]]).all(), 'those beside it stay'); s.assertTrue(np.isnan(to[3]).all(), 'and none is in the middle')
        s.assertTrue((L.beside(q, T, {0, 1}) == q).all()); between = [road((-90, 0), (90, 0), n=2), road((-90, 8.4), (90, 8.4), n=2)]; L = Lanes(between, NAMES); s.assertTrue(np.isnan(L.beside([(0, 3.8)], shapely.STRtree([r[0] for r in L.roads]))).all(), 'there is no room between the two')
    def test_widths_of_many(s):
        L = Lanes([road((-200, 0), (0, 0), n=2), road((0, 0), (200, 0), n=6)], NAMES); k, m = [1, 0, 1, 0], [5., 5., 190., 199.]; s.assertEqual([round(float(v), 6) for v in L.widths(k, m)], [round(float(L.width(i, x)), 6) for i, x in zip(k, m)]); s.assertGreater(L.widths(k, m)[2], L.widths(k, m)[0])
    def test_no_line_runs_over_a_plain_middle(s):
        """Where streets and ramps cross on one deck its asphalt is plain. The lines of a road that changes its width there lay exactly as high, and showed through it in pieces."""
        c, x = np.array([(0., 0.), (40, 0), (100, 0)]), np.array([50., 90, 150]); flat = lambda v: lambda a, b: np.full(np.shape(a), v); mid = shapely.box(30, -8, 60, 8); z = np.full(3, 10.)
        got = unlined(c, x, z, [(mid, flat(10.), [])]); s.assertEqual([[tuple(v) for v in p] for p, _ in got], [[(0, 0), (30, 0)], [(60, 0), (100, 0)]]); s.assertEqual([list(m) for _, m in got], [[50, 80], [110, 150]], 'and its dashes stay where they were')
        for v in (4., 16.): (p, m), = unlined(c, x, z, [(mid, flat(v), [])]); s.assertTrue((p == c).all() and (m == x).all(), 'a road beneath the deck, or above it, keeps its lines')
        s.assertEqual(unlined(c, x, z, [(shapely.box(-5, -8, 105, 8), flat(10.), [])]), []); s.assertEqual(len(unlined(c, x, z, [])), 1)
if __name__ == '__main__': unittest.main()
