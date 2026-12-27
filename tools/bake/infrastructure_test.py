"""A freeway in a made-up survey, to check infrastructure.py and mouths.py: run it with the Python of the bake (.geo/venv-world/bin/python tools/bake/infrastructure_test.py)."""
import json, os, sys, tempfile, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, shapely
from shapely.geometry import LineString, Point, box
import infrastructure, mouths

fwd = lambda lon, lat: (np.asarray(lon, float), np.asarray(lat, float))  # so a place is written [north, east], in metres
class Survey:
    """The bare earth, and what stands on it: each a function of x and n."""
    def __init__(s, low, top=None, ends=None): s.low, s.top, s.ends = low, top or low, ends
    def at(s, x, n):
        x, n = np.broadcast_arrays(np.asarray(x, float), np.asarray(n, float)); low = np.asarray(s.low(x, n), float) * np.ones(x.shape); top = np.maximum(np.asarray(s.top(x, n), float) * np.ones(x.shape), low)
        if s.ends is not None: out = ~shapely.contains_xy(s.ends, x, n); low[out] = top[out] = np.nan
        return top, low
def road(*c, cl=3, w=14., br=False, ly=0): return (LineString(c), cl, w, br, ly)
def folder(spec):
    d = tempfile.mkdtemp(); json.dump(spec, open(os.path.join(d, 'infrastructure.json'), 'w')); return d
CELL, GX, GN = 31.25, -1000., -1000.
def land(z=100., size=65): return np.full((size, size), z)
def smooth(H):
    def height(x, n):
        fx, fn = np.clip((np.asarray(x, float) - GX) / CELL, 0, H.shape[1] - 1.001), np.clip((np.asarray(n, float) - GN) / CELL, 0, H.shape[0] - 1.001); i, j = fx.astype(int), fn.astype(int); a, b = fx - i, fn - j; return (H[j, i] * (1 - a) + H[j, i + 1] * a) * (1 - b) + (H[j + 1, i] * (1 - a) + H[j + 1, i + 1] * a) * b
    return height
CORRIDOR = {'corridors': [{'name': 'I', 'line': [[-900, 0], [900, 0]], 'r': 300}]}

class Corridors(unittest.TestCase):
    def test_the_ground_is_the_surveys_along_a_corridor_only(s):
        H = infrastructure.ground(land(), folder(CORRIDOR), fwd, Survey(lambda x, n: 104.), GX, GN, CELL); h = smooth(H)
        s.assertAlmostEqual(float(h(0, 0)), 104, 1); s.assertAlmostEqual(float(h(600, 0)), 100, 3)
    def test_past_the_end_of_the_survey_the_difference_fades(s):
        h = smooth(infrastructure.ground(land(), folder(CORRIDOR), fwd, Survey(lambda x, n: 104., ends=box(-900, -900, 900, 0)), GX, GN, CELL)); z = [float(h(0, n)) for n in range(-300, 800, 50)]
        s.assertAlmostEqual(z[0], 104, 1); s.assertLess(z[-1], 100.3); s.assertLess(max(abs(a - b) for a, b in zip(z[1:], z)), .6, 'no step where it ends')

