"""python tools/bake/tracks_test.py"""
import os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, shapely
from shapely.geometry import LineString, box
from tracks import Tracks, unfolded, whole

def way(line, kind='light_rail', service=''): return (LineString(line), kind, service)
# two tracks 4 m apart round a corner, each mapped the way its trains run: out on the south and east side, back on the other
OUT = [(0, 0), (500, 0), (520, 8), (528, 28), (528, 600)]
BACK = [(524, 600), (524, 29), (517, 11), (499, 4), (0, 4)]
PAIR = [way(OUT[:3]), way(OUT[2:]), way(BACK[:3]), way(BACK[2:])]
off = lambda g, line: shapely.distance(LineString(line), shapely.points(shapely.get_coordinates(shapely.segmentize(g, 2)))).max()

class Test(unittest.TestCase):
    def test_each_direction_takes_its_own_track(s):
        rough = LineString([(3, 1), (510, 3), (527, 598)]); T = Tracks(PAIR)  # a timetable's line: one for both, and it cuts the corner
        a, b = T.follow(rough, 'lightrail'), T.follow(shapely.reverse(rough), 'lightrail'); s.assertLess(off(a, OUT), .05); s.assertLess(off(b, BACK), .05)
        s.assertLess(shapely.get_coordinates(a)[0, 0], 15); s.assertGreater(shapely.get_coordinates(a)[-1, 1], 585); s.assertLess(shapely.get_coordinates(b)[-1, 0], 15)
    def test_it_stays_on_its_track_at_a_crossover(s):
        T = Tracks([*PAIR, way([(200, 0), (240, 4)], service='crossover'), way([(300, 4), (260, 0)], service='crossover')]); s.assertLess(off(T.follow(LineString([(0, 4), (505, 5), (522, 25), (527, 590)]), 'lightrail'), OUT), .05)
    def test_one_track_for_both(s):
        T = Tracks([way([(0, 0), (400, 0)])]); g = T.follow(LineString([(390, 2), (5, 2)]), 'lightrail'); s.assertLess(off(g, [(0, 0), (400, 0)]), .05); s.assertGreater(shapely.get_coordinates(g)[0, 0], shapely.get_coordinates(g)[-1, 0])
    def test_a_loop_is_run_all_the_way_round(s):
        ring = [(0, 0), (300, 0), (300, 200), (100, 200), (100, -200)]; g = Tracks([way(ring)]).follow(LineString([(x + 2, n - 2) for x, n in ring]), 'lightrail'); s.assertAlmostEqual(g.length, LineString(ring).length, delta=20)
    def test_no_track_no_line(s):
        s.assertIsNone(Tracks(PAIR).follow(LineString([(0, 300), (400, 300)]), 'lightrail')); s.assertIsNone(Tracks(PAIR).follow(LineString([(0, 0), (500, 0)]), 'commuter'), 'a freight line is not the tram')
        s.assertIsNone(Tracks([way([(0, 0), (200, 0)])]).follow(LineString([(0, 0), (900, 0)]), 'lightrail'), 'tracks that end half way')
    def test_a_line_that_crosses_itself_stays_whole(s):
        g = LineString([(0, 0), (300, 0), (300, 200), (100, 200), (100, -200)]); s.assertEqual([p.length for p in whole(g, box(-500, -500, 500, 500))], [g.length])
        p = whole(g, box(-500, -500, 200, 500)); s.assertEqual(len(p), 2); s.assertTrue(all(shapely.get_coordinates(q)[:, 0].max() <= 200 for q in p))
    def test_a_line_that_doubles_back_goes_straight_on(s):
        g = unfolded(LineString([(0, 0), (300, 0), (420, 0), (250, 1), (600, 1), (600, 300)])); s.assertAlmostEqual(g.length, 900, delta=15); s.assertLess(off(g, [(0, 0), (600, 0), (600, 300)]), 1.5)
        ring = LineString([(0, 0), (300, 0), (300, 200), (100, 200), (100, -200)]); s.assertEqual(unfolded(ring).length, ring.length); stub = LineString([(0, 0), (300, 0), (0, 4)]); s.assertEqual(unfolded(stub).length, stub.length, 'a train that turns back does turn back')

if __name__ == '__main__': unittest.main()
