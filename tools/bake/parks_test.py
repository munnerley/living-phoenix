"""python tools/bake/parks_test.py: the parts of parks.py, campuses.py and aerial.py that draw parks, on places made up for it."""
import math, os, sys, unittest
import numpy as np, shapely
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import campuses, parks, planes
from aerial import Photos

GRASS, EARTH = (80, 110, 70, 200), (200, 140, 115, 150)
class Sheet(Photos):
    """Photographs of one tile that was painted, not taken."""
    def __init__(s, im): super().__init__('nowhere'); s.im = im
    def get(s, tx, ty): return s.im if (tx, ty) == (0, 0) else None
class Survey:
    """A survey that finds one roof: at(x, n) gives its height and the ground's."""
    def __init__(s, g, h): s.g, s.h = g, h
    def at(s, x, n): return np.where(shapely.contains_xy(s.g.buffer(.5), np.ravel(x), np.ravel(n)).reshape(np.shape(x)), s.h(x, n), 0.) + 300., np.full(np.shape(x), 300.)

def ground(shape=(1000, 1000)):
    im = np.empty((*shape, 4), 'u1'); im[:] = GRASS; return im
def field(home, turn, base):
    """A field of baseball in the corner of a fan, second base turn degrees from north; and its picture."""
    im = ground(); n, x = np.mgrid[999.5:-.5:-1, .5:1000]; t = math.radians(turn); dx, dn = x - home[0], n - home[1]; a, b = dx * math.cos(t) - dn * math.sin(t), dx * math.sin(t) + dn * math.cos(t); mound = base * 43 / 60
    im[(np.hypot(a, b - mound) < base) & (np.abs(np.degrees(np.arctan2(a, b))) < 50) & (b > -3) | (np.hypot(a, b) < 4)] = EARTH
    arc = [(home[0] + 80 * math.sin(t + math.radians(q)), home[1] + 80 * math.cos(t + math.radians(q))) for q in range(-45, 46, 9)]; return Sheet(im), shapely.Polygon([home, *arc]).buffer(5, join_style='mitre')

class Diamonds(unittest.TestCase):
    def test_home_plate_lies_where_the_earth_is(s):
        for turn in (45, 135, 200, 315):
            sheet, g = field((500., 500.), turn, 18.3); d = parks.diamond(sheet, g); s.assertIsNotNone(d); x, n, ax, an, bx, bn = d
            s.assertLess(math.hypot(x - 500, n - 500), 6, turn); off = (math.degrees(math.atan2(bx, bn)) - turn + 180) % 360 - 180; s.assertLess(abs(off), 8, turn); s.assertAlmostEqual(ax * bx + an * bn, 0, 3)
    def test_a_lawn_has_none(s): s.assertIsNone(parks.diamond(Sheet(ground()), shapely.box(400, 400, 480, 480)))
    def test_its_lines_go_no_further_than_the_field(s):
        for b in (30, 60, 105):
            far = max(math.hypot(*p) for k in ('baseball', 'outfield') for l in campuses.lines(k, 9.15, b) for p in l); s.assertLessEqual(far, b + .01)

class Bare(unittest.TestCase):
    def test_finds_the_earth_and_not_the_grass(s):
        im = ground(); im[500:540, 300:360] = EARTH; got = Sheet(im).bare(shapely.box(250, 400, 450, 600)); s.assertEqual(len(got), 1); g, rgb = got[0]
        s.assertGreater(g.intersection(shapely.box(300, 460, 360, 500)).area, .93 * g.area); s.assertAlmostEqual(g.area, 2400, delta=200); s.assertGreater(rgb[0], rgb[1])
    def test_a_path_is_no_bare_ground(s):
        im = ground(); im[500:540, 300:360] = EARTH; im[600:604, 250:450] = EARTH; got = Sheet(im).bare(shapely.box(250, 300, 450, 600)); s.assertEqual(len(got), 1); s.assertGreater(got[0][0].bounds[1], 450)
    def test_leaves_a_lawn_alone(s): s.assertEqual(Sheet(ground()).bare(shapely.box(250, 400, 450, 600)), [])
    def test_the_crown_of_a_tree_is_not_the_ground_under_it(s):
        im = ground(); im[400:600, 250:350] = EARTH; r, c = np.mgrid[:1000, :1000]; trees = shapely.union_all([shapely.Point(x, n).buffer(5) for x in (270, 300, 330, 380, 420) for n in range(404, 600, 8)]); im[shapely.contains_xy(trees, c + .5, 999.5 - r)] = GRASS; poly = shapely.box(250, 400, 450, 600)
        s.assertLess(sum(p.area for p, _ in Sheet(im).bare(poly)), 90 * 200); got = Sheet(im).bare(poly, survey=Survey(trees, lambda x, n: 6.)); s.assertEqual(len(got), 1); s.assertAlmostEqual(got[0][0].area, 100 * 200, delta=900); s.assertTrue(np.allclose(got[0][1], np.array(EARTH[:3]) / 255, atol=.02))
    def test_says_nothing_where_there_is_no_photograph(s): s.assertEqual(Sheet(ground()).bare(shapely.box(2250, 400, 2450, 600)), [])

