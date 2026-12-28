import { defineAdapter, type AdapterContext } from '../../../../server/src/core/adapter.ts';
import { CITY } from '../../../../shared/city.ts';
import { axes, began, look, open, SATELLITES, since, windowOf, type Box, type Picture } from './_goes.ts';

/**
 * Where the clouds are, from NOAA's GOES satellites: the chance of cloud at each point 2 km apart, and the height of its top, 10 km apart,
 * every five minutes. By day it also says how thick the cloud is: a sheet of thin ice cloud counts as cloud everywhere, yet the sun shines
 * through it and it is seen as streaks, so cover here is how much a cloud hides, not whether there is one. A cloud stands above the ground, and the satellite looks at it from aside, so each is moved back over the place it
 * is above. What goes to the page is a square of 64 by 64 points, 160 km wide, round the middle of the map.
 */
const MIN = 60e3, OLD = 25 * MIN; export const N = 64;
const M = (CITY.bounds.south + CITY.bounds.north) / 2, L = (CITY.bounds.west + CITY.bounds.east) / 2, UP = 80 / 111.2, OVER = UP / Math.cos((M * Math.PI) / 180);
export const AREA: Box = [L - OVER, M - UP, L + OVER, M + UP];

/** How much a cloud hides, from its optical depth: a fifth for the thinnest cirrus, nine tenths for a rain cloud. */
export const hides = (depth: number) => 1 - Math.exp(-0.25 * Math.max(0, depth));
/** Cover (0 to 100) and the height of the top (hundreds of metres, 0 where not known) for the square, from its north-west corner, row by row. */
export function grid(chance: Picture, top: Picture | undefined, depth: Picture | undefined, box: Box = AREA, n = N): { cover: Uint8Array; tops: Uint8Array; blind: number } {
  const cover = new Uint8Array(n * n), tops = new Uint8Array(n * n); let blind = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const lat = box[3] + ((box[1] - box[3]) * (j + 0.5)) / n, lon = box[0] + ((box[2] - box[0]) * (i + 0.5)) / n;
    let h = top ? look(top, lat, lon, 4000) : NaN; if (top && Number.isFinite(h)) { const again = look(top, lat, lon, h); if (Number.isFinite(again)) h = again; }
    const p = look(chance, lat, lon, Number.isFinite(h) ? h : 0); if (!Number.isFinite(p)) { blind++; continue; }
    const k = Math.min(1, Math.max(0, (p - 0.35) / 0.45)), d = depth ? look(depth, lat, lon, Number.isFinite(h) ? h : 0) : NaN; cover[j * n + i] = Math.round(100 * k * k * (3 - 2 * k) * (Number.isFinite(d) ? hides(d) : h > 6000 ? 0.5 : 0.9));  // the few points whose thickness is not known go by their height if (Number.isFinite(h)) tops[j * n + i] = Math.min(255, Math.max(1, Math.round(h / 100)));
  }
  return { cover, tops, blind };
}

async function picture(ctx: AdapterContext, sat: number, key: string, name: string, box: Box): Promise<Picture> {
  const f = await open(ctx, sat, key), a = await axes(f), w = windowOf(a, box); if (w[2] - w[0] < 2 || w[3] - w[1] < 2) throw new Error(`GOES-${sat} does not see the whole map`);
  const v = await f.values(name, w, true); return { a, r0: w[0], c0: w[1], rows: v.rows, cols: v.cols, data: v.data };
}

export default defineAdapter({
  id: 'goes-clouds',
  intervalMs: 5 * MIN,
  staleAfterMs: 30 * MIN,
  async poll(ctx) {
    let why = 'no new pictures';
    for (const sat of SATELLITES) try {
      const from = Date.now() - OLD, key = (await since(ctx, sat, 'ABI-L2-ACMC', from)).at(-1); if (!key) continue;
      const t = began(key)!, extra = async (product: string, name: string) => { try { const k = (await since(ctx, sat, product, from)).filter((x) => began(x)! <= t + MIN).at(-1); return k && (await picture(ctx, sat, k, name, AREA)); } catch (e: any) { ctx.log(`${name} unavailable: ${e.message.slice(0, 80)}`); return undefined; } };
      const [chance, top, depth] = await Promise.all([picture(ctx, sat, key, 'Cloud_Probabilities', AREA), extra('ABI-L2-ACHAC', 'HT'), extra('ABI-L2-CODC', 'COD')]);
      const g = grid(chance, top || undefined, depth || undefined); if (g.blind > (N * N) / 4) { why = `GOES-${sat} left out ${g.blind} of ${N * N} points`; continue; }
      const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
      ctx.env('clouds', { box: AREA.map((v) => +v.toFixed(5)), n: N, cover: b64(g.cover), tops: b64(g.tops), satellite: `GOES-${sat}`, mean: Math.round(g.cover.reduce((s, v) => s + v, 0) / g.cover.length) }, t, 'observed'); return;
    } catch (e: any) { why = e.message; ctx.log(`GOES-${sat}: ${e.message.slice(0, 100)}`); }
    throw new Error(why);
  },
});