class Decks(unittest.TestCase):
    """A freeway in a cutting six metres deep, with a whole crossing of streets and ramps on one deck above it. The survey has no deck, but signals and a sign that stand on it."""
    @classmethod
    def setUpClass(c):
        low = lambda x, n: np.where(np.abs(x) < 24, 94., 100.); top = lambda x, n: np.where((np.abs(x) < 22) & (np.abs(n) < 20), np.where(np.abs(n) > 13, 113., 108.), np.where((np.abs(x) < 22) & (np.abs(n - 210) < 2) | (np.abs(x) < 22) & (np.abs(n + 205) < 14), 113., low(x, n)))
        c.roads = [road((0, -400), (0, 400), cl=0, w=30.), road((-300, 8), (-24, 8)), road((-24, 8), (0, 8), (24, 8), br=True, ly=1), road((24, 8), (300, 8)), road((-300, -8), (-24, -8)), road((-24, -8), (0, -8), (24, -8), br=True, ly=1), road((24, -8), (300, -8)),
            road((-24, 8), (0, 0), (24, -8), br=True, ly=1, w=6.), road((-24, 17), (24, 17), cl=8, w=1.8, br=True, ly=1), road((-24, 200), (24, 200), br=True, ly=1), road((-300, 200), (-24, 200)), road((24, 200), (300, 200)), road((-24, 210), (24, 210), cl=8, w=1.8, br=True, ly=1), road((-24, 150), (24, 150), cl=8, w=1.8, br=True, ly=1),
            road((-24, -200), (24, -200), br=True, ly=1), road((-24, -210), (24, -210), cl=8, w=1.8, br=True, ly=1), road((-300, -200), (-24, -200)), road((24, -200), (300, -200))]  # a sign as wide as the street and its path
        H = land(); j, i = np.mgrid[:65, :65]; H[np.abs(GX + i * CELL) < 40] = 94.; c.height = staticmethod(smooth(H)); c.I = infrastructure.Infrastructure(folder(CORRIDOR), fwd, c.height, Survey(low, top), c.roads)
    def test_the_deck_is_as_high_as_the_streets_that_come_to_it(s):
        for k in (2, 5, 7): s.assertLess(np.abs(s.I.decks['r', k][2] - 100).max(), 1.2, 'not as high as its signals')
    def test_a_path_beside_it_is_on_it_and_not_on_a_sign(s): s.assertLess(np.abs(s.I.decks['r', 8][2] - 100).max(), 1.2)
    def test_a_path_along_a_bridge_is_on_that_bridge(s): s.assertLess(np.abs(s.I.decks['r', 12][2] - np.interp(np.linspace(0, 1, len(s.I.decks['r', 12][2])), np.linspace(0, 1, len(s.I.decks['r', 9][2])), s.I.decks['r', 9][2])).max(), .7)
    def test_a_path_goes_down_with_its_street(s):
        a, b = (s.I.decks['r', k][2] for k in (14, 15)); s.assertLess(a.max(), 106, 'the street is not on the sign'); s.assertLess(np.abs(np.interp(np.linspace(0, 1, len(a)), np.linspace(0, 1, len(b)), b) - a).max(), .7)
    def test_where_lanes_cross_the_asphalt_is_bare(s):
        (g, high, on), = s.I.bare; s.assertTrue(g.contains(Point(0, 0)) or g.distance(Point(0, 0)) < 4); s.assertFalse(g.intersects(Point(-23, 14))); s.assertLess(abs(float(high(0., 0.)) - 100), 1.2); s.assertEqual({2, 5, 7}, set(on))
    def test_no_wall_stands_on_the_deck(s):
        P = np.concatenate([p.P for p in s.I.pieces]); m = P.mean(1); inner = (np.abs(m[:, 0]) < 18) & (np.abs(m[:, 1]) < 11) & (P[..., 2].max(1) > 101.4); s.assertFalse(inner.any())
    def test_a_bridge_of_one_street_is_no_slab(s): s.assertEqual(len(s.I.slabs), 1)

class Joined(unittest.TestCase):
    """A street over a freeway that four ramps cross on the same deck, each of them with a height of its own from the survey."""
    def deck(s, ramps):
        def way(k, c, cl, w, z): v = infrastructure.Way(('r', k), LineString(c), w, True, 1, cl); v.deck, v.raised, v.plate = np.full(len(v.s), float(z)), True, False; return v
        I = object.__new__(infrastructure.Infrastructure); I.slabs, I.decks = [], {}; I.over_ = [way(0, [(0, -40), (0, 40)], 3, 20., 100), way(1, [(17, -20), (18, 0), (17, 20)], 8, 1.8, 102.5), way(2, [(-40, 0), (40, 0)], 8, 1.8, 106)]; I.ways = [way(3 + i, c, 0, 9., 100 + .4 * i) for i, c in enumerate(ramps)]; I.joined(); return I
    def test_all_of_them_have_one_surface(s):
        I = s.deck([[(-45, -45), (5, 40)], [(45, -45), (-5, 40)], [(-45, 45), (5, -40)], [(45, 45), (-5, -40)]]); (flat, paths, _), = I.slabs; s.assertEqual(len(flat), 5); s.assertEqual([w.key[1] for w in paths], [1], 'the path along its edge, and not the one that crosses above it')
        at = lambda w, c: float(np.interp(w.g.project(c), w.s, w.deck)); gaps = [abs(at(v, c) - at(w, c)) for i, v in enumerate(flat) for w in flat[:i] if (c := v.g.intersection(w.g)).geom_type == 'Point']
        s.assertGreater(len(gaps), 4); s.assertLess(max(gaps), .3); s.assertLess(np.abs(paths[0].deck - at(flat[0], Point(0, 0))).max(), 1.); s.assertEqual(I.over_[2].deck[0], 106)
        for w in flat + paths: s.assertIs(I.decks[w.key][2], w.deck, 'and it is what is drawn')
    def test_a_ramp_that_only_meets_the_street_makes_no_slab(s): s.assertEqual(s.deck([[(-45, 45), (0, 38)]]).slabs, [])

