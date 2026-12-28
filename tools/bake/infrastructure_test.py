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
        low = lambda x, n: np.where(np.abs(x) < 24, 94., 100.); top = lambda x, n: np.where((np.abs(x) < 22) & (np.abs(n) < 20), np.where(np.abs(n) > 13, 113., 108.), np.where((np.abs(x) < 22) & (np.abs(n - 210) < 2) | (np.abs(x) < 22) & (np.abs(n + 205) < 14), 113., np.where((np.abs(x) < 22) & (np.abs(n - 313) < 5), 101.3, low(x, n))))
        c.roads = [road((0, -400), (0, 400), cl=0, w=30.), road((-300, 8), (-24, 8)), road((-24, 8), (0, 8), (24, 8), br=True, ly=1), road((24, 8), (300, 8)), road((-300, -8), (-24, -8)), road((-24, -8), (0, -8), (24, -8), br=True, ly=1), road((24, -8), (300, -8)),
            road((-24, 8), (0, 0), (24, -8), br=True, ly=1, w=6.), road((-24, 17), (24, 17), cl=8, w=1.8, br=True, ly=1), road((-24, 200), (24, 200), br=True, ly=1), road((-300, 200), (-24, 200)), road((24, 200), (300, 200)), road((-24, 210), (24, 210), cl=8, w=1.8, br=True, ly=1), road((-24, 150), (24, 150), cl=8, w=1.8, br=True, ly=1),
            road((-24, -200), (24, -200), br=True, ly=1), road((-24, -210), (24, -210), cl=8, w=1.8, br=True, ly=1), road((-300, -200), (-24, -200)), road((24, -200), (300, -200)),  # a sign as wide as the street and its path
            road((-24, 300), (24, 300), br=True, ly=1), road((-300, 300), (-24, 300)), road((24, 300), (300, 300)), road((-24, 310), (-8, 316), (8, 316), (24, 310), cl=8, w=1.8, br=True, ly=1)]  # and a bridge that is wider in the middle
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
    def test_a_path_is_not_on_its_railing(s): s.assertLess(np.abs(s.I.decks['r', 21][2] - 100).max(), .3)
    def test_between_a_street_and_the_path_beside_it_is_deck(s):
        P = np.concatenate([p.P for p in s.I.pieces]); deck = float(np.median(s.I.decks['r', 18][2]))
        def tops(x, n):
            a, b, c = (P[:, i, :2] - (x, n) for i in range(3)); cross = lambda u, v: u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]; k = np.column_stack([cross(a, b), cross(b, c), cross(c, a)]); return P[(k > 1e-6).all(1)].mean(1)[:, 2]
        for x in (-10.3, .4, 9.2): s.assertLess(np.abs(np.append(tops(x, 311.), 0.) - deck).min(), .5, 'open air between them')
        s.assertEqual(len(tops(.4, 322.)), 0, 'nothing beyond the path'); m = P.mean(1); s.assertFalse(((np.abs(m[:, 0]) < 10) & (m[:, 1] > 308) & (m[:, 1] < 314.5) & (P[..., 2].max(1) > deck + .6)).any(), 'a wall between them')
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
    def test_it_is_filled_though_its_ramps_are_no_bridges_of_the_list(s):
        I = s.deck([[(-45, -45), (5, 40)], [(45, -45), (-5, 40)], [(-45, 45), (5, -40)], [(45, 45), (-5, -40)]]); I.bare, I.clear, I.on_deck, got = [], [], set(), []
        for w in I.over_ + I.ways: w.slab, w.plate = None, False
        for w in I.over_: w.of = [w.key[1]]
        I.joined, I.walks, I.add, I.topped = lambda: None, lambda: [], got.append, lambda but: lambda p, z: np.zeros(len(p), bool); I.fill(); s.assertEqual(len(got), 1); (g, high, on), = I.bare; s.assertEqual(on, [0]); s.assertGreater(g.area, 100)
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

