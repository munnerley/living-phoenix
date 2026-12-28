"""What the bake reads off aerial photographs (fetch_aerial.py): the colour of each roof, and what each field looked like.

A roof's colour travels in one byte, the building's tint, from ROOF up: 192 steps of brightness, warmth and green, taken
apart again by roofOf() in web/src/engine/buildings.ts. A field's colour travels whole in the three bytes a road uses for
its width and lanes, which are otherwise idle on open ground (see groundMaterial)."""
import os, numpy as np, shapely
from scipy import ndimage
from rasterio.features import rasterize, shapes, sieve
from rasterio.transform import Affine

ROOF = 64
# steps of brightness, of red over blue, and of green over the mean of the two, in sRGB; keep in step with buildings.ts
NY, NW, NG = 12, 8, 2
Y0, Y1, W0, W1, G0, G1 = .16, .94, -.10, .32, -.022, .003
def roof_code(rgb):
    """Colours (n x 3, 0 to 1) as tint bytes."""
    r, g, b = np.asarray(rgb, 'f8').reshape(-1, 3).T; q = lambda v, a, z, n: np.clip(np.round((v - a) / (z - a) * (n - 1)), 0, n - 1).astype(int)
    return ROOF + (q((r + g + b) / 3, Y0, Y1, NY) * NW + q(r - b, W0, W1, NW)) * NG + q(g - (r + b) / 2, G0, G1, NG)
