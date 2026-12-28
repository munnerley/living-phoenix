import type { AdapterContext } from '../../../../server/src/core/adapter.ts';
import { NetCdf } from './_netcdf.ts';

/**
 * NOAA's two weather satellites over the Americas. They stand still above the equator: GOES-West (18) over 137° west, GOES-East (19) over
 * 75° west. Both see Phoenix; West sees it from less far aside, so it is asked first, and East when West has nothing new.
 * Files: https://registry.opendata.aws/noaa-goes/ (public domain).
 */
export const SATELLITES = [18, 19] as const;
const host = (sat: number) => `https://noaa-goes${sat}.s3.amazonaws.com/`;
const two = (n: number, w = 2) => String(n).padStart(w, '0');
/** A moment as the files are named: year, day of the year, hour, minute, second. */
export function stamp(t: number): { dir: string; s: string } { const d = new Date(t), day = Math.floor((t - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5) + 1, y = d.getUTCFullYear(); return { dir: `${y}/${two(day, 3)}/${two(d.getUTCHours())}/`, s: `${y}${two(day, 3)}${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}` }; }
/** When a file's observation began, from its name. */
export function began(key: string): number | undefined { const m = /_s(\d{4})(\d{3})(\d{2})(\d{2})(\d{2})(\d)/.exec(key); return m ? Date.UTC(+m[1], 0, +m[2], +m[3], +m[4], +m[5]) + +m[6] * 100 : undefined; }
export const keys = (xml: string) => [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]);

/** The files of a product that came after a key, or since a moment: oldest first. */
export async function since(ctx: AdapterContext, sat: number, product: string, after: number | string, most = 40): Promise<string[]> {
  const from = typeof after === 'string' ? after : `${product}/${stamp(after).dir}OR_${product}${/^ABI/.test(product) ? '-M0' : ''}_G${sat}_s${stamp(after).s}`;
  // the names of the scan mode (M3, M6) come before the time, so for the imager the whole hour is listed and sorted out by time here
  const start = typeof after === 'number' && /^ABI/.test(product) ? `${product}/${stamp(after).dir}` : from;
  const k = keys(await ctx.text(`${host(sat)}?list-type=2&prefix=${encodeURIComponent(product + '/')}&start-after=${encodeURIComponent(start)}&max-keys=${most}`)); return typeof after === 'number' ? k.filter((x) => (began(x) ?? 0) >= after) : k;
}
/** Opens a file, reading only the parts that are asked for. */
export const open = (ctx: AdapterContext, sat: number, key: string) => NetCdf.open((a, b) => ctx.buffer(`${host(sat)}${key}#${a}`, { headers: { range: `bytes=${a}-${b - 1}` }, timeoutMs: 30e3 }));  // the mark after # is not sent: it keeps the parts apart in the fetcher's memory

const REQ = 6378137, RPOL = 6356752.31414, FAR = 42164160, E2 = 1 - (RPOL * RPOL) / (REQ * REQ);
/** The angles at which a satellite over `lon0` sees a place, `h` metres up (GOES-R Product User's Guide, volume 5). */
export function seen(lat: number, lon: number, h: number, lon0: number): [x: number, y: number] {
  const R = Math.PI / 180, p = lat * R, l = (lon - lon0) * R, n = REQ / Math.sqrt(1 - E2 * Math.sin(p) ** 2), X = FAR - (n + h) * Math.cos(p) * Math.cos(l), Y = (n + h) * Math.cos(p) * Math.sin(l), Z = (n * (1 - E2) + h) * Math.sin(p);
  return [Math.asin(Y / Math.hypot(X, Y, Z)), Math.atan(Z / X)];
}

export interface Axes { x0: number; dx: number; y0: number; dy: number; cols: number; rows: number; lon0: number }
export async function axes(f: NetCdf): Promise<Axes> {
  const x = f.about('x'), y = f.about('y'), first = async (n: string) => (await f.values(n)).data[0], lon0 = f.attr('longitude_of_projection_origin', 'goes_imager_projection'); if (lon0 === undefined) throw new Error('GOES: no projection');
  return { x0: await first('x'), dx: x.scale, y0: await first('y'), dy: y.scale, cols: x.shape[0], rows: y.shape[0], lon0 };
}
export type Box = [west: number, south: number, east: number, north: number];
/** The window of a picture that holds a box, with what a cloud at `top` metres is moved by. */
export function windowOf(a: Axes, b: Box, top = 16000): [number, number, number, number] {
  let r0 = Infinity, r1 = -Infinity, c0 = Infinity, c1 = -Infinity; for (const lon of [b[0], (b[0] + b[2]) / 2, b[2]]) for (const lat of [b[1], b[3]]) for (const h of [0, top]) { const [x, y] = seen(lat, lon, h, a.lon0), c = (x - a.x0) / a.dx, r = (y - a.y0) / a.dy; r0 = Math.min(r0, r); r1 = Math.max(r1, r); c0 = Math.min(c0, c); c1 = Math.max(c1, c); }
  return [Math.max(0, Math.floor(r0) - 2), Math.max(0, Math.floor(c0) - 2), Math.min(a.rows, Math.ceil(r1) + 3), Math.min(a.cols, Math.ceil(c1) + 3)];
}
export interface Picture { a: Axes; r0: number; c0: number; rows: number; cols: number; data: Float64Array }
/** A picture's value where the satellite sees a place `h` metres up, between its points; NaN where it has none. */
export function look(p: Picture, lat: number, lon: number, h: number): number {
  const [x, y] = seen(lat, lon, h, p.a.lon0), c = (x - p.a.x0) / p.a.dx - p.c0, r = (y - p.a.y0) / p.a.dy - p.r0, i = Math.floor(c), j = Math.floor(r); if (i < 0 || j < 0 || i + 1 >= p.cols || j + 1 >= p.rows) return NaN;
  let s = 0, w = 0; for (const [q, k, m] of [[j, i, (1 - c + i) * (1 - r + j)], [j, i + 1, (c - i) * (1 - r + j)], [j + 1, i, (1 - c + i) * (r - j)], [j + 1, i + 1, (c - i) * (r - j)]]) { const v = p.data[q * p.cols + k]; if (Number.isFinite(v)) { s += v * m; w += m; } }
  return w > 0.2 ? s / w : NaN;
}