class Turf(unittest.TestCase):
    """What OpenStreetMap calls a running track is often the whole field with a path around it."""
    BLUE, RED = (82, 128, 172, 200), (170, 95, 80, 105)
    def test_a_field_with_a_path_around_it_is_grass(s):
        im = ground(); im[500:520, 300:320] = EARTH; share, parts = Sheet(im).turf(shapely.box(250, 400, 450, 600)); s.assertGreater(share, .95); s.assertAlmostEqual(sum(p.area for p, _ in parts), 200 * 200 - 400, delta=300)
        s.assertTrue(np.allclose(parts[0][1], np.array(GRASS[:3]) / 255, atol=.02))
    def test_the_grass_inside_a_track_is_found_and_the_track_is_not(s):
        im = ground(); im[:] = s.RED; im[430:570, 280:420] = GRASS; share, parts = Sheet(im).turf(shapely.box(250, 400, 450, 600)); s.assertAlmostEqual(share, .49, delta=.02); s.assertEqual(len(parts), 1); s.assertAlmostEqual(parts[0][0].area, 140 * 140, delta=900)
    def test_blue_paint_is_no_grass_though_it_shines_in_the_infrared(s):
        im = ground(); im[:] = s.BLUE; s.assertEqual(Sheet(im).turf(shapely.box(250, 400, 450, 600)), (0, []))
    def test_says_nothing_of_a_sliver(s): s.assertEqual(Sheet(ground()).turf(shapely.box(250, 400, 260, 410)), (0, []))
    def test_says_nothing_where_there_is_no_photograph(s): s.assertEqual(Sheet(ground()).turf(shapely.box(2250, 400, 2450, 600)), (0, []))

class Worn(unittest.TestCase):
    def test_a_worn_patch_fades_into_the_grass(s):
        im = ground(); r, c = np.mgrid[:1000, :1000]; k = np.clip(np.hypot(c - 350, 999 - r - 500) / 20, 0, 1)[..., None]; im[:] = np.array(EARTH) * (1 - k) + np.array(GRASS) * k; poly = shapely.box(250, 400, 450, 600); got = Sheet(im).worn(poly)
        s.assertEqual(got[0][0], poly); s.assertTrue(np.allclose(got[0][1], np.array(GRASS[:3]) / 255, atol=.02)); s.assertGreaterEqual(len(got), 4); a = [p.area for p, _ in got]; s.assertEqual(a, sorted(a, reverse=True)); red = [c[0] - c[1] for _, c in got]; s.assertEqual(red, sorted(red))
        s.assertTrue(all(p.distance(shapely.Point(350, 500)) == 0 and p.within(shapely.Point(350, 500).buffer(20)) for p, _ in got[1:]))
    def test_a_lawn_stays_one(s): s.assertEqual(len(Sheet(ground()).worn(shapely.box(250, 400, 450, 600))), 1)

