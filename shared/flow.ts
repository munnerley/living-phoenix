/**
 * Live traffic, from a maker's tiles to our own roads. The tiles (Mapbox vector tiles, as TomTom's Traffic Flow service gives
 * them) hold lines drawn in the direction of travel, each with its speed against that of free-flowing traffic. Our roads are
 * other lines, a little apart from those and with heights of their own, so each piece of ours takes the speed of the line that
 * runs along it: the same way, close by, and of the same kind, so that a ramp does not take the speed of the freeway beside or
 * beneath it. Nothing here is kept: a set of tiles lives until the next one replaces it.
 */
export interface FlowLine { /** x, z, x, z, ... in metres of the city's frame */ p: Float64Array; /** speed against free flow, 0 to 1 */ r: number; closed: boolean; /** motorway 0, trunk 1, primary 2, secondary 3, tertiary 4, street 5 and what is smaller */ cl: number; link: boolean; /** one side of a road that goes both ways */ half: boolean }

const KINDS: Record<string, number> = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, street: 5 };
const text = new TextDecoder();

/** The fields of one protobuf message, as [field, value] pairs: a number, or the bytes of what is nested. */
function* fields(b: Uint8Array): Generator<[number, number | Uint8Array, number]> {
  let i = 0; const v = () => { let r = 0, m = 1, c = 0; do { if (i >= b.length) throw new Error('a tile that ends too early'); c = b[i++]!; r += (c & 127) * m; m *= 128; } while (c & 128); return r; };
  while (i < b.length) {
    const t = v(), w = t % 8, f = Math.floor(t / 8); let n = 0;
    if (w === 0) { yield [f, v(), 0]; continue; }
    if (w === 2) n = v(); else if (w === 1) n = 8; else if (w === 5) n = 4; else throw new Error('not a vector tile');
    if (i + n > b.length) throw new Error('a tile that ends too early'); yield [f, b.subarray(i, (i += n)), w];
  }
}
const ints = (b: Uint8Array) => { const out: number[] = []; let i = 0; while (i < b.length) { let r = 0, m = 1, c; do { c = b[i++]!; r += (c & 127) * m; m *= 128; } while (c & 128 && i < b.length); out.push(r); } return out; };
const zig = (n: number) => (n % 2 ? -(n + 1) / 2 : n / 2);
const value = (b: Uint8Array): string | number | boolean => {
  for (const [f, v] of fields(b)) {
    if (f === 1) return text.decode(v as Uint8Array); if (f === 7) return !!v; if (f === 6) return zig(v as number); if (typeof v === 'number') return v;
    const d = new DataView(v.buffer, v.byteOffset, v.byteLength); return f === 3 ? d.getFloat64(0, true) : d.getFloat32(0, true);
  }
  return '';
};

/** The lines of a tile of traffic. toX and toZ: from longitude and latitude to the city's frame. */
export function flowLines(buf: Uint8Array, z: number, x: number, y: number, toX: (lon: number) => number, toZ: (lat: number) => number): FlowLine[] {
  const out: FlowLine[] = [], n = 2 ** z;
  for (const [f, layer] of fields(buf)) {
    if (f !== 3 || typeof layer === 'number') continue;
    let name = '', ext = 4096; const keys: string[] = [], vals: (string | number | boolean)[] = [], feats: Uint8Array[] = [];
    for (const [g, v] of fields(layer)) { if (g === 1) name = text.decode(v as Uint8Array); else if (g === 2) feats.push(v as Uint8Array); else if (g === 3) keys.push(text.decode(v as Uint8Array)); else if (g === 4) vals.push(value(v as Uint8Array)); else if (g === 5) ext = v as number; }
    if (name !== 'Traffic flow') continue;
    const X = (px: number) => toX(((x + px / ext) / n) * 360 - 180), Z = (py: number) => toZ((Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + py / ext)) / n))) * 180) / Math.PI);
    for (const b of feats) {
      let tags: number[] = [], geo: number[] = [], type = 0;
      for (const [g, v] of fields(b)) { if (g === 2) tags = ints(v as Uint8Array); else if (g === 3) type = v as number; else if (g === 4) geo = ints(v as Uint8Array); }
      if (type !== 2) continue;
      const t: Record<string, string | number | boolean> = {}; for (let i = 0; i + 1 < tags.length; i += 2) t[keys[tags[i]!]!] = vals[tags[i + 1]!]!;
      const kind = String(t.road_category ?? ''), link = kind.endsWith('_link'), closed = t.road_closure === true, r = Number(t.relative_speed);
      if (!closed && !(r >= 0)) continue;
      const at = { r: closed ? 0 : Math.min(1, r), closed, cl: KINDS[link ? kind.slice(0, -5) : kind] ?? 6, link, half: t.part_of_two_way_road === true };
      let i = 0, cx = 0, cy = 0, cur: number[] = []; const end = () => { if (cur.length > 3) out.push({ p: Float64Array.from(cur), ...at }); cur = []; };
      while (i < geo.length) {
        const c = geo[i]! & 7, m = geo[i]! >> 3; i++; if (c === 7) continue; if (c !== 1 && c !== 2) break;
        for (let k = 0; k < m && i + 1 < geo.length; k++) { cx += zig(geo[i++]!); cy += zig(geo[i++]!); if (c === 1) end(); cur.push(X(cx), Z(cy)); }
      }
      end();
    }
  }
  return out;
}

