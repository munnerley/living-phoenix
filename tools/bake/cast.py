"""The people, animals and rocks of a river, for web/src/live/riverlife.ts.

  cast.py <Models folder of the pack> <out file, without .gz>

Reads the .glb files that WANTED names and writes one small file (codec.py's): sections p (metres / 1024), n and c (a normal and a linear colour for each corner), i (three
corners to a triangle) and k (moves: place / 1024, turn / 32767, size / 4096), and in its head "models" {id: {"secs", "parts": [[first corner, corners, first index, indices, first move, moves]]}}.
A part that moves goes round its moves once every "secs" seconds; the others have one, which says where they are. In a model x is ahead, y up, and the water is at 0."""
import glob, json, os, struct, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import codec

WANTED = {'SUP-01': '', 'SUP-02': '', 'SUP-03': '', 'KAY-01': '', 'KAY-02': '', 'KAY-03': '', 'TUB-01': '', 'TUB-02': '', 'EQ-01': '', 'EQ-02': '', 'EQ-03': '', 'BH-01': '', 'BH-02': '', 'FL-03': '', 'FL-06': '',
          'LS-01': 'rock-garden', 'LS-02': 'rapids', 'LS-03': 'rocks'}  # and the part to take, if not the whole: the ground around the rocks is a picture of no real place
KIND = {5120: 'i1', 5121: 'u1', 5122: '<i2', 5123: '<u2', 5125: '<u4', 5126: '<f4'}; WIDE = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}; STEPS = 24

def glb(path):
    b = open(path, 'rb').read(); n = struct.unpack_from('<I', b, 12)[0]; j = json.loads(b[20:20 + n]); body = b[28 + n:]
    def get(k):
        a = j['accessors'][k]; v = j['bufferViews'][a['bufferView']]; w = WIDE[a['type']]; t = np.dtype(KIND[a['componentType']]); o = v.get('byteOffset', 0) + a.get('byteOffset', 0); row = v.get('byteStride') or w * t.itemsize
        x = np.stack([np.frombuffer(body, t, w, o + i * row) for i in range(a['count'])]) if row != w * t.itemsize else np.frombuffer(body, t, a['count'] * w, o).reshape(-1, w); return x / np.iinfo(t).max if a.get('normalized') else x
    return j, get

DIM = .6  # the pack's own light is softer than the desert sun of the map, in which its colours come out too strong

def main(folder, out):
    P, N, C, I, K, models, nv, ni = [], [], [], [], [], {}, 0, 0
    for id_, part in WANTED.items():
        j, get = glb(glob.glob(f'{folder}/*/{id_}-*.glb')[0]); parts = []; anim = (j.get('animations') or [{'channels': [], 'samplers': []}])[0]; secs = max([float(get(s['input']).max()) for s in anim['samplers']], default=0.)
        for k, node in enumerate(j['nodes']):
            if 'mesh' not in node or part not in node['name']: continue
            move = {'translation': np.array([node.get('translation', [0, 0, 0])], float), 'rotation': np.array([node.get('rotation', [0, 0, 0, 1])], float), 'scale': np.array([node.get('scale', [1, 1, 1])], float)}; mine = [c for c in anim['channels'] if c['target']['node'] == k]
            if part: q = np.concatenate([get(pr['attributes']['POSITION']) for pr in j['meshes'][node['mesh']]['primitives']]); move['translation'] = -(q.min(0) + q.max(0)) / 2 * [1, 0, 1] + move['translation'] * [0, 1, 0]  # about its own middle, not that of the picture it is from
            if mine: move = {a: np.repeat(v, STEPS, 0) for a, v in move.items()}
            for c in mine:
                s = anim['samplers'][c['sampler']]; t, v = get(s['input']).ravel().astype(float), get(s['output']).astype(float); at = np.arange(STEPS) / STEPS * secs
                if c['target']['path'] == 'rotation':  # the short way round from each to the next
                    v = v.copy()
                    for i in range(1, len(v)): v[i] *= -1 if v[i] @ v[i - 1] < 0 else 1
                q = np.column_stack([np.interp(at, t, v[:, a]) for a in range(v.shape[1])]); move[c['target']['path']] = q / np.linalg.norm(q, axis=1, keepdims=True) if c['target']['path'] == 'rotation' else q
            K.append(np.column_stack([np.round(move['translation'] * 1024), np.round(move['rotation'] * 32767), np.round(move['scale'] * 4096)])); first = sum(map(len, K[:-1])); v0, i0 = nv, ni
            for pr in j['meshes'][node['mesh']]['primitives']:
                a = pr['attributes']; p = get(a['POSITION']); c = get(a['COLOR_0'])[:, :3]; c = c if c.max() <= 1 else c / 255; i = get(pr['indices']).ravel().astype('i8') + nv - v0; tint = j['materials'][pr['material']].get('pbrMetallicRoughness', {}).get('baseColorFactor', [1, 1, 1, 1])[:3] if 'material' in pr else [1, 1, 1]
                P.append(np.round(p * 1024)); N.append(np.round(get(a['NORMAL']) * 127 + 128)); c = c * tint; C.append(np.round((c * .8 + c @ [[.21], [.72], [.07]] * .2) * DIM * 255)); I.append(i); nv += len(p); ni += len(i)
            parts.append([v0, nv - v0, i0, ni - i0, first, len(K[-1])])
        models[id_] = {'secs': round(secs, 2), 'parts': parts}
    P, K = np.concatenate(P), np.concatenate(K); assert np.abs(P).max() < 32767 and np.abs(K).max() <= 32767
    codec.write(out, {'models': models}, {'p': P.astype('<i2'), 'n': np.concatenate(N).astype('u1'), 'c': np.concatenate(C).astype('u1'), 'i': np.concatenate(I).astype('<u4'), 'k': K.astype('<i2')}); print(len(models), 'models,', ni // 3, 'triangles,', round(os.path.getsize(out + '.gz') / 1e3), 'kB')

if __name__ == '__main__': main(*sys.argv[1:3])