class Beds(unittest.TestCase):
    """The planting on both sides of a walk, from 4 to 14 metres away from its middle."""
    WALK = shapely.LineString([(500, 200), (500, 600)])
    def test_only_where_the_photograph_is_green(s):
        im = ground(); im[:] = EARTH; im[600:720, 486:496] = GRASS; got = Sheet(im).beds(s.WALK, 4, 14); s.assertEqual(len(got), 1); x0, n0, x1, n1 = got[0][0].bounds
        s.assertLess(x1, 496.1); s.assertAlmostEqual(x0, 486, delta=.2); s.assertAlmostEqual(n0, 280, delta=8); s.assertAlmostEqual(n1, 400, delta=8); s.assertTrue(np.allclose(got[0][1], np.array(GRASS[:3]) / 255, atol=.02))
    def test_the_crowns_of_palms_over_paving_are_no_bed(s):
        im = ground(); im[:] = EARTH
        for r in range(402, 800, 8): im[r:r + 4, 504:510] = GRASS
        s.assertEqual(Sheet(im).beds(s.WALK, 4, 14), [])
    def test_one_tree_is_no_bed(s):
        im = ground(); im[:] = EARTH; im[600:612, 504:512] = GRASS; s.assertEqual(Sheet(im).beds(s.WALK, 4, 14), [])
    def test_a_lawn_beyond_paving_is_not_the_walks(s):
        im = ground(); im[:] = EARTH; im[:, 509:600] = GRASS; s.assertEqual(Sheet(im).beds(s.WALK, 4, 14), [])

class Shelters(unittest.TestCase):
    def test_is_a_roof_of_its_outline_on_posts(s):
        g = shapely.affinity.rotate(shapely.box(100, 100, 112, 107), 25)
        for h in (lambda x, n: np.full(np.shape(x), 3.4), lambda x, n: 4.6 - .25 * np.hypot(x - 106, n - 103.5)):
            p, c = parks.ramada(g, Survey(g, h), (120, 100, 90)); q = p / campuses.Q; s.assertEqual(len(p), len(c)); at = np.array(g.centroid.coords[0]); roof = shapely.affinity.translate(campuses.ground(q), *at)
            s.assertGreater(roof.intersection(g).area, .97 * g.area); s.assertLess(roof.difference(g.buffer(.2)).area, .5); s.assertEqual(q[..., 2].min(), 0); s.assertTrue(2.4 <= q[..., 2].max() < 6)
            low = q[(q[..., 2] < 1.5).any(1)]; s.assertTrue((np.ptp(low[..., :2], axis=1).max(1) < .3).all())  # nothing but posts below head height

class Courts(unittest.TestCase):
    def test_one_outline_may_hold_several(s):
        two = parks.split('basketball', (0, 0, 14.25, 0, 0, 17.9)); s.assertEqual(len(two), 2)
        for x, n, ax, an, bx, bn in two: s.assertTrue(campuses.lines('basketball', math.hypot(ax, an), math.hypot(bx, bn))); s.assertLess(abs(x) + abs(ax), 14.3); s.assertLess(abs(n) + abs(bn), 18)
        s.assertEqual(len(parks.split('tennis', (0, 0, 8, 0, 0, 17))), 1)
    def test_no_line_leaves_its_court(s):
        for k, a, b in (('basketball', 7.4, 7.7), ('basketball', 7.6, 14.3), ('beach volleyball', 6, 11), ('tennis', 9, 18), ('pickleball', 3.4, 7)):
            l = campuses.lines(k, a, b); s.assertTrue(l, k); p = np.concatenate([np.array(q) for q in l]); s.assertLessEqual(np.abs(p[:, 0]).max(), a + .01, k); s.assertLessEqual(np.abs(p[:, 1]).max(), b + .01, k)