/** The tiles that cover a box of longitudes and latitudes, at the closest zoom from `top` down at which there are no more than `most`. */
export function tilesOver(w: number, s: number, e: number, n: number, top: number, most: number, least = 5): { z: number; list: [number, number][] } {
  for (let z = top; ; z--) {
    const k = 2 ** z, X = (l: number) => Math.min(k - 1, Math.max(0, Math.floor(((l + 180) / 360) * k))), Y = (l: number) => Math.min(k - 1, Math.max(0, Math.floor(((1 - Math.asinh(Math.tan((l * Math.PI) / 180)) / Math.PI) / 2) * k)));
    const x0 = X(w), x1 = X(e), y0 = Y(n), y1 = Y(s); if ((x1 - x0 + 1) * (y1 - y0 + 1) > most && z > least) continue;
    const list: [number, number][] = []; for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) list.push([x, y]); return { z, list };
  }
}

/** A time for which speeds are asked for. It ends by itself and begins again when someone asks, so that a page left open asks for nothing. */
export class Spell {
  private end = -Infinity;
  constructor(private ms: number) {}
  begin(now: number) { this.end = now + this.ms; }
  on(now: number) { return now < this.end; }
}

export const NONE = 255, CLOSED = 254;
/** A speed as a byte: 0 to 200 for none to free flow, CLOSED, or NONE where nothing is known. */
export const coded = (l: { r: number; closed: boolean }) => (l.closed ? CLOSED : Math.round(l.r * 200));

/**
 * How far from a road, in metres, a line may lie and still be that road's. TomTom's lines and ours both come from OpenStreetMap: up
 * close they lie within a metre of each other, and what is further off is another road. The tiles of the whole city are rougher.
 */
export const reachOf = (zoom: number) => (zoom >= 12 ? 8 : 26);
/** the cost, in metres and what is added for another kind of road, from which a line is not taken */
const WORST = 27;
const CELL = 60, ALONG = Math.cos((32 * Math.PI) / 180);
/** Looks up the speed of a piece of road among the lines of the tiles. */
export class Flow {
  private cells = new Map<number, number[]>(); private seg: number[] = []; private of: FlowLine[] = [];
  constructor(lines: Iterable<FlowLine>, private reach = reachOf(0)) { for (const l of lines) this.add(l); }
  private key(i: number, j: number) { return (i + 32768) * 65536 + (j + 32768); }
  private add(l: FlowLine) {
    for (let i = 0; i + 3 < l.p.length; i += 2) {
      const ax = l.p[i]!, az = l.p[i + 1]!, bx = l.p[i + 2]!, bz = l.p[i + 3]!, d = Math.hypot(bx - ax, bz - az); if (d < 0.05) continue;
      const s = this.of.length; this.of.push(l); this.seg.push(ax, az, (bx - ax) / d, (bz - az) / d, d);
      for (let k = 0, n = Math.ceil(d / (CELL / 2)), last = NaN; k <= n; k++) { const q = this.key(Math.floor((ax + ((bx - ax) * k) / n) / CELL), Math.floor((az + ((bz - az) * k) / n) / CELL)); if (q === last) continue; last = q; const c = this.cells.get(q); if (!c) this.cells.set(q, [s]); else if (c[c.length - 1] !== s) c.push(s); }
    }
  }
  get size() { return this.of.length; }
  /**
   * The line that runs along a road at x, z in the direction dx, dz (of length 1). cl and link: the road's own kind; one: whether it
   * goes one way. Close by counts most; then the same kind, for where a ramp runs beside a freeway or over it.
   */
  at(x: number, z: number, dx: number, dz: number, cl: number, link: boolean, one: boolean): FlowLine | null {
    const i0 = Math.floor(x / CELL), j0 = Math.floor(z / CELL), S = this.seg; let best: FlowLine | null = null, least = WORST;
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) for (const s of this.cells.get(this.key(i, j)) ?? []) {
      const o = s * 5, ux = S[o + 2]!, uz = S[o + 3]!, c = ux * dx + uz * dz, l = this.of[s]!;
      if (c < ALONG && !(c < -ALONG && !one && !l.half && l.cl > 1)) continue; // a line for both directions together stands for the other one as well
      const px = x - S[o]!, pz = z - S[o + 1]!, t = Math.min(S[o + 4]!, Math.max(0, px * ux + pz * uz)), d = Math.hypot(px - ux * t, pz - uz * t); if (d > this.reach) continue;
      const cost = d + (l.link === link ? 0 : 12) + Math.min(12, Math.abs(Math.min(l.cl, 6) - cl) * 4) + (1 - Math.abs(c)) * 60 + (c < 0 ? 10 : 0);
      if (cost < least) { least = cost; best = l; }
    }
    return best;
  }
}