class Clear(unittest.TestCase):
    def test_the_ground_beside_a_ramp_does_not_lie_over_the_freeway(s):
        """Its corners are 31 m apart: between a freeway and a ramp 7 m higher, 25 m off, it sloped across the outer lanes."""
        H = np.zeros((9, 9)); H[:, 5:] = 7.; P = np.array([(125. + o, n) for n in np.arange(40, 210, 8.) for o in (-7., 0, 7.)]); Z = np.zeros(len(P)); G = infrastructure.cleared(H, P, Z, 0., 0., 31.25)
        s.assertGreater(infrastructure.drawn(H, P, 0., 0., 31.25).max(), 1.5); s.assertLess(infrastructure.drawn(G, P, 0., 0., 31.25).max(), .3); s.assertTrue((G <= H + 1e-9).all()); s.assertEqual(G[4, 7], 7.)
    def test_a_street_beside_it_stays_up(s):
        """A street 7 m higher, 40 m off, on the ground itself: the corners between go down and those beyond it do not."""
        H = np.zeros((9, 9)); H[:, 5:] = 7.; n = np.arange(40, 210, 8.); P = np.array([(125. + o, v) for v in n for o in (-7., 0, 7.)]); Q = np.column_stack([np.full(len(n), 172.), n]); G = infrastructure.cleared(H, P, np.zeros(len(P)), 0., 0., 31.25, (Q, np.full(len(Q), 7.)))
        s.assertLess(infrastructure.drawn(G, P, 0., 0., 31.25).max(), .3); s.assertGreater(infrastructure.drawn(G, Q, 0., 0., 31.25).min(), 3.); s.assertTrue((G <= H + 1e-9).all())
    def test_a_freeway_that_leaves_the_map(s):
        H = np.zeros((9, 9)); H[:, 5:] = 7.; P = np.array([(x, 100.) for x in np.arange(-90, 900, 8.)]); G = infrastructure.cleared(H, P, np.zeros(len(P)), 0., 0., 31.25); s.assertEqual(G[0, 8], 7.); s.assertEqual(G[8, 8], 7.); s.assertLess(G[3, 7], .3)
    def test_ground_that_is_low_enough_stays(s):
        H = np.random.default_rng(1).uniform(-3, -1, (9, 9)); P = np.array([(125., n) for n in np.arange(40, 210, 8.)]); s.assertTrue((infrastructure.cleared(H, P, np.zeros(len(P)), 0., 0., 31.25) == H).all())

class Changed(unittest.TestCase):
    def test_a_bank_that_is_gone_since_the_survey_does_not_lift_the_road(s):
        """A bank 6 m high across a road, taken away after the survey: the road runs on level where it stood, and the ground is not over it."""
        hump = lambda x, n: 100 + 6 * (np.abs(x) < 30.); roads = [road((-900, 0), (900, 0), cl=0)]; most = []
        for spec in (CORRIDOR, {**CORRIDOR, 'changed': [{'at': [0, 0], 'r': 60}]}):
            f = folder(spec); H = infrastructure.ground(land(), f, fwd, Survey(hump), GX, GN, CELL); G = infrastructure.fit(H, f, fwd, Survey(hump), roads, GX, GN, CELL); most.append(float(infrastructure.drawn(G, np.column_stack([np.arange(-50, 50, 2.), np.zeros(50)]), GX, GN, CELL).max()))
        s.assertGreater(most[0], 103.); s.assertLess(most[1], 100.5)

class Banks(unittest.TestCase):
    def test_the_banks_of_a_new_bridge_are_unknown_through_short_pieces(s):
        """The ramp up to it is in two pieces, the first 20 m long: the second kept its old height and held the bridge down."""
        way = lambda k, *c, br=False: infrastructure.Way(('r', k), LineString(c), 12., br, int(br), 0)
        W = [way(0, (0, 0), (0, 80), br=True), way(1, (0, 80), (0, 100)), way(2, (0, 100), (0, 400)), way(3, (50, 0), (50, 400))]
        for w in W: w.z = np.full(len(w.s), 100.)
        infrastructure.unknown(W, W[0]); s.assertTrue(np.isnan(W[1].z).all()); s.assertTrue(np.isnan(W[2].z[W[2].s < 85]).all()); s.assertTrue(np.isfinite(W[2].z[W[2].s > 95]).all()); s.assertTrue(np.isfinite(W[3].z).all()); s.assertTrue(np.isfinite(W[0].z).all())

