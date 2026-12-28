"""python tools/bake/roadlines_test.py"""
import json, os, sys, tempfile, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, shapely
from shapely.geometry import LineString
import roadlines

def road(line, cl, lanes=2, one=False, name='', link=False): return (LineString(line), cl, 31, lanes * 3.5, False, 0, one, lanes, name, link, None)
FLAT = lambda x, n: np.zeros(np.shape(x))

class Test(unittest.TestCase):
    def test_thin(s):
        c = np.array([[i * 10., 0, 0] for i in range(11)]); s.assertEqual(roadlines.thin(c, .1, .1).sum(), 2)
        c[5, 2] = .5; k = roadlines.thin(c, .1, .1); s.assertTrue(k[5]); s.assertTrue(k[4] and k[6]); s.assertLess(k.sum(), 8)
        rng = np.random.default_rng(1); c = np.column_stack([np.arange(200) * 5., np.cumsum(rng.normal(0, .3, 200)), np.cumsum(rng.normal(0, .1, 200))]); k = np.flatnonzero(roadlines.thin(c, .5, .3))
        for v, col in ((.5, 1), (.3, 2)): s.assertLess(np.abs(np.interp(c[:, 0], c[k, 0], c[k, col]) - c[:, col]).max(), v * 1.05)
    def test_a_raised_road_keeps_its_height(s):
        g = LineString([(0, 0), (100, 0)]); m = np.linspace(0, 100, 11); prof = (m, np.column_stack([m, 0 * m]), 7 * np.sin(m / 100 * np.pi)); c = roadlines.line(g, prof, FLAT); s.assertAlmostEqual(c[:, 2].max(), 7.05)
        s.assertEqual(roadlines.line(g, None, lambda x, n: x * .1)[-1, 2], 10)
    def test_cut(s):
        c = np.array([[-50., 10, 0], [150, 10, 20]]); got = roadlines.cut(c, 100); s.assertEqual(sorted(got), [(-1, 0), (0, 0), (1, 0)]); a = got[(0, 0)][0]; s.assertEqual(a[:, 0].tolist(), [0, 100]); np.testing.assert_allclose(a[:, 2], [5, 15])
        total = sum(np.hypot(*np.diff(p[:, :2], axis=0).T).sum() for v in got.values() for p in v); s.assertAlmostEqual(total, 200)
        got = roadlines.cut(np.array([[90., 0, 0], [110, 20, 0], [90, 40, 0]]), 100); s.assertEqual(len(got[(0, 0)]), 2, 'one that leaves a square and comes back is two pieces there')
    def test_a_road_that_grows_wider(s):
        g = LineString([(0, 0), (200, 0)]); w = lambda m: np.interp(m, [80, 120], [7, 14]); c = roadlines.line(g, None, FLAT, w); s.assertEqual(c.shape[1], 4); c = c[roadlines.thin(c, .1, .1)]; s.assertLess(len(c), 8); s.assertLess(np.abs(np.interp(np.arange(200), c[:, 0], c[:, 3]) - w(np.arange(200))).max(), .3)
        got = roadlines.sections([(c, 3, 7., 2)], 0, 0, 0, 'M'); s.assertEqual(len(got['Mw']), len(got['Mp'])); s.assertEqual((got['Mw'].min(), got['Mw'].max()), (28, 56)); s.assertNotIn('Mw', roadlines.sections([(roadlines.line(g, None, FLAT, lambda m: 7.), 3, 7., 2)], 0, 0, 0, 'M'))
    def test_routes(s):
        s.assertEqual(roadlines.routes('I 17;US 60'), [('i', '17'), ('us', '60')]); s.assertEqual(roadlines.routes('AZ 101 Loop'), [('loop', '101')]); s.assertEqual(roadlines.routes('AZ 51'), [('sr', '51')])
        for r in ('', None, 'MLK', 'BIA 56', 'US 80 Hist', 'AZ 69T'): s.assertEqual(roadlines.routes(r), [], r)
    def test_signs(s):
        R = [road([(0, 0), (20000, 0)], 0, 4, True, 'Freeway'), road([(20000, 25), (0, 25)], 0, 4, True, 'Freeway'), road([(0, 900), (3000, 900)], 3, 4, name='Main Street'), road([(0, 1800), (300, 1800)], 5, name='Oak')]
        got = roadlines.signs(R, ['I 10', 'I 10', '', '']); num = [q for q in got if q[0] == 'i']; s.assertGreater(len(num), 6); s.assertEqual({q[1] for q in num}, {'10'})
        for a in num: s.assertFalse(any(a is not b and np.hypot(a[2] - b[2], a[3] - b[3]) < 400 for b in num), 'the two directions share a shield')
        s.assertEqual({q[1] for q in got if q[0] == 'st'}, {'Main Street'}); s.assertEqual(max(q[6] for q in num), 60)
    def test_a_line_leaves_out_an_area(s):
        c = np.array([(0, 0, 10, 8), (50, 0, 12, 8), (100, 0, 14, 12.)]); a, b = roadlines.outside(c, shapely.box(20, -5, 75, 5)); s.assertTrue(np.allclose(a, [(0, 0, 10, 8), (20, 0, 10.8, 8)])); s.assertTrue(np.allclose(b, [(75, 0, 13, 10), (100, 0, 14, 12)]))
        for g in (None, shapely.box(0, 9, 5, 12)): (d,) = roadlines.outside(c, g); s.assertIs(d, c)
        s.assertEqual(roadlines.outside(c, shapely.box(-9, -9, 200, 9)), [])
    def test_files(s):
        import gzip
        R = [road([(100, 100), (4100, 100)], 0, 3, True, 'Freeway'), road([(200, 300), (900, 300)], 5, name='Oak'), road([(0, 0), (9, 9)], 8)]; m = np.linspace(0, 4000, 201)
        with tempfile.TemporaryDirectory() as d:
            roadlines.bake(d, R, ['I 10', '', ''], {('r', 0): (m, np.column_stack([100 + m, 100 + 0 * m]), 300 + 6 * np.sin(m / 4000 * np.pi))}, lambda x, n: np.full(np.shape(x), 330.), (0, 0, 8000, 4000), lambda *a: None)
            meta = json.load(open(d + '/w/meta.json')); s.assertEqual(meta['tiles'], [[0, 0], [1, 0]]); s.assertTrue(meta['far']); s.assertRegex(meta['v'], '^[0-9a-f]{10}$')
            b = gzip.open(d + '/w/0_0.bin.gz').read(); n = int.from_bytes(b[4:8], 'little'); h = json.loads(b[8:8 + n]); s.assertEqual(h['base'], 300); s.assertEqual(sorted(h['s']), ['Ma', 'Mn', 'Mp', 'Sa', 'Sn', 'Sp'])
if __name__ == '__main__': unittest.main()
