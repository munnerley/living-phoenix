"""python tools/bake/golf_test.py: golf.py, on a course made up for it."""
import json, os, pickle, sys, tempfile, unittest
import numpy as np, shapely
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import golf
box = shapely.box
same = lambda lon, lat: (np.asarray(lon, float), np.asarray(lat, float))  # the numbers of a place are its metres
def ring(b): return [[[y, x] for x, y in list(b.exterior.coords)[:-1]]]

class Ground(unittest.TestCase):
    def course(s, courses, feats, areas=(), water=(), holes=(), wet=lambda g: True):
        with tempfile.TemporaryDirectory() as t:
            os.makedirs(t + '/osm'); json.dump(courses, open(t + '/golf.json', 'w')); pickle.dump({'area': feats, 'path': [], 'pin': [], 'hole': [(h, '1', '4') for h in holes]}, open(t + '/osm/golf.pkl', 'wb')); return golf.Golf(t, t, same, list(areas), list(water), wet)
    HOME = (box(0, 0, 1000, 1000), 'golf', '', '')
    def test_paints_the_green_over_the_fairway_over_the_rough(s):
        g = s.course([], [(box(490, 490, 510, 510), 'green'), (box(480, 100, 520, 515), 'fairway'), (box(450, 50, 550, 550), 'rough'), (box(500, 505, 506, 511), 'bunker')], [s.HOME]); got = [m for _, m, i in g.under(box(0, 0, 1000, 1000)) if i != golf.DARK]
        s.assertEqual(got, ['rough', 'fairway', 'green', 'bunker'])
    def test_longer_grass_lies_around_a_green_and_beneath_it(s):
        g = s.course([], [(box(490, 490, 510, 510), 'green')], [s.HOME]); (a, m, i), (b, n, j) = g.under(box(0, 0, 1000, 1000)); s.assertEqual((m, i, n), ('rough', golf.DARK, 'green')); s.assertTrue(a.contains(b)); s.assertAlmostEqual(a.bounds[0], 490 - golf.COLLAR, places=1)
    def test_it_says_what_is_missing(s):
        with tempfile.TemporaryDirectory() as t:
            open(t + '/golf.json', 'w').write('[]'); s.assertRaisesRegex(SystemExit, 'osm_golf.py', golf.Golf, t, t, same, [], [])
    def test_a_green_is_round_and_a_tee_is_not(s):
        g = s.course([], [(box(490, 490, 510, 510), 'green'), (box(600, 600, 610, 605), 'tee')], [s.HOME]); a, b = (next(q for q, m, _ in g.under(box(0, 0, 1000, 1000)) if m == k) for k in ('green', 'tee')); s.assertGreater(len(a.exterior.coords), 10); s.assertTrue(330 < a.area < 390); s.assertEqual(b.area, 50)
    def test_stripes_run_aslant_to_the_way_a_hole_is_played(s):
        for way, d in ((shapely.LineString([(500, 100), (500, 500)]), 90), (shapely.LineString([(100, 300), (900, 300)]), 0)):
            g = s.course([], [(box(480, 100, 520, 500), 'fairway')], [s.HOME], holes=[way]); (_, m, i), = g.under(box(0, 0, 1000, 1000)); s.assertEqual(m, 'fairway'); s.assertLess(i, 250); off = (i * 180 / 250 - d) % 180; s.assertAlmostEqual(min(off, 180 - off), 45, delta=1.5)
    def test_a_practice_range_has_no_stripes(s): s.assertEqual([(m, i) for _, m, i in s.course([], [(box(100, 100, 200, 400), 'range')], [s.HOME]).under(box(0, 0, 1000, 1000))], [('fairway', golf.PLAIN)])
    def test_what_the_maps_have_twice_is_drawn_once(s):
        f = box(480, 100, 520, 500); g = s.course([], [(f, 'fairway'), (box(600, 600, 620, 620), 'bunker')], [s.HOME, (f, 'grass', '', ''), (box(600, 600, 620, 620), 'beach', '', ''), (box(700, 700, 720, 720), 'beach', '', ''), (box(2000, 0, 2100, 100), 'grass', '', ''), (box(2200, 0, 2220, 20), 'beach', '', ''), (box(100, 700, 300, 900), 'wood', '', '')])
        s.assertEqual([(a[1], round(a[0].bounds[0])) for a in g.areas], [('golf', 0), ('grass', 2000), ('beach', 2200), ('wood', 100)]); s.assertEqual(sum(m == 'bunker' for _, m, _ in g.under(box(0, 0, 1000, 1000))), 2)  # sand that no one called a bunker is one too
    def test_a_course_the_maps_lack_gets_its_ground(s):
        far = box(3000, 0, 3400, 400); g = s.course([{'id': 'a', 'outline': [ring(far)]}], [], [s.HOME]); s.assertAlmostEqual(sum(a[0].area for a in g.areas if a[1] == 'golf'), 1e6 + far.area, delta=1)
    def test_of_an_outline_that_was_guessed_only_what_is_near_its_holes(s):
        g = s.course([{'id': 'a', 'near': True, 'outline': [ring(box(3000, 0, 4000, 1000))]}], [(box(3400, 400, 3440, 600), 'fairway')]); a, = [a[0] for a in g.areas]; s.assertLess(a.area, 90 * 250); s.assertTrue(a.contains(box(3387, 387, 3453, 613)))
    def test_a_course_no_longer_played_has_no_greens(s):
        b = box(3000, 0, 4000, 1000); g = s.course([{'id': 'a', 'closed': True, 'outline': [ring(b)]}], [(box(3400, 400, 3420, 420), 'green'), (box(100, 100, 120, 120), 'green')], [s.HOME, (box(3500, 500, 3520, 520), 'beach', '', '')], ); s.assertEqual([round(q.bounds[0]) for q, m, _ in g.under(box(0, 0, 5000, 5000)) if m == 'green'], [100]); s.assertFalse([1 for _, m, _ in g.under(b) if m == 'bunker'])
    def test_a_pond_the_maps_lack_is_added_if_there_is_water_in_it(s):
        f = [(box(100, 100, 140, 140), 'water'), (box(300, 100, 340, 140), 'water'), (box(500, 100, 540, 140), 'water')]; g = s.course([], f, [s.HOME], [(box(290, 90, 350, 150), 'pond', 'Lake', '', '')], wet=lambda q: q.bounds[0] < 400); s.assertEqual([round(w[0].bounds[0]) for w in g.water], [290, 100])
    def test_from_afar_only_what_is_large(s):
        g = s.course([], [(box(480, 100, 520, 500), 'fairway'), (box(490, 480, 510, 500), 'green')], [s.HOME]); s.assertEqual([m for _, m, _ in g.under(box(0, 0, 1000, 1000), 4000)], ['fairway']); s.assertEqual([m for m in (q.bounds for q in g.open(box(0, 0, 1000, 1000)))], [(490, 480, 510, 500)])
    def test_a_city_without_courses_is_as_it_was(s):
        a, w = [s.HOME], [(box(0, 0, 9, 9), '', '', '', '')]; g = golf.Golf('nowhere', 'nowhere', same, a, w); s.assertFalse(g.on); s.assertIs(g.areas, a); s.assertIs(g.water, w); s.assertEqual((g.under(box(0, 0, 9, 9)), g.open(box(0, 0, 9, 9))), ([], []))