class Room(unittest.TestCase):
    def test_a_flyover_low_over_one_road_still_climbs_over_the_next(s):
        """Two roads beneath it, 80 m apart, one 4 m higher than the other: the lower one asked for exactly 6.4 m and held it down over the higher."""
        def ways():
            W = [infrastructure.Way(('r', 0), LineString([(0, -300), (0, 300)]), 12., True, 1, 0), infrastructure.Way(('r', 1), LineString([(-200, 0), (200, 0)]), 20., False, 0, 0), infrastructure.Way(('r', 2), LineString([(-200, 80), (200, 80)]), 12., False, 0, 0)]
            for w, z in zip(W, (100., 100., 104.)): w.z = np.full(len(w.s), np.nan if w.br else z); w.ground = np.full(len(w.s), z); w.raised = True; w.low = w.ground
            return W
        over = [(0, 300. + v, 1, 200., 6.4) for v in (-24., 0., 24.)] + [(0, 380., 2, 200., 6.4)]; room = lambda W: min(float(np.interp(a, W[0].s, W[0].deck) - np.interp(b, W[k].s, W[k].deck)) for _, a, k, b, _ in over)
        W = ways(); infrastructure.settle(W, over=over, wide0=20., trust=.45); old = room(W); W = ways(); infrastructure.roomy(W, over); s.assertGreater(room(W), 6.1); s.assertGreater(room(W), old)

class Walks(unittest.TestCase):
    """A walk with planting beside it, laid along a line."""
    def test_its_planting_is_left_to_the_photographs(s):
        d = folder({'corridors': [], 'places': [{'name': 'W', 'model': 'w', 'along': [[0, 0], [0, 200]], 'lay': True, 'beds': 4}]}); os.mkdir(os.path.join(d, 'infrastructure')); b = infrastructure.Build()
        slab = lambda x0, x1, z, c: b.quads(*(np.array([[x, n, z]], float) for x, n in ((x0, -25), (x1, -25), (x1, 25), (x0, 25))), c)
        slab(-14, 14, .125, (90, 110, 60)); b.quads(*(np.array([[14, n, z]], float) for n, z in ((-25, 0), (25, 0), (25, .125), (-25, .125))), (90, 110, 60)); slab(-3.9, 3.9, .1875, (170, 120, 80)); b.column(6, 0, .125, 1.125, .5, (60, 60, 60)); q = b.piece('w'); v = np.round(q.P.reshape(-1, 3) * 16).astype('i2')
        np.savez(os.path.join(d, 'infrastructure', 'w.npz'), p=v, i=np.arange(len(v)).reshape(-1, 3), c=q.C[:, :3], part=np.zeros(len(q.P), int), names=np.array(['w']))
        I = infrastructure.Infrastructure(d, fwd, lambda x, n: np.full(np.shape(x), 100.), Survey(lambda x, n: 100.)); P = np.concatenate([p.P for p in I.pieces]); off = np.abs(P[..., 1])
        s.assertEqual(len(I.beds), 1); s.assertEqual(I.beds[0][1:], (4, 14.)); s.assertTrue((off[P[..., 2].max(1) < 100.3] <= 4).all()); s.assertGreater(P[..., 2].min(), 99.9); s.assertLessEqual(P[off.min(1) > 4][..., 2].min(), 100.01); s.assertGreater(P[off.min(1) > 4][..., 2].max(), 100.9)

