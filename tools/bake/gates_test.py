"""python tools/bake/gates_test.py"""
import os, sys, unittest, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gates import Gates, docked, splice, stands
from landmarks import refit, sections, used

class Stands(unittest.TestCase):
    gate = [('A5', 0, 108), ('A6', 50, 108), ('', 5, 104)]
    def test_the_plane_points_at_its_gate(s):
        way = [(0, 30), (0, 100)]; s.assertEqual(stands([('A5', way)], s.gate), [('A5', 0., 100., 0.)]); s.assertEqual(stands([('A5', way[::-1])], s.gate), [('A5', 0., 100., 0.)])
    def test_a_curve_ends_in_the_way_it_points(s): (n, x, y, h), = stands([('A6', [(0, 0), (30, 20), (50, 60), (50, 100)])], s.gate); s.assertEqual((n, x, y, h), ('A6', 50., 100., 0.))
    def test_a_stand_without_a_name_has_that_of_its_gate(s): s.assertEqual([r[0] for r in stands([('', [(50, 30), (50, 100)]), ('T', [(0, 30), (0, 100)])], s.gate)], ['A5', 'A6'])
    def test_far_from_any_gate_there_is_none(s): s.assertEqual(stands([('1', [(900, 0), (900, 60)])], s.gate), []); s.assertEqual(stands([('A5', [(0, 0), (0, 9)])], []), [])
class Bridges(unittest.TestCase):
    S = [('A5', 0., 100., 0.), ('A6', 50., 100., 0.)]
    def test_it_meets_the_door_on_the_left(s):
        for l in ([(20, 130), (3, 104)], [(3, 104), (20, 130)]): p, hd = docked(l, 'A5', s.S); np.testing.assert_allclose(p, [(20, 130), (-2.3, 100)]); s.assertEqual(hd, 0.)
    def test_one_far_from_any_plane_stays_as_it_is(s): p, hd = docked([(0, 200), (0, 160)], '', s.S); s.assertIsNone(hd); s.assertEqual(p.tolist(), [[0, 200], [0, 160]]) if p[0][1] == 200 else s.fail(p)
    def test_its_model_stands_on_the_ground_and_faces_out(s):
        g = Gates((0, 0), [(np.array([(20., 130.), (10, 120), (-2.3, 100)]), 0.)], lambda x, n: np.full(np.shape(x), 340.)); s.assertEqual(g.z, 340.); s.assertLess(g.p[:, 2].min(), 0); s.assertLess(g.top, 9); s.assertEqual(len(g.p), len(g.nn)); s.assertLess(g.i.max(), len(g.p))
        T = g.p[g.i]; n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); s.assertGreater((n * g.nn[g.i[:, 0]]).sum(1).min(), 0)
    def test_one_that_crosses_the_edge_of_its_tile_is_whole(s):
        g = Gates((5, -2), [(np.array([(5985., -1900.), (6024., -1900.)]), None)], lambda x, n: np.zeros(np.shape(x))); (h,), q = sections([g], 5, -2); x = q['lp'][:, 0] / 64 + h['at'][0] + 5500
        s.assertLess(np.abs(q['lp'].astype(int)).max(), 32767); s.assertAlmostEqual(x.max(), 6024, delta=.1); s.assertAlmostEqual(x.min(), 5985 - 2.3, delta=.1)
    def test_it_goes_into_a_tile_beside_what_is_there(s):
        g = Gates((0, 0), [(np.array([(20., 130.), (-2.3, 100)]), 0.)], lambda x, n: np.zeros(np.shape(x))); old = {'lp': np.arange(9, dtype='i2').reshape(3, 3), 'ln': np.zeros((3, 4), 'u1'), 'lc': np.zeros((3, 4), 'u1'), 'li': np.arange(3, dtype='u4'), 'info': np.zeros(2, 'i2')}
        h, q = splice({'names': [''], 'marks': [{'n': 'Hall', 'v': [0, 3], 'i': [0, 3]}]}, old, [g], 0, 0); s.assertEqual([m['n'] for m in h['marks']], ['Hall', 'Boarding bridges']); s.assertEqual(q['lp'][:3].tolist(), old['lp'].tolist()); s.assertEqual(sum(h['marks'][1]['v']), len(q['lp'])); s.assertEqual(sum(h['marks'][1]['i']), len(q['li']))
        h2, q2 = splice(h, q, [g], 0, 0); s.assertEqual(h2, h); s.assertEqual(q2['lp'].tolist(), q['lp'].tolist())
class Refit(unittest.TestCase):
    def test_pieces_go_and_move(s):
        tri = np.array([(0, 0, 0), (10, 0, 0), (0, 20, 5)], float); P = np.concatenate([tri, tri + (50, 0, 0), tri + (100, 0, 0)]); I = np.arange(9).reshape(3, 3)
        Q, J = refit(P, I, [[45, -5, 65, 25]], [[0, 0, 10, 20, 2, 0, 8, 40]]); s.assertEqual(J.tolist(), [[0, 1, 2], [6, 7, 8]]); np.testing.assert_allclose(Q[:3], [(2, 0, 0), (8, 0, 0), (2, 40, 5)]); np.testing.assert_allclose(Q[6:], P[6:])
    def test_no_corner_is_left_over(s): P, N, C, I = used(np.arange(12.).reshape(4, 3), np.arange(4), np.arange(4) * 2, np.array([[0, 3, 1]])); s.assertEqual((P[:, 0].tolist(), N.tolist(), C.tolist(), I.tolist()), ([0, 3, 9], [0, 1, 3], [0, 2, 6], [[0, 2, 1]]))
if __name__ == '__main__': unittest.main()