class Names(unittest.TestCase):
    def test_a_hole_has_a_number_or_none(s): s.assertEqual([golf.number(v) for v in ('7', '#10', 'Hole #11', '', None, 'A', '99', '1;2')], ['7', '10', '11', '', '', '', '', ''])
    def test_a_flag_says_which_hole_of_which_course(s): s.assertEqual([golf.title('Papago Golf Club', *v) for v in (('5', '4'), ('5', '42'), ('', '4'))], ['Papago Golf Club, hole 5 (par 4)', 'Papago Golf Club, hole 5', 'Papago Golf Club'])
    def test_a_course_is_called_as_people_say_it(s): s.assertEqual([golf.plain(v) for v in ('Club West • former course', 'The Wigwam · Gold Course', 'Paradise Valley · golf parcel 41996', 'Private golf course')], ['Club West', 'The Wigwam, Gold Course', '', ''])
    def test_flags_come_apart(s):
        one = np.zeros((11, 3, 3), 'i4'); p = np.concatenate([one, one + 640, one + 6400]); got = golf.flags(p, np.zeros((33, 3), 'u1'), 3); s.assertEqual([len(q) for q, _ in got], [11] * 3); s.assertEqual(int(got[2][0][0, 0, 0]), 6400)
        with s.assertRaises(SystemExit): golf.flags(p, np.zeros((33, 3), 'u1'), 2)

class Packed(unittest.TestCase):
    """What is packed for every city that has courses."""
    def test_every_flag_of_the_list_is_there(s):
        root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../cities')
        for c in os.listdir(root):
            if not os.path.exists(f'{root}/{c}/golf.json'): continue
            l = json.load(open(f'{root}/{c}/golf.json', encoding='utf8')); d = np.load(f'{root}/{c}/campuses/golf.npz'); have = {str(i): int((d['of'] == k).sum()) for k, i in enumerate(d['ids'])}; s.assertEqual(have, {q['id']: q['flags'] for q in l if q['flags']}); s.assertFalse([q['name'] for q in l if q.get('closed') and q['flags']])
            s.assertEqual({q['id'] for q in l}, {q['id'] for q in json.load(open(f'{root}/{c}/campuses.json', encoding='utf8')) if q['kind'] == 'Golf'})

if __name__ == '__main__': unittest.main()
