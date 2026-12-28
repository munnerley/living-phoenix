"""What codec.py packs comes back as it was: python tools/bake/codec_test.py"""
import os, sys, tempfile, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, codec

class Test(unittest.TestCase):
    def test_there_and_back(s):
        r = np.random.default_rng(1); a = {'i2': r.integers(-32768, 32768, (50, 4)).astype('i2'), 'one': r.integers(0, 256, 70).astype('u1'), 'three': r.integers(0, 256, (30, 3)).astype('u1'), 'u2': r.integers(0, 65536, 99).astype('u2'), 'u4': r.integers(0, 1 << 31, 60).astype('u4')}
        with tempfile.TemporaryDirectory() as d: codec.write(d + '/x', {'h': 7}, a); h, b = codec.read(d + '/x.gz')
        s.assertEqual(h, {'h': 7}); s.assertEqual(list(b), list(a))
        for k in a: s.assertEqual(b[k].dtype, a[k].dtype); s.assertTrue(np.array_equal(b[k], a[k]), k)
if __name__ == '__main__': unittest.main()