class Aloft(unittest.TestCase):
    def test_a_viaduct_that_the_map_does_not_call_one(s):
        walls = lambda x, n: np.where((np.abs(np.abs(n) - 8) < 1) & (np.abs(x) < 100), 110.9, 100.); I = object.__new__(infrastructure.Infrastructure); I.laser = Survey(lambda x, n: 100., walls)
        w = infrastructure.Way(('r', 0), LineString([(-300, 0), (300, 0)]), 14., False, 0, 0); w.deck = np.full(len(w.s), 110.); up = I.aloft(w); on = np.abs(w.p[:, 0]) < 80; s.assertTrue(up[on].all()); s.assertFalse(up[np.abs(w.p[:, 0]) > 140].any())
        w.deck[:] = 102; s.assertFalse(I.aloft(w).any(), 'on a low bank there is nothing beneath it')

class Mouths(unittest.TestCase):
    """Two carriageways in a trench eight metres deep, that go underground at x = 0."""
    @classmethod
    def setUpClass(c):
        c.laser = Survey(lambda x, n: np.where((x < 0) & (np.abs(n) < 30), 92., 100.)); c.roads = [road((-500, 12), (4, 12), cl=0, w=18.), road((-500, -12), (-6, -12), cl=0, w=18.), road((6, -300), (6, 300))]; tunnels = [(LineString([(4, 12), (400, 12)]), 0), (LineString([(400, -12), (-6, -12)]), 0), (LineString([(-40, 12), (0, 60)]), 8)]
        c.places = mouths.spots(folder({'mouths': [{'name': 'T', 'at': [0, 0], 'r': 80}]}), fwd); c.lines, c.faces = mouths.find(c.places, c.laser, c.roads, tunnels); H = land(); j, i = np.mgrid[:65, :65]; H[(GX + i * CELL < 0) & (np.abs(GN + j * CELL) < 30)] = 92.; c.H = H
        c.fine = mouths.Fine(H, c.places, c.laser, [(c.lines.get(k, r[0]), *r[1:]) for k, r in enumerate(c.roads)], infrastructure.beds, GX, GN, CELL); c.height = staticmethod(lambda x, n: c.fine.over(smooth(H)(x, n), x, n, False))
    def test_each_road_ends_at_the_wall(s):
        s.assertEqual(set(s.lines), {0, 1})
        for g in s.lines.values(): s.assertAlmostEqual(max(g.bounds[0], g.bounds[2]), -mouths.AHEAD, delta=1.)
        for f in s.faces: s.assertGreater(f['into'][0], .99)
    def test_the_road_is_level_up_to_the_wall(s):
        for n in (-12, 12): z = s.height(np.arange(-40., -3, 1), np.full(37, float(n))); s.assertLess(np.ptp(z), .2); s.assertAlmostEqual(float(z[0]), 92, 0)
        s.assertAlmostEqual(float(s.height(6., 0.)), 100, 0, 'and the street above it stays up')
    def test_the_fine_ground_meets_the_rest(s):
        t = np.linspace(-120, 120, 961); X, N = np.meshgrid(t, t); on = s.fine.touches(X, N); coarse = mouths.coarse(s.H, X, N, GX, GN, CELL); fine = s.fine.over(coarse, X, N, True); edge = on & ~(np.roll(on, 1, 0) & np.roll(on, -1, 0) & np.roll(on, 1, 1) & np.roll(on, -1, 1)); s.assertTrue(edge.any()); s.assertLess(np.abs(fine - coarse)[edge].max(), .7); s.assertTrue((fine == coarse)[~on].all())
    def test_a_wall_with_two_openings(s):
        own, = mouths.together(s.faces); _, _, _, got = mouths.openings(own); s.assertEqual(len(got), 2); P = mouths.build(infrastructure.Build(), s.faces, s.height, lambda p, z: np.zeros(len(p), bool), (9, 9, 9), (8, 8, 8)).piece('')
        dark = (P.C[:, :3] == mouths.DARK).all(1); s.assertEqual(dark.sum(), 4); z = P.P[dark][..., 2]; s.assertGreater(np.ptp(z), 4); s.assertLess(z.max(), 100, 'the opening is lower than the wall'); s.assertGreater(P.P[~dark][..., 2].max(), 100.5)
    def test_nothing_without_the_list(s): s.assertEqual(mouths.find([], s.laser, s.roads, []), ({}, [])); s.assertEqual(mouths.spots(folder({}), fwd), [])

if __name__ == '__main__': unittest.main()