def roof_rgb(code):
    """The colour a tint byte stands for: the same sums as roofOf()."""
    c = np.asarray(code) - ROOF; y = Y0 + (c // (NW * NG)) / (NY - 1) * (Y1 - Y0); w = W0 + (c // NG % NW) / (NW - 1) * (W1 - W0); g = G0 + (c % NG) / (NG - 1) * (G1 - G0)
    return np.clip(np.stack([y - g / 3 + w / 2, y + g * 2 / 3, y - g / 3 - w / 2], -1), 0, 1)

class Photos:
    def __init__(s, folder, tile=1000): s.dir, s.tile, s.kept = folder, tile, {}
    def has(s, tx, ty): return os.path.exists(f'{s.dir}/{tx}_{ty}.tif')
    def get(s, tx, ty):
        """One tile as rows from the north by columns by four bands, or None."""
        if (tx, ty) not in s.kept:
            if len(s.kept) > 24: s.kept.pop(next(iter(s.kept)))
            a = None
            if s.has(tx, ty):
                import rasterio, warnings
                with warnings.catch_warnings():
                    warnings.simplefilter('ignore')
                    with rasterio.open(f'{s.dir}/{tx}_{ty}.tif') as r: a = np.moveaxis(r.read(), 0, -1)
                if not a.any(): a = None
            s.kept[(tx, ty)] = a
        return s.kept[(tx, ty)]
    def at(s, x, n):
        """The colour at each point, NaN off the photographs."""
        x, n = np.asarray(x, 'f8'), np.asarray(n, 'f8'); out = np.full((len(x), 3), np.nan); T = s.tile; tx, ty = np.floor(x / T).astype(int), np.floor(n / T).astype(int)
        for a, b in set(zip(tx.tolist(), ty.tolist())):
            g = s.get(a, b)
            if g is not None: m = (tx == a) & (ty == b); out[m] = g[np.clip(((b + 1) * T - n[m]).astype(int), 0, T - 1), np.clip((x[m] - a * T).astype(int), 0, T - 1), :3] / 255
        return out
    def roofs(s, tx, ty, geoms):
        """A colour (sRGB, 0 to 1) for each footprint, NaN where the photograph cannot say."""
        out = np.full((len(geoms), 3), np.nan); a = s.get(tx, ty)
        if a is None or not len(geoms): return out
        T, x0, n1 = s.tile, tx * s.tile, (ty + 1) * s.tile; at = Affine(1, 0, x0, 0, -1, n1)
        inner = [b if not (b := g.buffer(-1.5)).is_empty and b.area > 12 else g for g in geoms]  # the edge of a roof is half wall and half yard
        lab = rasterize([(g, k + 1) for k, g in enumerate(inner)], out_shape=(T, T), transform=at, dtype='i4'); f = a.astype('f4') / 255
        green = (f[..., 3] - f[..., 0]) / np.maximum(f[..., 3] + f[..., 0], .05) > .22; lum = f[..., :3].mean(-1)
        for k, sl in enumerate(ndimage.find_objects(lab, len(geoms))):
            if sl is None: continue
            m = lab[sl] == k + 1; n = m.sum()
            if n < 6: continue
            m2 = m & ~green[sl]  # a tree over the roof
            if m2.sum() < max(6, n * .3): continue
            l = lum[sl][m2]; c = f[sl][m2][:, :3]; out[k] = np.median(c[l >= np.median(l)], 0)  # the brighter half: the rest lies in shadow, its own or a neighbour's
        return out
    def cut(s, poly, px):
        """What lies under an outline, at px metres to a step: the picture (rows from the north, NaN off the photographs), which of it is inside and known, how much is inside, and its western and northern edge; None for too large a piece."""
        x0, n0, x1, n1 = poly.bounds; T = s.tile; x0, n0 = np.floor(x0 / px) * px, np.floor(n0 / px) * px; w, h = int(np.ceil((x1 - x0) / px)) + 1, int(np.ceil((n1 - n0) / px)) + 1
        if w * h > 4e6: return None
        im = np.full((h, w, 4), np.nan, 'f4'); top = n0 + h * px
        for tx in range(int(x0 // T), int((x0 + w * px) // T) + 1):
            for ty in range(int(n0 // T), int(top // T) + 1):
                a = s.get(tx, ty)
                if a is None: continue
                k = T // px; d = a[:k * px, :k * px].reshape(k, px, k, px, 4).mean((1, 3)) / 255; c0 = int((tx * T - x0) // px); r0 = int((top - (ty + 1) * T) // px)
                ra, rb, ca, cb = max(r0, 0), min(r0 + k, h), max(c0, 0), min(c0 + k, w)
                if ra < rb and ca < cb: im[ra:rb, ca:cb] = d[ra - r0:rb - r0, ca - c0:cb - c0]
        inside = rasterize([(poly, 1)], out_shape=(h, w), transform=Affine(px, 0, x0, 0, -px, top), dtype='u1').astype(bool); return im, inside & np.isfinite(im[..., 0]), inside.sum(), x0, top
    def bare(s, poly, px=2, least=120, survey=None):
        """What is not green of a park, a golf course or a ball field, as (polygon, colour): earth, sand and gravel, and dead grass. Not what is as narrow as a path, which is drawn as one. With a survey, Heights of roofs.py, the ground under a tree is what is next to it."""
        got = s.cut(poly, px)
        if got is None or not got[1].any(): return []
        im, ok, all_, x0, top = got
        if ok.sum() < .9 * all_: return []
        open_ = s.open(ok, x0, top, px, survey)
        nd = (im[..., 3] - im[..., 0]) / np.maximum(im[..., 3] + im[..., 0], .05); nd = np.where(ok, nd, .12)
        if not open_.all(): nd = nd[tuple(ndimage.distance_transform_edt(~open_, return_distances=False, return_indices=True))]
        nd = ndimage.gaussian_filter(nd, 1.); n = max(4, int(least / px / px)); dry = sieve((nd < .11).astype('u1'), n, mask=ok, connectivity=4).astype(bool) & ok; lum = im[..., :3].mean(-1); out = []
        if not dry.any(): return []
        for sh, v in shapes(dry.astype('u1'), mask=dry, connectivity=4, transform=Affine(px, 0, x0, 0, -px, top)):
            q = shapely.geometry.shape(sh)
            if q.area < least: continue
            a, b, c, d = q.bounds; at = slice(max(0, int((top - d) // px)), int((top - b) // px) + 1), slice(max(0, int((a - x0) // px)), int((c - x0) // px) + 1); part = dry[at]  # the steps about it alone: a golf course has hundreds of such places
            m = rasterize([(q, 1)], out_shape=part.shape, transform=Affine(px, 0, x0 + at[1].start * px, 0, -px, top - at[0].start * px), dtype='u1').astype(bool) & part; m = m & open_[at] if (m & open_[at]).any() else m; l = lum[at][m]; rgb = np.median(im[at][m][l >= np.median(l)][:, :3], 0)  # the brighter half, as the rest may lie in the shade of a tree
            q = q.buffer(.7 * px).buffer(-1.95 * px).buffer(1.25 * px).simplify(.6 * px); q = shapely.intersection(q if q.is_valid else q.buffer(0), poly); out += [(p, rgb) for p in shapely.get_parts(q) if p.geom_type == 'Polygon' and p.area > least / 2]
        return out
    def open(s, ok, x0, top, px, survey):
        """Which steps of a picture show the ground itself: not those the survey found a tree or a roof over. All of them where there are too few of these to go by."""
        if survey is None: return np.ones(ok.shape, bool)
        r, c = np.indices(ok.shape); hi, low = survey.at(x0 + (c + .5) * px, top - (r + .5) * px); over = ndimage.binary_dilation(np.nan_to_num(hi - low) > 1.8, iterations=1); return ~over if (ok & ~over).sum() > .1 * ok.sum() else np.ones(ok.shape, bool)
    def worn(s, poly, px=1, least=40):
        """A playing field as (polygon, colour), the whole of it first, then where its grass is thinner and thinner down to the earth, each inside the one before."""
        got = s.cut(poly, px)
        if got is None or got[1].sum() < .9 * got[2] or not got[1].any(): return []
        im, ok, _, x0, top = got; at = Affine(px, 0, x0, 0, -px, top); nd = (im[..., 3] - im[..., 0]) / np.maximum(im[..., 3] + im[..., 0], .05); usual = float(np.median(nd[ok])); w = np.maximum(ndimage.gaussian_filter(ok.astype('f4'), 1.5 / px), .01); nd = ndimage.gaussian_filter(np.where(ok, nd, 0), 1.5 / px) / w
        out = [(poly, np.median(im[ok & (nd > .8 * usual)][:, :3], 0))]; steps = [q * usual for q in (.8, .6, .4, .2)]
        for hi, lo in zip(steps, steps[1:] + [-9.]):
            m = sieve((ok & (nd < hi)).astype('u1'), max(4, int(least / px / px)), connectivity=4).astype(bool) & ok & (nd < hi)
            if not m.any(): break
            band = m & (nd >= lo) if (m & (nd >= lo)).any() else m; rgb = np.median(im[band][:, :3], 0)
            for sh, _ in shapes(m.astype('u1'), mask=m, connectivity=4, transform=at):
                q = shapely.geometry.shape(sh)
                if q.area >= least: q = shapely.intersection(q.buffer(px).buffer(-2 * px).buffer(px).simplify(.35 * px), poly); out += [(p, rgb) for p in shapely.get_parts(q) if p.geom_type == 'Polygon' and p.area > least / 2]
        return out
    def turf(s, poly, px=1, least=120):
        """The grass in what is mapped as a running track, often the whole field with its path around it: how much of it is grass, and where, as [(polygon, colour)]. Blue paint shines in the infrared as grass does, but it is blue."""
        got = s.cut(poly, px) if poly.area > 4 * least else None  # too small to tell
        if got is None or not got[1].any(): return 0, []
        im, ok, all_, x0, top = got
        if ok.sum() < .9 * all_: return 0, []
        w = np.maximum(ndimage.uniform_filter(ok.astype('f4'), 3), .01); r, g, b, i = (ndimage.uniform_filter(np.where(ok, im[..., k], 0), 3) / w for k in range(4)); at = Affine(px, 0, x0, 0, -px, top)
        live = ok & ((i - r) / np.maximum(i + r, .05) > .11) & (g > r - .01) & (g > b - .03); live = sieve(live.astype('u1'), max(4, int(least / px / px)), mask=ok, connectivity=4).astype(bool) & ok; out = []
        if not live.any(): return 0, []
        for sh, _ in shapes(live.astype('u1'), mask=live, connectivity=4, transform=at):
            q = shapely.geometry.shape(sh)
            if q.area < least: continue
            m = rasterize([(q, 1)], out_shape=ok.shape, transform=at, dtype='u1').astype(bool) & live; q = shapely.intersection(q.buffer(1.5 * px).buffer(-3 * px).buffer(1.5 * px).simplify(.6 * px), poly if poly.is_valid else poly.buffer(0)); rgb = np.median(im[m][:, :3], 0)
            out += [(p, rgb) for p in shapely.get_parts(q) if p.geom_type == 'Polygon' and p.area > least / 2]
        return float(live.sum() / ok.sum()), out
    def beds(s, line, near, far, step=8., least=100):
        """The planting along both sides of a walk, between these distances from its middle, as [(polygon, colour)]: only what is green all over, as the crowns of palms over paving are not, nor a tree in its shade, and what is next to the walk."""
        n = max(1, round(line.length / step)); at = np.linspace(0, line.length, n + 1); a, b = (shapely.get_coordinates(shapely.line_interpolate_point(line, np.clip(at + e, 0, line.length))) for e in (-1, 1)); d = b - a; d /= np.hypot(*d.T)[:, None]; out = np.column_stack([d[:, 1], -d[:, 0]]); mid = shapely.get_coordinates(shapely.line_interpolate_point(line, at)); got = []
        for side in (-1, 1):
            for k in range(n):
                for lo, hi in ((near, (near + far) / 2), ((near + far) / 2, far)):
                    q = shapely.Polygon([mid[k] + out[k] * side * lo, mid[k] + out[k] * side * hi, mid[k + 1] + out[k + 1] * side * hi, mid[k + 1] + out[k + 1] * side * lo]); c = s.cut(q, 1)
                    if c is None or c[1].sum() < .9 * c[2] or not c[1].any(): break
                    v = c[0][c[1]]
                    if np.percentile((v[:, 3] - v[:, 0]) / np.maximum(v[:, 3] + v[:, 0], .05), 25) < .15: break
                    got.append((q, v[:, :3]))
        if not got: return []
        whole = shapely.union_all([q.buffer(.05, join_style='mitre') for q, _ in got])
        return [(p, np.median(np.concatenate([v for q, v in got if q.intersects(p)]), 0)) for p in shapely.get_parts(whole) if p.area > least]
    def fields(s, poly, px=4, least=4000):
        """The parts of a piece of farmland that looked different, as (polygon, colour), the whole piece first; [] without a photograph."""
        got = s.cut(poly, px)
        if got is None: return []
        im, ok, all_, x0, top = got; h, w = ok.shape; at = Affine(px, 0, x0, 0, -px, top)
        if ok.sum() < .9 * all_ or ok.sum() * px * px < least: return []
        whole = np.median(im[ok][:, :3], 0); out = [(poly, whole)]
        g = np.where(ok[..., None], im, np.append(whole, np.median(im[ok][:, 3]))); g = np.stack([ndimage.median_filter(g[..., b], 5) for b in range(4)], -1)
        ndvi = (g[..., 3] - g[..., 0]) / np.maximum(g[..., 3] + g[..., 0], .05); lum = g[..., :3].mean(-1)
        cls = np.where(ndvi > .30, 5 + (ndvi > .48), np.where(ndvi > .12, 4, np.digitize(lum, (.42, .58)) + 1)).astype('u1')
        cls = sieve(np.where(ok, cls, 0).astype('u1'), max(8, int(least / px / px)), mask=ok, connectivity=4)
        if len(np.unique(cls[ok])) == 1: return out
        for sh, v in shapes(cls, mask=ok, connectivity=4, transform=at):
            q = shapely.geometry.shape(sh); m = rasterize([(q, 1)], out_shape=(h, w), transform=at, dtype='u1').astype(bool) & ok
            if q.area < least or not m.any(): continue
            q = q.simplify(px * 1.5); q = shapely.intersection(q if q.is_valid else q.buffer(0), poly)
            out += [(p, np.median(im[m][:, :3], 0)) for p in shapely.get_parts(q) if p.geom_type == 'Polygon' and p.area > least / 4]
        return out