class Shared(unittest.TestCase):
    """An interchange with a "ground": a street and the ramps that cross it on one deck over a freeway in a cutting. The survey has the signals above the ramps, and where one of the ramps begins the freeway beside it."""
    SPEC = {'interchanges': [{'name': 'One deck', 'at': [0, 0], 'r': 200, 'ground': 400, 'quiet': True}]}
    @classmethod
    def setUpClass(c):
        low = lambda x, n: np.where((np.abs(x) < 24) | (x < -24) & (x > -90) & (n < -40), 94., 100.); top = lambda x, n: np.where((np.abs(x) < 22) & (np.abs(n) < 30) & (np.abs(np.abs(x) - np.abs(n)) < 6), 108., low(x, n))
        c.roads = [road((0, -500), (0, 500), cl=0, w=30.), road((-300, 5), (-26, 5)), road((-26, 5), (26, 5), br=True, ly=1), road((26, 5), (300, 5)), road((-300, -5), (-26, -5)), road((-26, -5), (26, -5), br=True, ly=1), road((26, -5), (300, -5)),
            road((-26, 26), (26, -26), cl=0, w=7., br=True, ly=1), road((-26, -26), (26, 26), cl=0, w=7., br=True, ly=1), road((-160, 90), (-26, 26), cl=0, w=7.), road((26, -26), (160, -90), cl=0, w=7.), road((-60, -60), (-26, -26), cl=0, w=7.), road((26, 26), (160, 90), cl=0, w=7.)]
        c.folder = folder(c.SPEC); laser = Survey(low, top); H = infrastructure.ground(land(), c.folder, fwd, laser, GX, GN, CELL); c.H = infrastructure.fit(H, c.folder, fwd, laser, c.roads, GX, GN, CELL); c.height = staticmethod(smooth(c.H)); c.I = infrastructure.Infrastructure(c.folder, fwd, c.height, laser, c.roads)
    def test_ramps_and_street_are_on_one_deck(s):
        for k in (2, 5, 7, 8): s.assertLess(np.abs(s.I.decks['r', k][2] - 100).max(), 1.2, f'road {k} is neither as high as its signals nor as low as the freeway')
    def test_it_is_one_slab_with_a_bare_middle(s):
        (flat, _, _), = s.I.slabs; s.assertEqual({k for w in flat for k in w.of}, {2, 5, 7, 8}); (g, high, on), = s.I.bare; s.assertLess(g.distance(Point(0, 0)), 1); s.assertGreater(g.area, 150); s.assertEqual(set(on), {2, 5})
    def test_no_island_is_left_in_the_midst_of_it(s): (g, _, _), = s.I.bare; s.assertEqual(len(shapely.get_parts(g)), 1); s.assertEqual(sum(len(p.interiors) for p in shapely.get_parts(g)), 0)
    def test_no_stub_of_wall_stands_in_the_lanes(s):
        P = np.concatenate([p.P for p in s.I.pieces]); m = P.mean(1); up = np.ptp(P[..., 2], axis=1) > .7; s.assertFalse((up & (np.abs(m[:, 0]) < 18) & (np.abs(m[:, 1]) < 10) & (m[:, 2] > 100)).any())
    def test_a_ramp_and_a_street_are_no_one_span(s): s.assertEqual(sorted(w.cl for w in s.I.over_), [0, 0, 3, 3])
    def test_there_is_room_for_the_freeway_but_no_ditch(s): z = [float(s.height(0, n)) for n in range(-150, 151, 10)]; s.assertLess(max(z), 95.5); s.assertGreater(min(z), 92.7)
    def test_without_it_nothing_is_shared(s):
        I = infrastructure.Infrastructure(folder({'interchanges': [{**s.SPEC['interchanges'][0], 'ground': 400}]}), fwd, s.height, Survey(lambda x, n: 100.), s.roads); s.assertEqual(I.on_deck, {7, 8}); q = dict(s.SPEC['interchanges'][0]); q.pop('ground'); s.assertEqual(infrastructure.Infrastructure(folder({'interchanges': [q]}), fwd, s.height, Survey(lambda x, n: 100.), s.roads).on_deck, set())

if __name__ == '__main__': unittest.main()
