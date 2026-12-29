"""python tools/bake/buslanes_test.py"""
import os, sys, unittest, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from buslanes import CURB, Roads, unhooked

way = lambda *p: np.array(p, float)
EAST, WEST = way((0, 0), (400, 0)), way((400, 0), (0, 0))
class Lanes(unittest.TestCase):
    def test_each_direction_takes_its_own_side(s):
        r = Roads([(EAST, 20, False)]); a, b = r.keep_right(EAST), r.keep_right(WEST)
        np.testing.assert_allclose(a[:, 1], -(10 - CURB), atol=.1); np.testing.assert_allclose(b[:, 1], 10 - CURB, atol=.1); s.assertLess(a[0, 0], a[-1, 0]); s.assertGreater(b[0, 0], b[-1, 0])
    def test_a_divided_road_has_a_half_for_each(s):
        r = Roads([(EAST - [0, 9], 12, True), (WEST + [0, 9], 12, True)])   # drawn along the middle of both
        np.testing.assert_allclose(r.keep_right(EAST)[:, 1], -9 - (6 - CURB), atol=.1); np.testing.assert_allclose(r.keep_right(WEST)[:, 1], 9 + (6 - CURB), atol=.1)
    def test_a_sketch_on_the_wrong_half_is_put_right(s): np.testing.assert_allclose(Roads([(EAST - [0, 9], 12, True), (WEST + [0, 9], 12, True)]).keep_right(EAST + [0, 8])[:, 1], -9 - (6 - CURB), atol=.1)
    def test_a_side_street_does_not_draw_it_away(s): np.testing.assert_allclose(Roads([(EAST, 20, False), (way((200, -90), (200, 90)), 12, False)]).keep_right(EAST)[:, 1], -(10 - CURB), atol=.1)
    def test_no_road_no_change(s): np.testing.assert_allclose(Roads([(EAST + [0, 500], 20, False)]).keep_right(EAST), EAST)
    def test_it_does_not_double_back_at_a_corner(s):
        for turn in (way((0, 0), (300, 0), (300, -300)), way((0, 0), (300, 0), (300, 300))):
            d = np.diff(Roads([(way((0, 0), (600, 0)), 24, False), (way((300, -300), (300, 300)), 24, False)]).keep_right(turn), axis=0); u = d / np.hypot(*d.T)[:, None]; s.assertGreater((u[1:] * u[:-1]).sum(1).min(), -.2)
    def test_a_hook_goes_and_a_turning_place_stays(s):
        s.assertEqual(len(unhooked(way((0, 0), (100, 0), (92, 1), (200, 0)))), 3); s.assertEqual(len(unhooked(way((0, 0), (100, 0), (100, 40), (0, 40)))), 4)
if __name__ == '__main__': unittest.main()