class Roofs(unittest.TestCase):
    def house(s, roof, seed=1, step=2., w=24., l=40.):
        """A house whose roof was read every two metres, a little wrong each time, and rounded; its walls go up to that. The colour of its roof is 0."""
        rng = np.random.default_rng(seed); X, N = np.meshgrid(np.arange(-w / 2, w / 2 + .1, step), np.arange(-l / 2, l / 2 + .1, step)); true = roof(X, N); z = np.round((true + rng.normal(0, .15, X.shape)) / .2) * .2; g = np.dstack([X, N, z]); a, b, c, d = g[:-1, :-1], g[:-1, 1:], g[1:, 1:], g[1:, :-1]
        top = np.concatenate([np.stack(q, 2).reshape(-1, 3, 3) for q in ((a, b, c), (a, c, d))]); rim = np.concatenate([g[0], g[1:, -1], g[-1, -2::-1], g[-2::-1, 0]]); u, v = rim[:-1], rim[1:]; foot = lambda q: q * [1, 1, 0]; walls = np.concatenate([np.stack([foot(u), foot(v), v], 1), np.stack([foot(u), v, u], 1)])
        return np.concatenate([top, walls]), np.concatenate([np.zeros(len(top), int), np.ones(len(walls), int)]), (lambda p: roof(p[..., 0], p[..., 1]))
    def bend(s, p): n = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]); return n / np.linalg.norm(n, axis=1)[:, None]
    def test_a_flat_roof_is_flat_again(s):
        p, c, true = s.house(lambda x, n: np.full(np.shape(x), 6.)); q = planes.settle(p, c); s.assertLess(np.abs(q[c == 0][..., 2] - 6).max(), .2); s.assertGreater(s.bend(q[c == 0])[:, 2].min(), .999)
    def test_a_ridge_stays_where_it_is(s):
        p, c, true = s.house(lambda x, n: 9 - .4 * np.abs(x)); q = planes.settle(p, c)[c == 0]; s.assertLess(np.abs(q[..., 2] - true(q)).max(), .3); s.assertGreater(q[..., 2].max(), 8.8); s.assertGreater(np.abs(s.bend(q)[:, 0]).min(), .3)  # sloping up to the ridge on both sides
    def test_a_raised_part_stays(s):
        p, c, true = s.house(lambda x, n: np.where((np.abs(x) < 7) & (np.abs(n) < 11), 9., 5.)); q = planes.settle(p, c)[c == 0]; at = q.reshape(-1, 3); s.assertAlmostEqual(float(np.median(at[(np.abs(at[:, 0]) < 5) & (np.abs(at[:, 1]) < 9), 2])), 9, delta=.2); s.assertAlmostEqual(float(np.median(at[np.abs(at[:, 1]) > 15, 2])), 5, delta=.2)
    def test_a_bell_tower_stays_and_a_tree_does_not(s):
        tower = lambda x, n: np.where((np.abs(x) < 3) & (np.abs(n - 8) < 3), 14., 5.); p, c, true = s.house(tower); q = planes.settle(p, c)[c == 0].reshape(-1, 3); top = q[(np.abs(q[:, 0]) < 2.5) & (np.abs(q[:, 1] - 8) < 2.5), 2]; s.assertAlmostEqual(float(np.median(top)), 14, delta=.25); s.assertAlmostEqual(float(np.median(q[q[:, 1] < 0, 2])), 5, delta=.2)
        rng = np.random.default_rng(3); tree = lambda x, n: np.where((x > 7) & (n > 13), 6.6 + 5 * rng.random(np.shape(x)), 5.); p, c, true = s.house(tree); q = planes.settle(p, c)[c == 0]; before = p[c == 0]; s.assertLess(np.abs(np.diff(q[..., 2], axis=1)).mean(), .4 * np.abs(np.diff(before[..., 2], axis=1)).mean())
    def test_a_branch_over_the_eaves_goes(s):
        p, c, true = s.house(lambda x, n: np.full(np.shape(x), 4.)); p = p.copy(); m = (np.abs(p[..., 0] - 12) < .1) & (np.abs(p[..., 1]) < .1) & (p[..., 2] > 1); s.assertTrue(m.any()); p[m, 2] = 8.; q = planes.settle(p, c); s.assertLess(q[..., 2].max(), 4.6)
    def test_walls_go_with_the_eaves_and_a_steeple_never_floats(s):
        p, c, true = s.house(lambda x, n: 9 - .4 * np.abs(x)); r = parks.boxed(0., 6., 3.) + [0, 0, 8.4]; q = planes.settle(np.concatenate([p, r]), np.concatenate([c, np.full(len(r), 2)])); wall, roof = q[len(p) - (c == 1).sum():len(p)], q[:(c == 0).sum()]
        have = {tuple(v) for v in np.round(roof.reshape(-1, 3), 3)}; tops = wall.reshape(-1, 3); tops = tops[tops[:, 2] > .01]; s.assertTrue(all(tuple(v) in have for v in np.round(tops, 3))); s.assertLess(q[len(p):][..., 2].min(), 8.95); s.assertEqual(wall[..., 2].min(), 0)
    def test_leaves_a_plain_box_alone(s):
        p = parks.boxed(0., 0., 5., 6.); s.assertIs(planes.settle(p, np.zeros(len(p), int)), p)

if __name__ == '__main__': unittest.main()
